import { app, BrowserWindow, dialog } from 'electron'
import { autoUpdater } from 'electron-updater'

/**
 * Updates from https://schola.com.ng/installers/latest.yml (written by electron-builder
 * next to the installer). A new version downloads quietly in the background and is
 * installed only when nobody is writing: straight away if the invigilator agrees, or
 * when the Exam Centre is next closed. With no internet nothing happens.
 */
export function startUpdates(win: BrowserWindow, writing: () => boolean) {
  if (!app.isPackaged) return
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.logger = null

  let asked = false
  autoUpdater.on('update-downloaded', (info) => {
    if (asked || win.isDestroyed()) return
    if (writing()) return // installs when the Exam Centre is next closed
    asked = true
    const choice = dialog.showMessageBoxSync(win, {
      type: 'info',
      buttons: ['Restart and update', 'Later'],
      defaultId: 0,
      cancelId: 1,
      message: `Schola Exam Centre ${info.version} is ready.`,
      detail: 'Restarting takes about a minute. Downloaded exams and answers are kept. If you choose Later, it updates the next time you close the Exam Centre.',
    })
    if (choice === 0 && !writing()) autoUpdater.quitAndInstall(true, true)
  })
  autoUpdater.on('error', (e) => console.warn('[update]', e?.message || e))

  const check = () => {
    if (writing()) return
    autoUpdater.checkForUpdates().catch(() => undefined)
  }
  setTimeout(check, 30_000)
  setInterval(check, 4 * 60 * 60_000)
}
