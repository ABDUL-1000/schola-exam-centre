import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { CloudError, cloud } from './cloud'
import type { Answer, Attempt, CentreData, PkgExam, Student } from './types'
import { Vault, WrongPin } from './vault'
import { shuffleQuestions } from './shuffle'

export const DEFAULT_SERVER = 'https://api.schola.com.ng/api/v1'
/** Grace after the timer runs out before the centre submits for the student. */
const GRACE_MS = 15_000
const UPLOAD_BATCH = 200
/** A lab PC counts as online if it talked to the centre in the last few minutes. */
const LAB_PC_WINDOW_MS = 5 * 60_000
/** Pictures bigger than this are skipped (a diagram is rarely over 1 MB). */
const MEDIA_MAX_BYTES = 15 * 1024 * 1024
const mediaName = (url: string) => createHash('sha256').update(url).digest('hex').slice(0, 32)
declare const __APP_VERSION__: string
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'
const about = () => ({ version: APP_VERSION, hostName: hostname().slice(0, 100) })

export class Problem extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

/** What a student's browser gets: the exam without the answers. */
export interface StudentExamView {
  attemptId: string
  exam: {
    id: string
    title: string
    instructions: string | null
    subject: string
    className: string
    allocatedTime: number | null
    sections: PkgExam['sections']
    questions: {
      id: string
      sectionId: string
      text: string
      questionType: string
      answerFormat: string
      allocatedScore: number
      parentQuestionId: string | null
      options: { id: string; text: string; image: string | null }[]
      /** Pictures served by the centre (`/api/media/<name>`); the page adds its sign-in. */
      attachments: { name: string; src: string | null; image: boolean }[]
    }[]
  }
  answers: Record<string, Answer>
  remainingSec: number | null
  status: Attempt['status']
}

/**
 * The exam centre: one school computer that holds the exams and runs them for the lab PCs.
 * All state is in the encrypted vault; nothing here works until the exam PIN unlocks it.
 */
export class Centre {
  readonly vault: Vault<CentreData>
  /** Student sign-ins on lab PCs (token → student id). Cleared on restart: they sign in again. */
  private sessions = new Map<string, string>()
  /** How each signed-in student is connected (kiosk app or browser). */
  private clients = new Map<string, 'kiosk' | 'browser'>()
  private syncing: Promise<unknown> | null = null
  /** Lab PCs seen recently (by network address), and whether they use the kiosk app. */
  private labPcs = new Map<string, { kiosk: boolean; at: number }>()

  constructor(dataDir: string) {
    this.vault = new Vault<CentreData>(dataDir)
  }

  // ── Setup ────────────────────────────────────────────────

  get state(): 'new' | 'locked' | 'ready' {
    if (!this.vault.exists()) return 'new'
    return this.vault.unlocked ? 'ready' : 'locked'
  }

  private get d(): CentreData {
    if (!this.vault.data) throw new Problem('The Exam Centre is locked. Enter the exam PIN on the centre computer.', 423)
    return this.vault.data
  }

  /** Schola's time (this computer's clock, corrected by the last offset we saw). */
  now() {
    return Date.now() + (this.vault.data?.clockOffsetMs ?? 0)
  }

  private learnClock(serverTime: string) {
    const t = Date.parse(serverTime)
    if (!isNaN(t) && this.vault.data) this.vault.data.clockOffsetMs = t - Date.now()
  }

  async signIn(body: { serverUrl?: string; email?: string; password?: string; name?: string; pin?: string }) {
    if (this.vault.exists()) throw new Problem('This computer is already set up as an Exam Centre.')
    const pin = String(body.pin ?? '')
    if (pin.length < 6) throw new Problem('Choose an exam PIN of at least 6 characters.')
    const serverUrl = (body.serverUrl || process.env.SCHOLA_SERVER_URL || DEFAULT_SERVER).trim().replace(/\/+$/, '')
    const r = await cloud.register(serverUrl, { email: String(body.email ?? '').trim(), password: String(body.password ?? ''), name: String(body.name ?? '').trim() || 'Exam Centre', ...about() })
    this.vault.create(pin, {
      serverUrl,
      centreKey: r.key,
      centreId: r.centre.id,
      centreName: r.centre.name,
      school: r.school,
      clockOffsetMs: Date.parse(r.serverTime) - Date.now() || 0,
      packageAt: null,
      exams: {},
      open: {},
      students: {},
      nextExamNo: 1001,
      done: [],
      attempts: {},
      lastSyncAt: null,
      lastSyncError: null,
    })
    this.ensureKioskCode()
    void this.heartbeat()
  }

