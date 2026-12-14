import { StrictMode, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { HttpError, call, clock } from './http'
import './styles.css'
import { MathText } from './math-text'

/**
 * The exam page lab PCs open in a browser (http://<centre address>). Answers save to the
 * centre every second or two, and are also kept in this browser in case the network blinks.
 */

interface Me {
  student: { name: string; examNo: string; className: string | null; school: string }
  exams: { id: string; title: string; subject: string; minutes: number | null; questions: number; state: 'open' | 'closed' | 'writing' | 'done'; score: number | null; total: number }[]
}
interface Answer {
  o?: string
  t?: string
}
interface ExamView {
  attemptId: string
  exam: {
    id: string
    title: string
    instructions: string | null
    subject: string
    className: string
    allocatedTime: number | null
    questions: {
      id: string
      text: string
      questionType: string
      allocatedScore: number
      parentQuestionId: string | null
      options: { id: string; text: string; image?: string | null }[]
      attachments?: { name: string; src: string | null; image: boolean }[]
    }[]
  }
  answers: Record<string, Answer>
  remainingSec: number | null
  status: 'writing' | 'submitted'
}
interface Result {
  submitted: boolean
  score: number | null
  total: number | null
  autoSubmitted: boolean
}

const SESSION = 'schola-cbt-session'
const backupKey = (attemptId: string) => `schola-cbt-answers:${attemptId}`
const session = () => sessionStorage.getItem(SESSION) ?? ''
/** A picture from the centre (signed in, since an <img> can't send the sign-in header). */
const mediaUrl = (src: string) => `${src}?s=${encodeURIComponent(session())}`
const api = <T,>(path: string, init: { method?: string; body?: unknown } = {}) => call<T>(path, { ...init, headers: { 'x-session': session() } })

function App() {
  const [token, setToken] = useState(session())
  const [exam, setExam] = useState<ExamView | null>(null)
  const [result, setResult] = useState<{ title: string; r: Result } | null>(null)

  const signOut = () => {
    sessionStorage.removeItem(SESSION)
    setToken('')
    setExam(null)
    setResult(null)
  }

  if (!token) return <Login onIn={(t) => (sessionStorage.setItem(SESSION, t), setToken(t))} />
  if (result) return <Done title={result.title} r={result.r} onOut={signOut} />
  if (exam) return <Exam view={exam} onDone={(r) => (setResult({ title: exam.exam.title, r }), setExam(null))} onLost={signOut} />
  return <Home onStart={setExam} onOut={signOut} />
}

function Login({ onIn }: { onIn: (token: string) => void }) {
  const [login, setLogin] = useState('')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [school, setSchool] = useState<string | null>(null)
  const [ready, setReady] = useState<boolean | null>(null)

  useEffect(() => {
    call<{ ready: boolean; school: string | null }>('/api/hello')
      .then((h) => (setReady(h.ready), setSchool(h.school)))
      .catch(() => setReady(false))
  }, [])

  const go = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await call<{ token: string }>('/api/login', { body: { login, pin } })
      onIn(r.token)
    } catch (err) {
      setError((err as Error).message)
    }
    setBusy(false)
  }

  return (
    <div className="narrow">
      <form className="card stack" onSubmit={go}>
        <div>
          <h1>{school || 'Schola CBT'}</h1>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Sign in with the exam number and PIN on your slip or invitation email.
          </p>
        </div>
        {ready === false && <div className="notice amber">The Exam Centre isn&apos;t ready yet. Wait for your invigilator.</div>}
        <label>
          Exam number
          <input value={login} onChange={(e) => setLogin(e.target.value)} autoFocus inputMode="numeric" autoComplete="off" placeholder="e.g. 1024" />
        </label>
        <label>
          PIN
          <input value={pin} onChange={(e) => setPin(e.target.value)} type="password" inputMode="numeric" autoComplete="off" />
        </label>
        {error && <div className="notice red">{error}</div>}
        <button className="btn big" disabled={busy || !login.trim() || !pin.trim()}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="muted small" style={{ textAlign: 'center' }}>
        Schola Exam Centre
      </p>
    </div>
  )
}

