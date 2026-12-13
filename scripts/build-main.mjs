// Bundles the Electron main process and the plain-Node server (for testing without Electron).
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))

const common = { bundle: true, platform: 'node', target: 'node20', format: 'cjs', sourcemap: false, external: ['electron'], logLevel: 'info', define: { __APP_VERSION__: JSON.stringify(version) } }
await build({ ...common, entryPoints: ['electron/main.ts'], outfile: 'dist/main.js' })
await build({ ...common, entryPoints: ['server/standalone.ts'], outfile: 'dist/standalone.js' })