  unlock(pin: string) {
    if (!this.vault.exists()) throw new Problem('Set up this Exam Centre first.')
    try {
      this.vault.unlock(String(pin ?? ''))
    } catch (e) {
      if (e instanceof WrongPin) throw new Problem('Wrong exam PIN.', 401)
      throw e
    }
    this.ensureKioskCode()
    void this.heartbeat()
  }

  // ── Kiosk app on lab PCs ─────────────────────────────────

  private ensureKioskCode() {
    const d = this.vault.data
    if (d && !d.kioskCode) {
      d.kioskCode = String(randomInt(100000, 1000000))
      this.vault.saveNow()
    }
  }

  newKioskCode() {
    this.d.kioskCode = String(randomInt(100000, 1000000))
    this.vault.saveNow()
  }

  setKioskOnly(on: boolean) {
    this.d.kioskOnly = on
    this.vault.saveNow()
  }

  /** For the kiosk app: a salted hash of the exit code, so it can let an invigilator out even if the centre goes down. */
  kioskInfo() {
    const d = this.d
    this.ensureKioskCode()
    const salt = randomBytes(12).toString('hex')
    return { school: d.school.name, salt, hash: createHash('sha256').update(`${salt}:${d.kioskCode}`).digest('hex') }
  }

  checkKioskCode(code: string) {
    return !!this.vault.data?.kioskCode && String(code ?? '').trim() === this.vault.data.kioskCode
  }

  lock() {
    this.vault.lock()
    this.sessions.clear()
  }

  // ── Exams from Schola ────────────────────────────────────

  async cloudExams() {
    const d = this.d
    const r = await cloud.exams(d.serverUrl, d.centreKey)
    return r.exams.map((e) => ({ ...e, downloaded: !!d.exams[e.id] }))
  }

  /** Download (or refresh) exams. Answers already written here are kept. */
  async download(examIds: string[]) {
    const d = this.d
    const busy = examIds.find((id) => Object.values(d.attempts).some((a) => a.examId === id && a.status === 'writing'))
    if (busy) throw new Problem(`Students are writing "${d.exams[busy]?.title ?? 'an exam'}" now. Download again after they finish.`)
    const p = await cloud.package(d.serverUrl, d.centreKey, examIds)
    this.learnClock(p.serverTime)
    d.school = p.school
    for (const e of p.exams) d.exams[e.id] = e
    for (const s of p.students) {
      const old = d.students[s.id]
      // Job applicants already have their exam number and PIN by email; pupils get them here.
      d.students[s.id] = s.examNo && s.pin
        ? { ...s, examNo: s.examNo, pin: s.pin }
        : { ...s, examNo: old?.examNo ?? String(d.nextExamNo++), pin: old?.pin ?? String(randomInt(10000, 100000)) }
    }
    const done = new Set(d.done)
    for (const x of p.done) done.add(`${x.examId}:${x.studentId}`)
    // A retake allowed on Schola: set aside the old attempt (already on Schola) so they can write again.
    let retakes = 0
    for (const r of p.retakes ?? []) {
      done.delete(`${r.examId}:${r.studentId}`)
      for (const [id, a] of Object.entries(d.attempts)) {
        if (a.examId === r.examId && a.studentId === r.studentId && a.status === 'submitted' && a.sync && a.sync.status !== 'failed') {
          delete d.attempts[id]
          retakes++
        }
      }
    }
    d.done = [...done]
    d.packageAt = Date.now()
    this.vault.saveNow()
    const media = await this.fetchMedia(p.exams)
    return { exams: p.exams.length, students: p.students.length, retakes, pictures: media.saved, picturesFailed: media.failed }
  }

