import { createServer, type Server } from 'node:http'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import express, { type NextFunction, type Request, type Response } from 'express'
import { CloudError } from './cloud'
import { Centre, Problem } from './centre'

/**
 * The centre's web server on the school network.
 *  - /            the student exam page (any lab PC's browser)
 *  - /api/...     what that page talks to
 *  - /admin       the invigilator window: only from this computer, with the launch secret
 */

const isLocal = (req: Request) => {
  const ip = req.socket.remoteAddress ?? ''
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'
}

/** Wrong PINs from one lab PC: slow down guessing. */
const failures = new Map<string, { n: number; until: number }>()
function guard(ip: string) {
  const f = failures.get(ip)
  if (f && f.n >= 8 && f.until > Date.now()) throw new Problem('Too many wrong tries. Wait 5 minutes or ask your invigilator.', 429)
}
function failed(ip: string) {
  const f = failures.get(ip)
  const fresh = !f || f.until < Date.now()
  failures.set(ip, { n: fresh ? 1 : f.n + 1, until: Date.now() + 5 * 60_000 })
}

export function lanAddresses(port: number) {
  const out: string[] = []
  for (const list of Object.values(networkInterfaces())) {
    for (const n of list ?? []) if (n.family === 'IPv4' && !n.internal) out.push(`http://${n.address}${port === 80 ? '' : `:${port}`}`)
  }
  return out
}

export function makeApp(centre: Centre, opts: { uiDir: string; adminSecret: string; port: () => number }) {
  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '5mb' }))
  app.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    next()
  })

  const run =
    (fn: (req: Request, res: Response) => unknown | Promise<unknown>) =>
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await fn(req, res)
        if (!res.headersSent) res.json({ data: data ?? null })
      } catch (e) {
        next(e)
      }
    }
  const student = (req: Request) => centre.studentFor(req.get('x-session') ?? undefined)

  // Count lab PCs talking to the centre (and which use the kiosk app) for the dashboards.
  app.use('/api', (req, _res, next) => {
    centre.seen(req.socket.remoteAddress ?? '', /ScholaKiosk\//.test(req.get('user-agent') ?? ''))
    next()
  })

  // The kiosk app's own pages (setup, exit) ask these from another origin.
  const openToKiosk = (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    next()
  }
  app.options(['/api/hello', '/api/kiosk', '/api/kiosk/exit'], openToKiosk, (_req, res) => void res.sendStatus(204))
  app.use(['/api/hello', '/api/kiosk', '/api/kiosk/exit'], openToKiosk)
  app.get('/api/kiosk', run(() => centre.kioskInfo()))
  app.post(
    '/api/kiosk/exit',
    run((req) => {
      const ip = req.socket.remoteAddress ?? ''
      guard(ip)
      if (!centre.checkKioskCode(req.body?.code)) {
        failed(ip)
        throw new Problem('Wrong exit code.', 401)
      }
      return { ok: true }
    }),
  )

  // ── Student API ──────────────────────────────────────────
  app.get('/api/hello', run(() => ({ ready: centre.state === 'ready', school: centre.state === 'ready' ? centre.overview().school.name : null })))
  app.post(
    '/api/login',
    run((req) => {
      const ip = req.socket.remoteAddress ?? ''
      guard(ip)
      try {
        return centre.studentLogin(req.body?.login, req.body?.pin, /ScholaKiosk\//.test(req.get('user-agent') ?? ''))
      } catch (e) {
        if (e instanceof Problem && e.status === 401) failed(ip)
        throw e
      }
    }),
  )
  app.get(
    '/api/me',
    run((req) => {
      const s = student(req)
      return { student: centre.studentInfo(s), exams: centre.examsFor(s) }
    }),
  )
  app.post('/api/exams/:id/start', run((req) => centre.start(student(req), String(req.params.id))))
  app.get('/api/attempts/:id', run((req) => centre.status(student(req), String(req.params.id))))
  app.put('/api/attempts/:id/answers', run((req) => centre.saveAnswers(student(req), String(req.params.id), req.body?.answers)))
  app.post('/api/attempts/:id/away', run((req) => centre.focusLost(student(req), String(req.params.id))))
  // Pictures in questions. An <img> can't send headers, so the sign-in comes in the address.
  app.get('/api/media/:name', (req, res, next) => {
    try {
      centre.studentFor(typeof req.query.s === 'string' ? req.query.s : undefined)
      const m = centre.media(String(req.params.name))
      res.set('Content-Type', m.mime).set('Cache-Control', 'private, max-age=3600').send(m.data)
    } catch (e) {
      next(e)
    }
  })
  app.post('/api/attempts/:id/submit', run((req) => centre.submit(student(req), String(req.params.id), req.body?.answers)))

  // ── Invigilator API (this computer only) ─────────────────
  const admin = express.Router()
  admin.use((req, _res, next) => {
    if (!isLocal(req) || req.get('x-admin') !== opts.adminSecret) return next(new Problem('Not allowed', 403))
    next()
  })
  admin.get(
    '/state',
    run(() => ({
      state: centre.state,
      port: opts.port(),
      addresses: lanAddresses(opts.port()),
      ...(centre.state === 'ready' ? { centre: centre.overview() } : {}),
    })),
  )
  admin.post('/setup', run((req) => centre.signIn(req.body ?? {})))
  admin.post('/unlock', run((req) => centre.unlock(req.body?.pin)))
  admin.post('/lock', run(() => centre.lock()))
  admin.get('/cloud-exams', run(() => centre.cloudExams()))
  admin.post('/download', run((req) => centre.download(Array.isArray(req.body?.examIds) ? req.body.examIds.map(String) : [])))
  admin.post('/exams/:id/open', run((req) => centre.setOpen(String(req.params.id), !!req.body?.open)))
  admin.delete('/exams/:id', run((req) => centre.removeExam(String(req.params.id))))
  admin.post('/attempts/:id/time', run((req) => centre.addTime(String(req.params.id), Number(req.body?.minutes) || 0)))
  admin.post('/kiosk/code', run(() => centre.newKioskCode()))
  admin.post('/kiosk/only', run((req) => centre.setKioskOnly(!!req.body?.on)))
  admin.get('/slips', run((req) => centre.slips(typeof req.query.examId === 'string' ? req.query.examId : undefined)))
  admin.post('/sync', run(() => centre.sync()))
  app.use('/admin/api', admin)

  // ── Pages ────────────────────────────────────────────────
  app.get('/admin', (req, res, next) => (isLocal(req) ? res.sendFile(join(opts.uiDir, 'admin.html')) : next(new Problem('Not found', 404))))
  app.use(express.static(opts.uiDir, { index: 'index.html' }))

  // ── Errors ───────────────────────────────────────────────
  app.use((e: unknown, _req: Request, res: Response, _next: NextFunction) => {
    void _next
    const status = e instanceof Problem ? e.status : e instanceof CloudError ? 502 : 500
    const message = e instanceof Problem || e instanceof CloudError ? e.message : 'Something went wrong on the Exam Centre'
    if (status >= 500) console.error(e)
    res.status(status).json({ message })
  })
  return app
}

/** Listen on the network (first free port from 8080). */
export async function listen(app: express.Express, first = 8080): Promise<{ server: Server; port: number }> {
  for (let port = first; port < first + 20; port++) {
    const server = createServer(app)
    const ok = await new Promise<boolean>((resolve) => {
      server.once('error', () => resolve(false))
      server.listen(port, '0.0.0.0', () => resolve(true))
    })
    if (ok) return { server, port }
  }
  throw new Error('No free port for the Exam Centre (8080 to 8099 are all in use)')
}
