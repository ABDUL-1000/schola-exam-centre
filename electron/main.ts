import { join } from 'node:path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import { boot } from '../server/boot'
import { startUpdates } from './updater'

/**
 * Schola Exam Centre. The window is the invigilator's screen; the same app serves the
 * exam page to lab PCs on the school network. Closing the window stops the exams, so we ask.
 */

let stop: (() => void) | null = null

if (!app.requestSingleInstanceLock()) app.quit()

app.whenReady().then(async () => {
  let started: Awaited<ReturnType<typeof boot>>
  try {
    started = await boot({ dataDir: join(app.getPath('userData'), 'centre'), uiDir: join(__dirname, 'ui') })
  } catch (e) {
    dialog.showErrorBox('Schola Exam Centre', `The Exam Centre couldn't start: ${(e as Error).message}`)
    app.quit()
    return
  }
  stop = started.stop

  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'Schola Exam Centre',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  // The secret only this window knows (in the #fragment, which is never sent over the network).
  void win.loadURL(`http://127.0.0.1:${started.port}/admin#${started.adminSecret}`)
  // Links (e.g. Schola website) open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  const writing = () => started.centre.state === 'ready' && started.centre.overview().attempts.some((a) => a.status === 'writing')
  startUpdates(win, writing)
  win.on('close', (e) => {
    if (!writing()) return
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Keep the Exam Centre open', 'Close anyway'],
      defaultId: 0,
      cancelId: 0,
      message: 'Students are writing now.',
      detail: 'If you close the Exam Centre, the lab PCs lose their connection until you open it again. Their answers so far are safe.',
    })
    if (choice === 0) e.preventDefault()
  })
})

app.on('second-instance', () => BrowserWindow.getAllWindows()[0]?.focus())
app.on('window-all-closed', () => {
  stop?.()
  app.quit()
})