  /** Download the exams' pictures, so they show with no internet. Kept encrypted like everything else. */
  private async fetchMedia(exams: PkgExam[]) {
    const d = this.d
    d.media ??= {}
    const urls = new Set<string>()
    for (const e of exams)
      for (const q of e.questions) {
        for (const a of q.attachments ?? []) if (a.fileUrl) urls.add(a.fileUrl)
        for (const o of q.options) if (o.imageUrl) urls.add(o.imageUrl)
      }
    let saved = 0
    let failed = 0
    for (const url of urls) {
      const name = mediaName(url)
      if (d.media[url] && this.vault.hasBlob(name)) continue
      try {
        if (!/^https?:\/\//i.test(url)) throw new Error('not a web address')
        const res = await fetch(url, { signal: AbortSignal.timeout(60_000) })
        if (!res.ok) throw new Error(String(res.status))
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.length > MEDIA_MAX_BYTES) throw new Error('too big')
        this.vault.putBlob(name, buf)
        d.media[url] = { name, mime: res.headers.get('content-type')?.split(';')[0] || 'application/octet-stream' }
        saved++
      } catch {
        failed++
      }
    }
    this.vault.saveNow()
    return { saved, failed }
  }

  /** A downloaded picture, for a signed-in student. */
  media(name: string) {
    const entry = Object.values(this.d.media ?? {}).find((m) => m.name === name)
    const data = entry ? this.vault.getBlob(name) : null
    if (!entry || !data) throw new Problem('Picture not found', 404)
    return { mime: entry.mime, data }
  }

  removeExam(examId: string) {
    const d = this.d
    if (Object.values(d.attempts).some((a) => a.examId === examId && (a.status === 'writing' || !a.sync || a.sync.status === 'failed'))) {
      throw new Problem('Some attempts for this exam are not on Schola yet. Sync first.')
    }
    delete d.exams[examId]
    delete d.open[examId]
    for (const [id, a] of Object.entries(d.attempts)) if (a.examId === examId) delete d.attempts[id]
    this.vault.saveNow()
  }

  setOpen(examId: string, open: boolean) {
    const d = this.d
    if (!d.exams[examId]) throw new Problem('Exam not found', 404)
    d.open[examId] = open
    this.vault.saveNow()
  }

  addTime(attemptId: string, minutes: number) {
    const a = this.d.attempts[attemptId]
    if (!a || a.status !== 'writing') throw new Problem('That student is not writing now.')
    a.extraMin = Math.max(0, Math.min(180, a.extraMin + Math.round(minutes)))
    this.vault.saveNow()
  }

  // ── Students on lab PCs ──────────────────────────────────

  studentLogin(login: string, pin: string, kiosk = false) {
    const d = this.d
    if (d.kioskOnly && !kiosk) throw new Problem('Use the Schola Exam Kiosk app on this computer. Ask your invigilator.', 403)
    const id = String(login ?? '').trim().toLowerCase()
    const s = Object.values(d.students).find((x) => x.examNo.toLowerCase() === id || (x.regNumber && x.regNumber.toLowerCase() === id))
    if (!s || s.pin !== String(pin ?? '').trim()) throw new Problem('Check your exam number and PIN.', 401)
    // One computer at a time: signing in again (e.g. after a PC crash) moves the student.
    for (const [t, sid] of this.sessions) if (sid === s.id) this.sessions.delete(t)
    const token = randomBytes(24).toString('base64url')
    this.sessions.set(token, s.id)
    this.clients.set(s.id, kiosk ? 'kiosk' : 'browser')
    return { token, student: this.studentInfo(s) }
  }

  studentFor(token: string | undefined): Student {
    const id = token ? this.sessions.get(token) : undefined
    const s = id ? this.d.students[id] : undefined
    if (!s) throw new Problem('Please sign in again.', 401)
    return s
  }

  studentInfo(s: Student) {
    return { name: s.fullname, examNo: s.examNo, className: Object.values(this.d.exams).find((e) => e.class.id === s.classId)?.class.name ?? null, school: this.d.school.name }
  }

