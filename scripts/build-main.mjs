// Bundles the Electron main process and the plain-Node server (for testing without Electron).
import { build } from 'esbuild'

const common = { bundle: true, platform: 'node', target: 'node20', format: 'cjs', sourcemap: false, external: ['electron'], logLevel: 'info' }
await build({ ...common, entryPoints: ['electron/main.ts'], outfile: 'dist/main.js' })
await build({ ...common, entryPoints: ['server/standalone.ts'], outfile: 'dist/standalone.js' })