function Home({ onStart, onOut }: { onStart: (v: ExamView) => void; onOut: () => void }) {
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => {
    api<Me>('/api/me')
      .then((m) => (setMe(m), setError(null)))
      .catch((e: HttpError) => (e.status === 401 ? onOut() : setError(e.message)))
  }, [onOut])
  useEffect(() => {
    load()
    // Exams open when the invigilator says so.
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [load])

  const start = async (id: string) => {
    setBusy(id)
    setError(null)
    try {
      onStart(await api<ExamView>(`/api/exams/${id}/start`, { method: 'POST' }))
    } catch (e) {
      setError((e as Error).message)
      load()
    }
    setBusy(null)
  }

  return (
    <div className="wrap stack" style={{ maxWidth: 760 }}>
      <div className="row">
        <div className="grow">
          <h2>{me?.student.name ?? '…'}</h2>
          <div className="muted">{[me?.student.className, me?.student.examNo && `Exam no. ${me.student.examNo}`].filter(Boolean).join(' · ')}</div>
        </div>
        <button className="btn outline" onClick={onOut}>
          Sign out
        </button>
      </div>
      {error && <div className="notice red">{error}</div>}
      {me && !me.exams.length && <div className="card muted">There are no exams for your class here.</div>}
      {me?.exams.map((e) => (
        <div key={e.id} className="card row">
          <div className="grow">
            <h3>{e.title}</h3>
            <div className="muted small">{[e.subject, `${e.questions} questions`, e.minutes ? `${e.minutes} minutes` : 'No time limit'].join(' · ')}</div>
          </div>
          {e.state === 'done' ? (
            <span className="badge green">{e.score !== null ? `Done · ${e.score}/${e.total}` : 'Done'}</span>
          ) : e.state === 'closed' ? (
            <span className="badge grey">Not open yet</span>
          ) : (
            <button className="btn" disabled={busy === e.id} onClick={() => void start(e.id)}>
              {e.state === 'writing' ? 'Continue' : 'Start'}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

function Exam({ view, onDone, onLost }: { view: ExamView; onDone: (r: Result) => void; onLost: () => void }) {
  const { exam, attemptId } = view
  const questions = exam.questions.filter((q) => q.questionType !== 'PASSAGE')
  const passages = Object.fromEntries(exam.questions.filter((q) => q.questionType === 'PASSAGE').map((q) => [q.id, q.text]))
  // The newest copy: this browser's backup wins if it has more (the network may have dropped).
  const [answers, setAnswers] = useState<Record<string, Answer>>(() => {
    try {
      const local = JSON.parse(localStorage.getItem(backupKey(attemptId)) || 'null') as Record<string, Answer> | null
      return local && Object.keys(local).length >= Object.keys(view.answers).length ? local : view.answers
    } catch {
      return view.answers
    }
  })
  const [index, setIndex] = useState(0)
  const [left, setLeft] = useState<number | null>(view.remainingSec)
  const [offline, setOffline] = useState(false)
  const [away, setAway] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const done = useRef(false)
  const latest = useRef(answers)

  const submit = useCallback(
    async (auto = false) => {
      if (done.current) return
      done.current = true
      setSubmitting(true)
      for (let tries = 0; ; tries++) {
        try {
          const r = await api<Result>(`/api/attempts/${attemptId}/submit`, { body: { answers: latest.current } })
          localStorage.removeItem(backupKey(attemptId))
          onDone({ ...r, autoSubmitted: r.autoSubmitted || auto })
          return
        } catch (e) {
          if ((e as HttpError).status === 401) return onLost()
          if ((e as HttpError).status !== 0 || tries > 120) {
            setError((e as Error).message)
            done.current = false
            setSubmitting(false)
            return
          }
          // Network blinked: keep trying (answers are safe in this browser too).
          setOffline(true)
          await new Promise((r) => setTimeout(r, 3000))
        }
      }
    },
    [attemptId, onDone, onLost],
  )

  // Save: in this browser straight away, to the centre a moment after the last change.
  useEffect(() => {
    latest.current = answers
    localStorage.setItem(backupKey(attemptId), JSON.stringify(answers))
    const t = setTimeout(() => {
      api<{ status: string; remainingSec: number | null }>(`/api/attempts/${attemptId}/answers`, { method: 'PUT', body: { answers } })
        .then((s) => (setOffline(false), s.remainingSec !== null && setLeft(s.remainingSec)))
        .catch((e: HttpError) => {
          if (e.status === 401) onLost()
          else if (e.status === 409) void submit(true)
          else setOffline(true)
        })
    }, 1200)
    return () => clearTimeout(t)
  }, [answers, attemptId, onLost, submit])

  // Timer: count down here, and check with the centre now and then.
  useEffect(() => {
    if (left === null) return
    const tick = setInterval(() => setLeft((s) => (s === null ? null : Math.max(0, s - 1))), 1000)
    return () => clearInterval(tick)
  }, [left === null]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = setInterval(() => {
      api<{ status: string; remainingSec: number | null }>(`/api/attempts/${attemptId}`)
        .then((s) => {
          setOffline(false)
          if (s.status === 'submitted') void submit(true)
          else if (s.remainingSec !== null) setLeft(s.remainingSec)
        })
        .catch((e: HttpError) => (e.status === 401 ? onLost() : setOffline(true)))
    }, 20_000)
    return () => clearInterval(t)
  }, [attemptId, onLost, submit])
  useEffect(() => {
    if (left === 0) void submit(true)
  }, [left, submit])

  // Leaving the exam page is recorded for the invigilator.
  useEffect(() => {
    let last = 0
    const leftPage = () => {
      if (Date.now() - last < 2000) return
      last = Date.now()
      setAway(true)
      void api(`/api/attempts/${attemptId}/away`, { method: 'POST' }).catch(() => undefined)
    }
    const onVis = () => document.visibilityState === 'hidden' && leftPage()
    window.addEventListener('blur', leftPage)
    document.addEventListener('visibilitychange', onVis)
    const noCopy = (e: Event) => e.preventDefault()
    document.addEventListener('copy', noCopy)
    document.addEventListener('contextmenu', noCopy)
    return () => {
      window.removeEventListener('blur', leftPage)
      document.removeEventListener('visibilitychange', onVis)
      document.removeEventListener('copy', noCopy)
      document.removeEventListener('contextmenu', noCopy)
    }
  }, [attemptId])

  const q = questions[index]
  const answered = questions.filter((x) => answers[x.id]?.o || answers[x.id]?.t?.trim()).length
  const set = (a: Answer | null) =>
    setAnswers((prev) => {
      const next = { ...prev }
      if (a) next[q.id] = a
      else delete next[q.id]
      return next
    })

  return (
    <div>
      <div className="examhead row">
        <div className="grow">
          <strong>{exam.title}</strong>
          <div className="small" style={{ opacity: 0.8 }}>
            {exam.subject} · {answered} of {questions.length} answered
          </div>
        </div>
        {left !== null && <div className={`timer${left <= 60 ? ' low' : ''}`}>{clock(left)}</div>}
      </div>

      <div className="wrap stack" style={{ maxWidth: 860 }}>
        {offline && <div className="notice amber">Not connected to the Exam Centre. Keep writing: your answers are kept on this computer and will be sent when it reconnects.</div>}
        {away && (
          <div className="notice red row">
            <span className="grow">Stay on the exam page. Leaving it is recorded and your invigilator can see it.</span>
            <button className="btn ghost" onClick={() => setAway(false)}>
              OK
            </button>
          </div>
        )}
        {error && <div className="notice red">{error}</div>}
        {index === 0 && exam.instructions && <div className="notice blue" style={{ whiteSpace: 'pre-wrap' }}>{exam.instructions}</div>}

        {q && (
          <div className="card stack">
            <div className="row">
              <strong className="grow">Question {index + 1}</strong>
              <span className="muted small">
                {q.allocatedScore} mark{q.allocatedScore === 1 ? '' : 's'}
              </span>
            </div>
            {q.parentQuestionId && passages[q.parentQuestionId] && <MathText className="passage" text={passages[q.parentQuestionId]} />}
            <MathText className="qtext" text={q.text} />
            {q.attachments?.map((x, i) =>
              x.src && x.image ? (
                <img key={i} className="qimg" src={mediaUrl(x.src)} alt={x.name || 'Diagram'} />
              ) : (
                <div key={i} className="muted small">
                  {x.name}: {x.src ? <a href={mediaUrl(x.src)} target="_blank" rel="noreferrer">open</a> : 'not downloaded. Tell your invigilator.'}
                </div>
              ),
            )}
            {q.options.length ? (
              <div className="stack" style={{ gap: 8 }}>
                {q.options.map((o, i) => {
                  const on = answers[q.id]?.o === o.id
                  return (
                    <button key={o.id} type="button" className={`option${on ? ' on' : ''}`} onClick={() => set(on ? null : { o: o.id })} aria-pressed={on}>
                      <span className="key">{String.fromCharCode(65 + i)}</span>
                      <span style={{ paddingTop: 3, whiteSpace: 'pre-wrap' }}>
                        <MathText text={o.text} inline />
                        {o.image && <img className="optimg" src={mediaUrl(o.image)} alt={`Option ${String.fromCharCode(65 + i)}`} />}
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <textarea value={answers[q.id]?.t ?? ''} onChange={(e) => set(e.target.value ? { t: e.target.value } : null)} placeholder="Write your answer here" spellCheck={false} />
            )}
          </div>
        )}

        <div className="row">
          <button className="btn outline" disabled={index === 0} onClick={() => setIndex(index - 1)}>
            ← Previous
          </button>
          <div className="grow" />
          {index < questions.length - 1 ? (
            <button className="btn" onClick={() => setIndex(index + 1)}>
              Next →
            </button>
          ) : (
            <button className="btn green" onClick={() => setConfirm(true)} disabled={submitting}>
              Submit
            </button>
          )}
        </div>

        <div className="card stack">
          <div className="row">
            <strong className="grow">All questions</strong>
            <button className="btn green" onClick={() => setConfirm(true)} disabled={submitting}>
              {submitting ? 'Submitting…' : 'Submit exam'}
            </button>
          </div>
          <div className="navgrid">
            {questions.map((x, i) => (
              <button key={x.id} className={`${answers[x.id]?.o || answers[x.id]?.t?.trim() ? 'done' : ''}${i === index ? ' here' : ''}`} onClick={() => setIndex(i)} aria-label={`Question ${i + 1}`}>
                {i + 1}
              </button>
            ))}
          </div>
        </div>
      </div>

      {confirm && (
        <div className="overlay">
          <div className="card stack">
            <h2>Submit your exam?</h2>
            <p style={{ margin: 0 }}>
              {answered < questions.length ? `You have not answered ${questions.length - answered} question${questions.length - answered === 1 ? '' : 's'}.` : 'You answered every question.'} You can&apos;t change
              your answers after submitting.
            </p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn outline" onClick={() => setConfirm(false)}>
                Keep writing
              </button>
              <button className="btn green" onClick={() => (setConfirm(false), void submit())}>
                Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Done({ title, r, onOut }: { title: string; r: Result; onOut: () => void }) {
  return (
    <div className="narrow">
      <div className="card stack" style={{ textAlign: 'center' }}>
        <h1>Submitted</h1>
        <p className="muted" style={{ margin: 0 }}>
          {title}
          {r.autoSubmitted ? ' · submitted when the time ran out' : ''}
        </p>
        {r.score !== null && (
          <div style={{ fontSize: 44, fontWeight: 800, color: 'var(--green)' }}>
            {r.score}
            <span style={{ fontSize: 22, color: 'var(--muted)' }}> / {r.total}</span>
          </div>
        )}
        {r.score === null && <p style={{ margin: 0 }}>Your answers are saved. You'll see your result on the Schola website or app when your school releases it.</p>}
        <button className="btn big" onClick={onOut}>
          Sign out
        </button>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