  /** Exams this student can write now (open, their class, not written yet). */
  examsFor(s: Student) {
    const d = this.d
    return Object.values(d.exams)
      .filter((e) => e.class.id === s.classId && this.mayWrite(e, s))
      .map((e) => {
        const a = Object.values(d.attempts).find((x) => x.examId === e.id && x.studentId === s.id)
        const writtenOnline = d.done.includes(`${e.id}:${s.id}`)
        return {
          id: e.id,
          title: e.title,
          subject: e.subject.name,
          minutes: e.allocatedTime,
          questions: e.questions.filter((q) => q.questionType !== 'PASSAGE').length,
          state: writtenOnline || a?.status === 'submitted' ? 'done' : a ? 'writing' : d.open[e.id] ? 'open' : 'closed',
          // Results are never shown on the centre: students see them on the Schola web or app once released.
          score: null,
          total: e.totalScore,
        }
      })
  }

  /** A closed exam brought back for make-ups/retakes is only for those students. */
  private mayWrite(e: PkgExam, s: Student) {
    return !e.onlyStudents || e.onlyStudents.includes(s.id)
  }

  private deadline(a: Attempt) {
    const e = this.d.exams[a.examId]
    return e?.allocatedTime ? a.startedAt + (e.allocatedTime + a.extraMin) * 60_000 : null
  }

  /** Start, or carry on (same or another PC). */
  start(s: Student, examId: string): StudentExamView {
    const d = this.d
    const e = d.exams[examId]
    if (!e || e.class.id !== s.classId || !this.mayWrite(e, s)) throw new Problem('Exam not found', 404)
    if (d.done.includes(`${e.id}:${s.id}`)) throw new Problem('You already wrote this exam.', 409)
    let a = Object.values(d.attempts).find((x) => x.examId === e.id && x.studentId === s.id)
    if (a?.status === 'submitted') throw new Problem('You already submitted this exam.', 409)
    if (!a) {
      if (!d.open[e.id]) throw new Problem('This exam is not open yet. Wait for your invigilator.', 403)
      a = { id: randomUUID(), examId: e.id, studentId: s.id, status: 'writing', startedAt: this.now(), submittedAt: null, answers: {}, focusLosses: 0, extraMin: 0, autoSubmitted: false, score: null, sync: null }
      d.attempts[a.id] = a
    }
    // Moving PCs can change this (e.g. from a browser to the kiosk app).
    a.client = this.clients.get(s.id) ?? 'browser'
    this.vault.saveNow()
    return this.view(a)
  }

  private view(a: Attempt): StudentExamView {
    const e = this.d.exams[a.examId]
    const end = this.deadline(a)
    return {
      attemptId: a.id,
      exam: {
        id: e.id,
        title: e.title,
        instructions: e.instructions,
        subject: e.subject.name,
        className: e.class.name,
        allocatedTime: e.allocatedTime,
        sections: e.sections,
        // Never the answers.
        questions: this.ordered(e, a.studentId).map((q) => ({
          id: q.id,
          sectionId: q.sectionId,
          text: q.text,
          questionType: q.questionType,
          answerFormat: q.answerFormat,
          allocatedScore: q.allocatedScore,
          parentQuestionId: q.parentQuestionId,
          options: q.options.map((o) => ({ id: o.id, text: o.text, image: o.imageUrl ? this.mediaSrc(o.imageUrl) : null })),
          attachments: (q.attachments ?? []).map((x) => ({
            name: x.fileName,
            src: this.mediaSrc(x.fileUrl),
            image: (x.mimeType ?? '').startsWith('image/') || /\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(x.fileUrl),
          })),
        })),
      },
      answers: a.answers,
      remainingSec: end ? Math.max(0, Math.floor((end - this.now()) / 1000)) : null,
      status: a.status,
    }
  }

  private mediaSrc(url: string) {
    const m = this.d.media?.[url]
    return m ? `/api/media/${m.name}` : null
  }

