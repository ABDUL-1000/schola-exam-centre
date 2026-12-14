import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { call, clock } from './http'
import './styles.css'

/** The invigilator's window (only on the Exam Centre computer). */

const secret = decodeURIComponent(location.hash.slice(1))
const admin = <T,>(path: string, init: { method?: string; body?: unknown } = {}) => call<T>(`/admin/api${path}`, { ...init, headers: { 'x-admin': secret } })

interface Overview {
  centreName: string
  school: { name: string; logo: string | null }
  serverUrl: string
  clockOffsetMin: number
  packageAt: number | null
  lastSyncAt: number | null
  lastSyncError: string | null
  kioskCode: string | null
  kioskOnly: boolean
  labPcs: number
  kioskPcs: number
  exams: { id: string; title: string; subject: string; className: string; minutes: number | null; questions: number; open: boolean; makeupOnly?: boolean; students: number; writing: number; submitted: number; writtenOnline: number }[]
  attempts: {
    id: string
    student: string
    examNo: string
    exam: string
    status: 'writing' | 'submitted'
    answered: number
    questions: number
    remainingSec: number | null
    focusLosses: number
    extraMin: number
    score: number | null
    total: number | null
    autoSubmitted: boolean
    client: 'kiosk' | 'browser'
    sync: { status: 'synced' | 'duplicate' | 'failed'; message?: string; at: number } | null
  }[]
  pending: number
  synced: number
}
interface State {
  state: 'new' | 'locked' | 'ready'
  port: number
  addresses: string[]
  centre?: Overview
}

const when = (t: number | null) => (t ? new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never')

function App() {
  const [s, setS] = useState<State | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    admin<State>('/state')
      .then((x) => (setS(x), setError(null)))
      .catch((e: Error) => setError(e.message))
  }, [])
  useEffect(() => {
    load()
    const t = setInterval(load, 3000)
    return () => clearInterval(t)
  }, [load])

  if (!secret) return <div className="narrow notice red">Open the Exam Centre from the Schola Exam Centre app.</div>
  if (!s) return <div className="narrow muted">{error ?? 'Starting…'}</div>
  if (s.state === 'new') return <Setup onDone={load} />
  if (s.state === 'locked') return <Unlock onDone={load} />
  return <Dashboard s={s} reload={load} />
}

function Setup({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ email: '', password: '', name: 'Computer lab', pin: '', pin2: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  const go = async (e: React.FormEvent) => {
    e.preventDefault()
    if (f.pin.length < 6) return setError('Choose an exam PIN of at least 6 characters.')
    if (f.pin !== f.pin2) return setError("The two PINs don't match.")
    setBusy(true)
    setError(null)
    try {
      await admin('/setup', { body: { email: f.email, password: f.password, name: f.name, pin: f.pin } })
      onDone()
    } catch (err) {
      setError((err as Error).message)
    }
    setBusy(false)
  }
  return (
    <div className="narrow" style={{ maxWidth: 520 }}>
      <form className="card stack" onSubmit={go}>
        <div>
          <h1>Set up the Exam Centre</h1>
          <p className="muted" style={{ margin: '6px 0 0' }}>
            This computer will run CBT exams for the lab PCs on your school network, with no internet needed on exam day. You need the internet now, once.
          </p>
        </div>
        <label>
          School email (your Schola school account)
          <input type="email" value={f.email} onChange={set('email')} autoFocus required />
        </label>
        <label>
          Password
          <input type="password" value={f.password} onChange={set('password')} required />
        </label>
        <label>
          Name for this computer
          <input value={f.name} onChange={set('name')} placeholder="e.g. ICT lab" />
        </label>
        <div className="notice blue">
          Choose an <b>exam PIN</b>. It locks the questions and answers on this computer. You&apos;ll enter it each time you open the Exam Centre. Keep it with the exam officer; nobody can recover it.
        </div>
        <div className="row">
          <label className="grow">
            Exam PIN
            <input type="password" value={f.pin} onChange={set('pin')} minLength={6} required />
          </label>
          <label className="grow">
            Type it again
            <input type="password" value={f.pin2} onChange={set('pin2')} minLength={6} required />
          </label>
        </div>
        {error && <div className="notice red">{error}</div>}
        <button className="btn big" disabled={busy}>
          {busy ? 'Signing in…' : 'Set up'}
        </button>
        <p className="muted small" style={{ margin: 0 }}>
          This doesn&apos;t sign you out of the Schola website. The school can remove this computer any time.
        </p>
      </form>
    </div>
  )
}

function Unlock({ onDone }: { onDone: () => void }) {
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const go = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await admin('/unlock', { body: { pin } })
      onDone()
    } catch (err) {
      setError((err as Error).message)
    }
    setBusy(false)
  }
  return (
    <div className="narrow">
      <form className="card stack" onSubmit={go}>
        <h1>Exam Centre is locked</h1>
        <p className="muted" style={{ margin: 0 }}>
          Enter the exam PIN to open it. Lab PCs can&apos;t sign in until you do.
        </p>
        <label>
          Exam PIN
          <input type="password" value={pin} onChange={(e) => setPin(e.target.value)} autoFocus />
        </label>
        {error && <div className="notice red">{error}</div>}
        <button className="btn big" disabled={busy || !pin}>
          {busy ? 'Opening…' : 'Open'}
        </button>
      </form>
    </div>
  )
}

