import { join } from 'node:path'
import { boot } from './boot'

/** Run the centre without Electron (testing): node dist/standalone.js [dataDir] */
const dataDir = process.argv[2] || join(process.cwd(), '.centre-data')
const secret = process.env.ADMIN_SECRET
void boot({ dataDir, uiDir: join(__dirname, 'ui'), port: Number(process.env.PORT) || 8080, adminSecret: secret }).then(({ port, adminSecret }) => {
  console.log(`Exam Centre on port ${port}`)
  console.log(`Invigilator: http://127.0.0.1:${port}/admin#${adminSecret}`)
})
