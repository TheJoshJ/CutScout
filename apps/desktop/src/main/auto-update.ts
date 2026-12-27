import { dialog, type BrowserWindow } from "electron"
import electronUpdater, { type UpdateDownloadedEvent } from "electron-updater"

const { autoUpdater } = electronUpdater

const initialCheckDelayMs = 15_000
const recurringCheckIntervalMs = 4 * 60 * 60 * 1000

export function registerAutoUpdates(
  isPackaged: boolean,
  getMainWindow: () => BrowserWindow | null,
  confirmQuit: () => Promise<boolean>
): () => void {
  if (!isPackaged) return () => undefined

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.disableWebInstaller = true
  autoUpdater.logger = console

  let checking = false
  let offeredVersion: string | null = null

  const check = async (): Promise<void> => {
    if (checking) return
    checking = true
    try {
      // The download is a second promise, which rejects when the connection drops midway.
      await (await autoUpdater.checkForUpdates())?.downloadPromise
    } catch (error) {
      console.warn("CutScout could not check for updates:", error)
    } finally {
      checking = false
    }
  }

  const onError = (error: Error): void => {
    console.warn("CutScout auto-update failed:", error)
  }

  const onDownloaded = (update: UpdateDownloadedEvent): void => {
    // Every later check reports the same download again; "Later" was already an answer.
    if (offeredVersion === update.version) return
    offeredVersion = update.version
    void showUpdateReady(update.version, getMainWindow(), confirmQuit)
  }

  autoUpdater.on("error", onError)
  autoUpdater.on("update-downloaded", onDownloaded)

  const initialTimer = setTimeout(() => void check(), initialCheckDelayMs)
  const recurringTimer = setInterval(() => void check(), recurringCheckIntervalMs)
  initialTimer.unref()
  recurringTimer.unref()

  return () => {
    clearTimeout(initialTimer)
    clearInterval(recurringTimer)
    autoUpdater.removeListener("error", onError)
    autoUpdater.removeListener("update-downloaded", onDownloaded)
  }
}

async function showUpdateReady(
  version: string,
  mainWindow: BrowserWindow | null,
  confirmQuit: () => Promise<boolean>
): Promise<void> {
  const options = {
    type: "info" as const,
    title: "CutScout update ready",
    message: `CutScout ${version} has been downloaded.`,
    detail: "Restart now to finish installing it, or choose Later to install when you next close the app.",
    buttons: ["Restart now", "Later"],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  }
  const result = mainWindow && !mainWindow.isDestroyed()
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options)
  if (result.response === 0 && await confirmQuit()) autoUpdater.quitAndInstall(false, true)
}