  /**
   * This student's order: the same every time they open it (same seed as Schola uses
   * online). Questions are shuffled within their section; a passage keeps its questions.
   */
  private ordered(e: PkgExam, studentId: string) {
    if (!e.shuffleQuestions && !e.shuffleOptions) return e.questions
    const mix = { questions: !!e.shuffleQuestions, options: !!e.shuffleOptions }
    const bySection = new Map<string, PkgExam['questions']>()
    for (const q of e.questions) bySection.set(q.sectionId, [...(bySection.get(q.sectionId) ?? []), q])
    return [...bySection.entries()].flatMap(([sectionId, qs]) => shuffleQuestions(qs, `${e.id}:${studentId}:${sectionId}`, mix))
  }

  private attemptOf(s: Student, attemptId: string) {
    const a = this.d.attempts[attemptId]
    if (!a || a.studentId !== s.id) throw new Problem('Exam not found', 404)
    return a
  }

  status(s: Student, attemptId: string) {
    const a = this.attemptOf(s, attemptId)
    const end = this.deadline(a)
    return { status: a.status, remainingSec: end ? Math.max(0, Math.floor((end - this.now()) / 1000)) : null }
  }

  saveAnswers(s: Student, attemptId: string, answers: Record<string, Answer>) {
    const a = this.attemptOf(s, attemptId)
    if (a.status !== 'writing') throw new Problem('This exam was already submitted.', 409)
    const end = this.deadline(a)
    if (end && this.now() > end + GRACE_MS) {
      this.finish(a, true)
      throw new Problem("Time's up. Your answers were submitted.", 409)
    }
    a.answers = this.cleanAnswers(a.examId, answers)
    this.vault.save()
    return this.status(s, attemptId)
  }

  focusLost(s: Student, attemptId: string) {
    const a = this.attemptOf(s, attemptId)
    if (a.status !== 'writing') return
    a.focusLosses++
    this.vault.save()
  }

  submit(s: Student, attemptId: string, answers?: Record<string, Answer>) {
    const a = this.attemptOf(s, attemptId)
    if (a.status === 'submitted') return this.result(a)
    const end = this.deadline(a)
    // Answers sent after the time ran out (plus grace) don't count; the last saved ones do.
    if (answers && !(end && this.now() > end + GRACE_MS)) a.answers = this.cleanAnswers(a.examId, answers)
    this.finish(a, false)
    return this.result(a)
  }

  private result(a: Attempt) {
    // No score here: students see their results on the Schola web or app.
    return { submitted: true, score: null, total: null, autoSubmitted: a.autoSubmitted }
  }

  /** Only this exam's questions, only real options, sensible text length. */
  private cleanAnswers(examId: string, answers: Record<string, Answer>) {
    const e = this.d.exams[examId]
    const out: Record<string, Answer> = {}
    if (!answers || typeof answers !== 'object') return out
    for (const q of e.questions) {
      const x = answers[q.id]
      if (!x || typeof x !== 'object') continue
      if (typeof x.o === 'string' && q.options.some((o) => o.id === x.o)) out[q.id] = { o: x.o }
      else if (typeof x.t === 'string' && x.t.trim() && !q.options.length) out[q.id] = { t: x.t.slice(0, 20000) }
    }
    return out
  }

  private finish(a: Attempt, auto: boolean) {
    a.status = 'submitted'
    a.autoSubmitted = auto
    const end = this.deadline(a)
    a.submittedAt = auto && end ? Math.min(this.now(), end + GRACE_MS) : this.now()
    a.score = markObjective(this.d.exams[a.examId], a.answers)
    this.vault.saveNow()
  }

  /** Submit anyone whose time has run out (checked every few seconds). */
  sweep() {
    if (!this.vault.data) return
    for (const a of Object.values(this.vault.data.attempts)) {
      if (a.status !== 'writing') continue
      const end = this.deadline(a)
      if (end && this.now() > end + GRACE_MS) this.finish(a, true)
    }
  }

  // ── Invigilator view ─────────────────────────────────────