type Tab = 'exams' | 'live' | 'sync' | 'slips'

function Dashboard({ s, reload }: { s: State; reload: () => void }) {
  const c = s.centre!
  const [tab, setTab] = useState<Tab>('exams')
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null)
  const writing = c.attempts.filter((a) => a.status === 'writing').length
  const act = async (fn: () => Promise<unknown>, ok?: string | ((r: any) => string)) => {
    setMsg(null)
    try {
      const r = await fn()
      if (ok) setMsg({ tone: 'green', text: typeof ok === 'function' ? ok(r) : ok })
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message })
    }
    reload()
  }

  return (
    <div>
      <div className="brand noprint" style={{ padding: '16px 0' }}>
        <div className="wrap row" style={{ paddingTop: 0, paddingBottom: 0 }}>
          <div className="grow">
            <h2>{c.school.name}</h2>
            <div className="muted small">Schola Exam Centre · {c.centreName}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="muted small">Lab PCs: open this in a browser</div>
            {s.addresses.length ? (
              s.addresses.map((a) => (
                <div key={a} className="big-address">
                  {a.replace('http://', '')}
                </div>
              ))
            ) : (
              <div className="big-address">Not on a network</div>
            )}
          </div>
          <button className="btn outline" onClick={() => void act(() => admin('/lock', { method: 'POST' }))} disabled={writing > 0} title={writing ? 'Students are writing' : ''}>
            Lock
          </button>
        </div>
      </div>

      <div className="wrap stack">
        {Math.abs(c.clockOffsetMin) >= 2 && (
          <div className="notice amber noprint">
            This computer&apos;s clock is {Math.abs(c.clockOffsetMin)} minutes {c.clockOffsetMin > 0 ? 'behind' : 'ahead'}. Exam times are corrected automatically, but please fix the clock in Windows settings.
          </div>
        )}
        {!s.addresses.length && <div className="notice amber noprint">This computer isn&apos;t connected to a network. Connect it to the lab&apos;s Wi-Fi router or switch so the lab PCs can reach it.</div>}
        {msg && <div className={`notice ${msg.tone} noprint`}>{msg.text}</div>}

        <div className="tabs noprint">
          {(
            [
              ['exams', 'Exams'],
              ['live', `Live${writing ? ` (${writing} writing)` : ''}`],
              ['sync', `Sync${c.pending ? ` (${c.pending} waiting)` : ''}`],
              ['slips', 'PIN slips'],
            ] as [Tab, string][]
          ).map(([k, label]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </div>

        {tab === 'exams' && <Exams c={c} act={act} />}
        {tab === 'live' && <Live c={c} act={act} />}
        {tab === 'sync' && <Sync c={c} act={act} />}
        {tab === 'slips' && <Slips c={c} />}
      </div>
    </div>
  )
}

type Act = (fn: () => Promise<unknown>, ok?: string | ((r: any) => string)) => Promise<void>

function Exams({ c, act }: { c: Overview; act: Act }) {
  const [picking, setPicking] = useState(false)
  return (
    <div className="stack">
      <div className="row">
        <p className="muted grow" style={{ margin: 0 }}>
          Exams on this computer{c.packageAt ? `, last downloaded ${when(c.packageAt)}` : ''}. Open an exam when students are seated; close it when they finish.
        </p>
        <button className="btn" onClick={() => setPicking(true)}>
          Get exams from Schola
        </button>
      </div>
      {!c.exams.length && <div className="card muted">No exams yet. Click &quot;Get exams from Schola&quot; while this computer has internet.</div>}
      {c.exams.map((e) => (
        <div key={e.id} className="card row">
          <div className="grow">
            <h3>{e.title}</h3>
            <div className="muted small">
              {[e.className, e.subject, `${e.questions} questions`, e.minutes ? `${e.minutes} min` : 'No time limit', `${e.students} students`].join(' · ')}
            </div>
            <div className="small" style={{ marginTop: 4 }}>
              {e.writing > 0 && <span className="badge amber">{e.writing} writing</span>} {e.submitted > 0 && <span className="badge green">{e.submitted} submitted</span>}{' '}
              {e.writtenOnline > 0 && <span className="badge grey">{e.writtenOnline} wrote online</span>}{' '}
              {e.makeupOnly && <span className="badge amber">Make-up / retake only</span>}
            </div>
          </div>
          {e.open ? <span className="badge green">Open</span> : <span className="badge grey">Closed</span>}
          <button className={`btn ${e.open ? 'outline' : 'green'}`} onClick={() => void act(() => admin(`/exams/${e.id}/open`, { body: { open: !e.open } }))}>
            {e.open ? 'Close' : 'Open'}
          </button>
          <button className="btn ghost" onClick={() => confirm(`Remove "${e.title}" from this computer?`) && void act(() => admin(`/exams/${e.id}`, { method: 'DELETE' }), 'Exam removed')}>
            Remove
          </button>
        </div>
      ))}
      {picking && <Picker onClose={() => setPicking(false)} act={act} />}
    </div>
  )
}

interface CloudExam {
  id: string
  title: string
  type: string | null
  allocatedTime: number | null
  class: { name: string }
  subject: { name: string }
  questionCount: number
  alreadyWritten: number
  supported: boolean
  downloaded: boolean
  /** A closed exam with make-ups or retakes still to write. */
  makeupOnly?: boolean
}

function Picker({ onClose, act }: { onClose: () => void; act: Act }) {
  const [list, setList] = useState<CloudExam[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    admin<CloudExam[]>('/cloud-exams')
      .then((l) => (setList(l), setPicked(new Set(l.filter((e) => e.downloaded).map((e) => e.id)))))
      .catch((e: Error) => setError(e.message))
  }, [])
  const toggle = (id: string) => setPicked((p) => (p.has(id) ? (p.delete(id), new Set(p)) : new Set(p.add(id))))
  const go = async () => {
    setBusy(true)
    await act(async () => {
      const r = await admin<{ exams: number; students: number; retakes?: number; picturesFailed?: number }>('/download', { body: { examIds: [...picked] } })
      onClose()
      return r
    }, (r: { retakes?: number; picturesFailed?: number }) =>
      [
        'Exams downloaded. Print the PIN slips for any new students.',
        r.retakes ? `${r.retakes} retake${r.retakes === 1 ? '' : 's'} ready to write again.` : '',
        r.picturesFailed ? `${r.picturesFailed} picture${r.picturesFailed === 1 ? '' : 's'} could not be downloaded. Check the internet and download again.` : '',
      ].filter(Boolean).join(' '),
    )
    setBusy(false)
  }
  return (
    <div className="overlay">
      <div className="card stack" style={{ maxWidth: 760, maxHeight: '85vh', overflow: 'auto' }}>
        <h2>Get exams from Schola</h2>
        <p className="muted" style={{ margin: 0 }}>
          Published, approved CBT exams. Downloading again refreshes them; answers already written here are kept.
        </p>
        {error && <div className="notice red">{error}</div>}
        {!list && !error && <div className="muted">Loading…</div>}
        {list && !list.length && <div className="muted">No published, approved exams on Schola yet.</div>}
        {list && list.length > 0 && (
          <table>
            <thead>
              <tr>
                <th />
                <th>Exam</th>
                <th>Class</th>
                <th>Questions</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {list.map((e) => (
                <tr key={e.id} style={{ opacity: e.supported ? 1 : 0.5 }}>
                  <td>
                    <input type="checkbox" disabled={!e.supported} checked={picked.has(e.id)} onChange={() => toggle(e.id)} aria-label={e.title} />
                  </td>
                  <td>
                    <strong>{e.title}</strong>
                    <div className="muted small">
                      {e.subject.name}
                      {!e.supported ? ' · has file-upload questions (online only)' : ''}
                      {e.alreadyWritten ? ` · ${e.alreadyWritten} already wrote online` : ''}
                      {e.makeupOnly ? ' · closed: make-ups and retakes only' : ''}
                    </div>
                  </td>
                  <td>{e.class.name}</td>
                  <td>{e.questionCount}</td>
                  <td>{e.allocatedTime ? `${e.allocatedTime} min` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn outline" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={busy || !picked.size} onClick={() => void go()}>
            {busy ? 'Downloading…' : `Download ${picked.size || ''}`}
          </button>
        </div>
      </div>
    </div>
  )
}

function Live({ c, act }: { c: Overview; act: Act }) {
  const [filter, setFilter] = useState<'writing' | 'all'>('writing')
  const rows = c.attempts.filter((a) => filter === 'all' || a.status === 'writing')
  return (
    <div className="stack">
      <div className="card row">
        <div className="grow">
          <strong>Lab exit code: </strong>
          <span className="mono" style={{ fontSize: 22, fontWeight: 800, letterSpacing: 2 }}>
            {c.kioskCode ?? '…'}
          </span>
          <div className="muted small">To close the Schola Exam Kiosk app on a lab PC, press Ctrl + Shift + F12 there and type this code. Don&apos;t show it to students.</div>
        </div>
        <button className="btn ghost" onClick={() => void act(() => admin('/kiosk/code', { method: 'POST' }), 'New exit code made')}>
          New code
        </button>
        <label className="row" style={{ flexDirection: 'row', fontWeight: 600 }}>
          <input type="checkbox" checked={c.kioskOnly} onChange={(e) => void act(() => admin('/kiosk/only', { body: { on: e.target.checked } }))} />
          Kiosk app only (no browsers)
        </label>
      </div>
      <div className="row">
        <p className="muted grow" style={{ margin: 0 }}>
          <strong>
            {c.labPcs} lab PC{c.labPcs === 1 ? '' : 's'} connected
          </strong>
          {c.labPcs > 0 && ` (${c.kioskPcs} on the kiosk app)`}. Updates every few seconds. A student whose PC fails can sign in on another one and carry on.
        </p>
        <select value={filter} onChange={(e) => setFilter(e.target.value as 'writing' | 'all')}>
          <option value="writing">Writing now</option>
          <option value="all">Everyone</option>
        </select>
      </div>
      {!rows.length ? (
        <div className="card muted">{filter === 'writing' ? 'Nobody is writing right now.' : 'No attempts yet.'}</div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Exam</th>
                <th>Answered</th>
                <th>Time left</th>
                <th>Left page</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td>
                    <strong>{a.student}</strong>
                    <div className="muted small">
                      No. {a.examNo} · {a.client === 'kiosk' ? 'Kiosk app' : <span style={{ color: 'var(--amber)' }}>Browser</span>}
                    </div>
                  </td>
                  <td>{a.exam}</td>
                  <td>
                    {a.answered}/{a.questions}
                  </td>
                  <td className="mono">
                    {a.remainingSec !== null ? clock(a.remainingSec) : a.status === 'writing' ? 'No limit' : '—'}
                    {a.extraMin ? <span className="muted small"> (+{a.extraMin}m)</span> : null}
                  </td>
                  <td>{a.focusLosses ? <span className={`badge ${a.focusLosses >= 3 ? 'red' : 'amber'}`}>{a.focusLosses}×</span> : <span className="muted">—</span>}</td>
                  <td>
                    {a.status === 'writing' ? (
                      <span className="badge amber">Writing</span>
                    ) : (
                      <span className="badge green">
                        Submitted{a.autoSubmitted ? ' (time up)' : ''}
                        {a.score !== null ? ` · ${a.score}/${a.total}` : ''}
                      </span>
                    )}
                  </td>
                  <td>
                    {a.status === 'writing' && (
                      <button className="btn outline small" onClick={() => void act(() => admin(`/attempts/${a.id}/time`, { body: { minutes: 5 } }), `5 more minutes for ${a.student}`)}>
                        +5 min
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Sync({ c, act }: { c: Overview; act: Act }) {
  const [busy, setBusy] = useState(false)
  const failed = c.attempts.filter((a) => a.sync?.status === 'failed')
  return (
    <div className="stack">
      <div className="card stack">
        <div className="row">
          <div className="grow">
            <h3>{c.pending ? `${c.pending} submitted attempt${c.pending === 1 ? '' : 's'} waiting to go to Schola` : 'Everything is on Schola'}</h3>
            <div className="muted small">
              {c.synced} on Schola · last sync {when(c.lastSyncAt)}. When this computer has internet, it syncs by itself every 2 minutes.
            </div>
          </div>
          <button
            className="btn"
            disabled={busy || !c.pending}
            onClick={async () => {
              setBusy(true)
              await act(async () => admin('/sync', { method: 'POST' }), 'Sync finished.')
              setBusy(false)
            }}
          >
            {busy ? 'Syncing…' : 'Sync now'}
          </button>
        </div>
        {c.lastSyncError && <div className="notice red">{c.lastSyncError}</div>}
        <p className="muted small" style={{ margin: 0 }}>
          Schola marks every attempt again with its own answers, and adds CA scores to the gradebook like an online CBT. Results show to students and parents when you release them on Schola.
        </p>
      </div>
      {failed.length > 0 && (
        <div className="card" style={{ padding: 0 }}>
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Exam</th>
                <th>Why it wasn&apos;t saved</th>
              </tr>
            </thead>
            <tbody>
              {failed.map((a) => (
                <tr key={a.id}>
                  <td>{a.student}</td>
                  <td>{a.exam}</td>
                  <td className="small">{a.sync?.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Slips({ c }: { c: Overview }) {
  const [examId, setExamId] = useState('')
  const [data, setData] = useState<{ school: string; students: { name: string; className: string; examNo: string; pin: string; regNumber: string | null }[] } | null>(null)
  useEffect(() => {
    admin<typeof data>(`/slips${examId ? `?examId=${examId}` : ''}`).then(setData, () => setData(null))
  }, [examId])
  return (
    <div className="stack">
      <div className="row noprint">
        <select value={examId} onChange={(e) => setExamId(e.target.value)}>
          <option value="">All classes with exams here</option>
          {c.exams.map((e) => (
            <option key={e.id} value={e.id}>
              {e.className} · {e.title}
            </option>
          ))}
        </select>
        <div className="grow muted small">Cut along the lines and give each student their slip. Each student keeps the same number and PIN for every exam here.</div>
        <button className="btn" onClick={() => window.print()} disabled={!data?.students.length}>
          Print
        </button>
      </div>
      {!data?.students.length ? (
        <div className="card muted">No students yet. Download exams first.</div>
      ) : (
        <div className="slips">
          {data.students.map((s) => (
            <div key={s.examNo} className="slip">
              <div className="muted">{data.school}</div>
              <b>{s.name}</b>
              <div>{s.className}</div>
              <div style={{ marginTop: 6 }}>
                Exam no. <b className="mono">{s.examNo}</b> &nbsp; PIN <b className="mono">{s.pin}</b>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
