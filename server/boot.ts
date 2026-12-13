import { randomBytes } from 'node:crypto'
import { Centre } from './centre'
import { listen, makeApp } from './http'

/** Start the centre: web server, timer sweep, and syncing whenever the internet is back. */
export async function boot(opts: { dataDir: string; uiDir: string; port?: number; adminSecret?: string }) {
  const centre = new Centre(opts.dataDir)
  const adminSecret = opts.adminSecret ?? randomBytes(24).toString('base64url')
  let port = 0
  const app = makeApp(centre, { uiDir: opts.uiDir, adminSecret, port: () => port })
  const l = await listen(app, opts.port ?? 8080)
  port = l.port

  // Submit students whose time ran out, even if their PC went off.
  const sweep = setInterval(() => centre.sweep(), 5_000)
  // Try to upload every 2 minutes; quietly fails while offline.
  const auto = setInterval(() => {
    if (centre.state === 'ready' && centre.overview().pending > 0) void centre.sync().catch(() => undefined)
  }, 120_000)

  const stop = () => {
    clearInterval(sweep)
    clearInterval(auto)
    if (centre.vault.unlocked) centre.vault.flush()
    l.server.close()
  }
  return { centre, port, adminSecret, stop }
}