  overview() {
    const d = this.d
    const attempts = Object.values(d.attempts)
    return {
      centreName: d.centreName,
      school: d.school,
      serverUrl: d.serverUrl,
      clockOffsetMin: Math.round(d.clockOffsetMs / 60000),
      packageAt: d.packageAt,
      lastSyncAt: d.lastSyncAt,
      lastSyncError: d.lastSyncError,
      kioskCode: d.kioskCode ?? null,
      kioskOnly: !!d.kioskOnly,
      ...this.labStats(),
      exams: Object.values(d.exams).map((e) => {
        const mine = attempts.filter((a) => a.examId === e.id)
        const students = e.onlyStudents ? e.onlyStudents.length : Object.values(d.students).filter((s) => s.classId === e.class.id).length
        return {
          id: e.id,
          title: e.title,
          subject: e.subject.name,
          className: e.class.name,
          minutes: e.allocatedTime,
          questions: e.questions.filter((q) => q.questionType !== 'PASSAGE').length,
          open: !!d.open[e.id],
          makeupOnly: !!e.onlyStudents,
          students,
          writing: mine.filter((a) => a.status === 'writing').length,
          submitted: mine.filter((a) => a.status === 'submitted').length,
          writtenOnline: d.done.filter((x) => x.startsWith(`${e.id}:`)).length,
        }
      }),
      attempts: attempts
        .sort((x, y) => y.startedAt - x.startedAt)
        .map((a) => {
          const e = d.exams[a.examId]
          const s = d.students[a.studentId]
          const end = this.deadline(a)
          return {
            id: a.id,
            student: s?.fullname ?? 'Unknown',
            examNo: s?.examNo ?? '',
            exam: e?.title ?? 'Removed exam',
            status: a.status,
            answered: Object.keys(a.answers).length,
            questions: e ? e.questions.filter((q) => q.questionType !== 'PASSAGE').length : 0,
            remainingSec: a.status === 'writing' && end ? Math.max(0, Math.floor((end - this.now()) / 1000)) : null,
            focusLosses: a.focusLosses,
            extraMin: a.extraMin,
            score: a.score,
            total: e?.totalScore ?? null,
            autoSubmitted: a.autoSubmitted,
            client: a.client ?? 'browser',
            sync: a.sync,
          }
        }),
      pending: attempts.filter((a) => a.status === 'submitted' && (!a.sync || a.sync.status === 'failed')).length,
      synced: attempts.filter((a) => a.sync && a.sync.status !== 'failed').length,
    }
  }

  slips(examId?: string) {
    const d = this.d
    const classIds = examId ? [d.exams[examId]?.class.id] : [...new Set(Object.values(d.exams).map((e) => e.class.id))]
    const className = (id: string | null) => Object.values(d.exams).find((e) => e.class.id === id)?.class.name ?? ''
    return {
      school: d.school.name,
      students: Object.values(d.students)
        .filter((s) => classIds.includes(s.classId ?? '') && (!examId || !d.exams[examId]?.onlyStudents || d.exams[examId].onlyStudents.includes(s.id)))
        .sort((a, b) => className(a.classId).localeCompare(className(b.classId)) || a.fullname.localeCompare(b.fullname))
        .map((s) => ({ name: s.fullname, className: className(s.classId), examNo: s.examNo, pin: s.pin, regNumber: s.regNumber })),
    }
  }

  // ── Lab PCs and heartbeat ────────────────────────────────

  /** Called on every request from a lab PC. */
  seen(ip: string, kiosk: boolean) {
    if (!ip || ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') return
    const prev = this.labPcs.get(ip)
    this.labPcs.set(ip, { kiosk: kiosk || (!!prev?.kiosk && Date.now() - prev.at < LAB_PC_WINDOW_MS), at: Date.now() })
  }

  labStats() {
    const since = Date.now() - LAB_PC_WINDOW_MS
    let labPcs = 0
    let kioskPcs = 0
    for (const [ip, p] of this.labPcs) {
      if (p.at < since) this.labPcs.delete(ip)
      else {
        labPcs++
        if (p.kiosk) kioskPcs++
      }
    }
    return { labPcs, kioskPcs }
  }

  /** Tell Schola this centre is alive and how it's doing (shown to the school and to Schola). */
  async heartbeat() {
    if (this.state !== 'ready') return
    const d = this.d
    const o = this.overview()
    const status = {
      state: 'ready',
      exams: o.exams.length,
      openExams: o.exams.filter((e) => e.open).length,
      students: Object.keys(d.students).length,
      writing: o.attempts.filter((a) => a.status === 'writing').length,
      submitted: o.attempts.filter((a) => a.status === 'submitted').length,
      unsynced: o.pending,
      kioskOnly: !!d.kioskOnly,
      ...this.labStats(),
    }
    try {
      const r = await cloud.heartbeat(d.serverUrl, d.centreKey, { ...about(), status })
      this.learnClock(r.serverTime)
      if (d.lastSyncError?.startsWith('Schola')) d.lastSyncError = null
    } catch (e) {
      // Offline is normal. Being removed or switched off is worth showing the invigilator.
      if (e instanceof CloudError && (e.status === 401 || e.status === 403)) {
        d.lastSyncError = e.message.startsWith('Schola') ? e.message : `Schola: ${e.message}`
        this.vault.save()
      }
    }
  }

  // ── Sync ─────────────────────────────────────────────────

  /** Upload submitted attempts that aren't on Schola yet. Safe to call often. */
  sync() {
    if (!this.syncing) this.syncing = this.doSync().finally(() => (this.syncing = null))
    return this.syncing
  }

  private async doSync() {
    const d = this.d
    const waiting = Object.values(d.attempts).filter((a) => a.status === 'submitted' && (!a.sync || a.sync.status === 'failed'))
    let synced = 0
    let failed = 0
    try {
      const me = await cloud.me(d.serverUrl, d.centreKey)
      this.learnClock(me.serverTime)
      for (let i = 0; i < waiting.length; i += UPLOAD_BATCH) {
        const batch = waiting.slice(i, i + UPLOAD_BATCH)
        const r = await cloud.results(
          d.serverUrl,
          d.centreKey,
          batch.map((a) => ({
            attemptId: a.id,
            examId: a.examId,
            kind: d.exams[a.examId]?.kind,
            studentId: a.studentId,
            startedAt: new Date(a.startedAt).toISOString(),
            submittedAt: new Date(a.submittedAt ?? a.startedAt).toISOString(),
            focusLosses: a.focusLosses,
            answers: Object.entries(a.answers).map(([questionId, x]) => ({ questionId, ...(x.o ? { selectedOptionId: x.o } : {}), ...(x.t ? { answerText: x.t } : {}) })),
          })),
        )
        for (const x of r.results) {
          const a = d.attempts[x.attemptId]
          if (!a) continue
          a.sync = { status: x.status, message: x.message, at: Date.now() }
          if (x.status === 'failed') failed++
          else synced++
        }
        this.vault.saveNow()
      }
      d.lastSyncAt = Date.now()
      d.lastSyncError = failed ? `${failed} attempt${failed === 1 ? '' : 's'} could not be saved. See the list.` : null
    } catch (e) {
      d.lastSyncError = e instanceof CloudError ? e.message : 'Sync failed'
      this.vault.saveNow()
      if (e instanceof CloudError && e.status === 401) throw new Problem('Schola no longer accepts this Exam Centre (it was removed). Set it up again.', 401)
      throw new Problem(d.lastSyncError)
    }
    this.vault.saveNow()
    return { synced, failed, waiting: waiting.length }
  }
}

/**
 * Marks objective questions the same way Schola does: a right option earns the question's
 * marks, then the total is scaled to the exam's total score. (Schola marks again on sync.)
 */
export function markObjective(e: PkgExam, answers: Record<string, Answer>) {
  let earned = 0
  let sum = 0
  for (const q of e.questions) {
    const marks = q.allocatedScore || 1
    sum += marks
    if (!q.options.length) continue
    const right = q.options.find((o) => o.isCorrect)
    if (right && answers[q.id]?.o === right.id) earned += marks
  }
  const total = e.totalScore || sum || 100
  if (sum <= 0) return earned
  return sum === total ? earned : Math.round((earned / sum) * total * 100) / 100
}
