import { existsSync } from "node:fs"
import { mkdir, readFile } from "node:fs/promises"
import { basename, extname, join, resolve } from "node:path"
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  powerMonitor,
  protocol,
  shell,
  Tray,
  type IpcMainInvokeEvent,
  type WebContents
} from "electron"
import {
  appThemeSchema,
  youtubeId,
  ipcChannels,
  enrichmentSettingsSchema,
  listMediaRequestSchema,
  mediaExportClipRequestSchema,
  mediaExternalOpenRequestSchema,
  mediaPlaybackRequestSchema,
  processingScheduleSchema,
  resourceModeSchema,
  retryJobRequestSchema,
  searchRequestSchema,
  setFolderSharingRequestSchema,
  shortFormProjectSchema,
  speakerAssignProfileRequestSchema,
  speakerCreateProfileRequestSchema,
  speakerRenameProfileRequestSchema,
  sourceFolderRequestSchema,
  type AppInfo,
  type AppTheme,
  type ProcessingState
} from "@vod-search/contracts"
import { IndexerClient, type OpenedIndex } from "./indexer-client.js"
import { CodexManager } from "./codex-manager.js"
import { FilePresence } from "./file-presence.js"
import { serveMediaFile } from "./media-protocol.js"
import { exportMediaClip, openMediaAtTimestamp, removeOldTemporaryClips } from "./external-media.js"
import { cancelExports, exportsRunning, mp4OutputPath } from "./export-file.js"
import { ffmpegPath } from "./ffmpeg.js"
import { exportShortFormVideo } from "./short-form-export.js"
import { registerAutoUpdates } from "./auto-update.js"
import { ffmpegFrameExtractor, ThumbnailCache } from "./thumbnails.js"
import { restoreWindow, shouldHideWindowOnClose } from "./tray-lifecycle.js"

// Matches --frame and --foreground in the renderer's styles.css.
const titleBarHeight = 48
const windowColors: Record<AppTheme, { frame: string; symbols: string }> = {
  dark: { frame: "#141519", symbols: "#eceef2" },
  light: { frame: "#e7e8ec", symbols: "#17191e" }
}
/** Removing or publishing a large folder is one long request. */
const folderChangeTimeoutMs = 30 * 60_000

protocol.registerSchemesAsPrivileged([
  {
    scheme: "vod-media",
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
  }
])

const localAppData = process.env.LOCALAPPDATA
if (localAppData) {
  const productDataPath = join(localAppData, "CutScout")
  const legacyDataPath = join(localAppData, ["VOD", "Search"].join(" "))
  app.setPath(
    "userData",
    existsSync(productDataPath) || !existsSync(legacyDataPath)
      ? productDataPath
      : legacyDataPath
  )
}

const indexer = new IndexerClient()
let codex: CodexManager | null = null
let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let started = false
let quitting = false
let shuttingDown = false
let readyToExit = false
let trayNoticeShown = false
let runtimeResourcesPath = ""
let thumbnails: ThumbnailCache | null = null
/** Paths handed to the player, so playback never waits for a busy indexer. */
const playbackPaths = new Map<string, string>()
// Open videos ask for their file again when the library changes.
const filePresence = new FilePresence(() => broadcast(ipcChannels.eventLibraryChanged))

const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) app.quit()

if (hasSingleInstanceLock) void app.whenReady().then(startApplication).catch(reportStartupFailure)

async function startApplication(): Promise<void> {
  // The menu itself is never visible. It supplies the zoom and full-screen keys.
  Menu.setApplicationMenu(Menu.buildFromTemplate([app.isPackaged
    ? {
        label: "View",
        submenu: [
          { role: "resetZoom" },
          { role: "zoomIn" },
          // The role alone needs Shift on keyboards where plus is Shift and equals.
          { role: "zoomIn", accelerator: "CommandOrControl+=", visible: false },
          { role: "zoomOut" },
          { role: "togglefullscreen" }
        ]
      }
    : { role: "viewMenu" }]))
  codex = new CodexManager(
    join(app.getPath("userData"), "tools", "codex", "bin"),
    () => {
      broadcast(ipcChannels.eventCodexChanged)
      void indexer.request("codex:refresh").catch(() => undefined)
    }
  )
  const resourcesPath = app.isPackaged
    ? process.resourcesPath
    : resolve(__dirname, "../../../..", "resources")
  runtimeResourcesPath = resourcesPath
  const codexBinding = await codex.getIndexerBinding()
  const openedIndex = indexer.start(
    join(app.getPath("userData"), "index", "vod-search.db"),
    join(app.getPath("userData"), "models"),
    resourcesPath,
    codex.managedExecutablePath,
    codexBinding
  )
  thumbnails = new ThumbnailCache(
    join(app.getPath("userData"), "thumbnails"),
    ffmpegFrameExtractor(ffmpegPath(resourcesPath))
  )
  void thumbnails.prune()
  void removeOldTemporaryClips(app.getPath("temp"))
  // Not awaited: a disconnected network folder can take many seconds to fail.
  void ensureClipOutputFolder().catch((error) => console.warn("The clip output folder could not be created:", error))
  registerProtocol()
  registerIpc(openedIndex)
  registerPowerControls()

  indexer.on("library-changed", () => broadcast(ipcChannels.eventLibraryChanged))
  indexer.on("jobs-changed", () => broadcast(ipcChannels.eventJobsChanged))
  indexer.on("models-changed", () => broadcast(ipcChannels.eventModelsChanged))
  indexer.on("restarted", () => {
    broadcast(ipcChannels.eventLibraryChanged)
    broadcast(ipcChannels.eventJobsChanged)
    broadcast(ipcChannels.eventModelsChanged)
  })
  indexer.on("stopped", (reason) => {
    dialog.showErrorBox("CutScout stopped indexing", `${String(reason)}\n\nQuit and reopen CutScout to continue. Your library and videos are safe.`)
  })
  app.on("activate", showMainWindow)
  // The window opens right away; its first requests wait for the index.
  createWindow()
  started = true
  await openedIndex
  await createTray()
  const stopAutoUpdates = registerAutoUpdates(app.isPackaged, () => mainWindow, confirmQuit)
  app.once("will-quit", stopAutoUpdates)
}

/** Without this, a failed start leaves a windowless process that also blocks the next launch. */
function reportStartupFailure(error: unknown): void {
  console.error("CutScout could not start:", error)
  if (shuttingDown) return
  dialog.showErrorBox(
    "CutScout could not start",
    `${error instanceof Error ? error.message : String(error)}\n\nYour videos are not affected. Library data is stored in ${app.getPath("userData")}.`
  )
  app.quit()
}

app.on("second-instance", () => showMainWindow())

app.on("window-all-closed", () => {
  if (!tray && process.platform !== "darwin") app.quit()
})

app.on("before-quit", (event) => {
  if (readyToExit) return
  event.preventDefault()
  if (shuttingDown) return
  shuttingDown = true
  void shutDown()
})

async function shutDown(): Promise<void> {
  if (!await confirmQuit()) { shuttingDown = false; return }
  quitting = true
  tray?.destroy()
  tray = null
  codex?.cancelLogin()
  await indexer.stop()
  readyToExit = true
  app.quit()
}

async function confirmQuit(): Promise<boolean> {
  if (!exportsRunning()) return true
  const options: Electron.MessageBoxOptions = {
    type: "warning",
    title: "CutScout",
    message: "A video is still being exported.",
    detail: "Quitting now cancels the export and removes the unfinished file. The original video is not affected.",
    buttons: ["Keep exporting", "Cancel export and quit"],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  }
  const { response } = mainWindow?.isVisible()
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options)
  // The export may have finished while the question was open.
  if (response === 0) return !exportsRunning()
  await cancelExports()
  return true
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: "CutScout",
    icon: windowIconPath(),
    backgroundColor: windowColors[nativeTheme.shouldUseDarkColors ? "dark" : "light"].frame,
    titleBarStyle: "hidden",
    titleBarOverlay: titleBarOverlay(nativeTheme.shouldUseDarkColors ? "dark" : "light"),
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  mainWindow.once("ready-to-show", () => mainWindow?.show())
  mainWindow.on("close", (event) => {
    if (!shouldHideWindowOnClose(quitting, Boolean(tray))) return
    event.preventDefault()
    mainWindow?.hide()
    mainWindow?.webContents.send(ipcChannels.eventWindowHidden)
    showTrayNotice()
  })
  mainWindow.on("closed", () => { mainWindow = null })
  keepOnOnePage(mainWindow.webContents)
  if (process.env.ELECTRON_RENDERER_URL) void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void mainWindow.loadFile(join(__dirname, "../renderer/index.html"))
}

/** The interface is one local page: links and dropped files must not replace it or open windows. */
function keepOnOnePage(contents: WebContents): void {
  contents.setWindowOpenHandler(() => ({ action: "deny" }))
  contents.on("will-navigate", (event) => { if (event.url !== contents.getURL()) event.preventDefault() })
  let crashedAt = 0
  contents.on("render-process-gone", (_event, details) => {
    console.error(`The window stopped (${details.reason}, code ${details.exitCode})`)
    if (quitting || details.reason === "clean-exit" || Date.now() - crashedAt < 30_000) return
    crashedAt = Date.now()
    contents.reload()
  })
}

function titleBarOverlay(theme: AppTheme): Electron.TitleBarOverlayOptions {
  return { color: windowColors[theme].frame, symbolColor: windowColors[theme].symbols, height: titleBarHeight }
}

function windowIconPath(): string {
  return join(runtimeResourcesPath, "icon.png")
}

async function createTray(): Promise<void> {
  if (tray) return
  const icon = nativeImage.createFromPath(windowIconPath()).resize({ width: 16, height: 16, quality: "best" })
  tray = new Tray(icon.isEmpty() ? await app.getFileIcon(process.execPath, { size: "small" }) : icon)
  tray.setToolTip("CutScout")
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open CutScout", click: showMainWindow },
    { type: "separator" },
    { label: "Quit CutScout", click: () => app.quit() }
  ]))
  tray.on("click", showMainWindow)
}

function showMainWindow(): void {
  // A second launch while the first is still starting: its window is on the way.
  if (!restoreWindow(mainWindow) && started) createWindow()
}

function showTrayNotice(): void {
  if (trayNoticeShown || process.platform !== "win32") return
  trayNoticeShown = true
  tray?.displayBalloon({
    title: "CutScout is still running",
    content: "Indexing continues in the background. Use the tray icon to reopen or quit CutScout.",
    iconType: "info",
    noSound: true,
    respectQuietTime: true
  })
}

function registerIpc(openedIndex: Promise<OpenedIndex>): void {
  ipcMain.handle(ipcChannels.appInfo, async (): Promise<AppInfo> => {
    const index = await openedIndex
    return { version: app.getVersion(), indexPath: index.path, skippedIndexPath: index.skippedPath, legacyCaptions: index.legacyCaptions ?? 0 }
  })
  ipcMain.handle(ipcChannels.appSetTheme, (event, payload) => {
    const theme = appThemeSchema.parse(payload)
    const window = BrowserWindow.fromWebContents(event.sender)
    window?.setTitleBarOverlay(titleBarOverlay(theme))
    window?.setBackgroundColor(windowColors[theme].frame)
  })
  ipcMain.handle(ipcChannels.enrichmentGetSettings, () => indexer.request("enrichment:get-settings"))
  ipcMain.handle(ipcChannels.enrichmentSetSettings, (_event, payload) => indexer.request("enrichment:set-settings", enrichmentSettingsSchema.parse(payload)))
  ipcMain.handle(ipcChannels.enrichmentModels, () => indexer.request("enrichment:models"))
  ipcMain.handle(ipcChannels.enrichmentOpenSetup, () => shell.openExternal("https://opencode.ai/docs/providers/"))
  ipcMain.handle(ipcChannels.enrichmentStatus, () => indexer.request("enrichment:status"))
  ipcMain.handle(ipcChannels.enrichmentTest, (_event, payload) => indexer.request("enrichment:test", enrichmentSettingsSchema.parse(payload), 5 * 60_000))
  ipcMain.handle(ipcChannels.librarySelectFolder, async (event) => {
    const result = await dialog.showOpenDialog(ownerWindow(event), { properties: ["openDirectory"] })
    return result.canceled ? null : result.filePaths[0] ?? null
  })
  ipcMain.handle(ipcChannels.libraryAddFolder, (_event, payload) =>
    indexer.request("library:add-folder", payload))
  ipcMain.handle(ipcChannels.libraryImportCaptions, () =>
    indexer.request("library:import-captions", undefined, folderChangeTimeoutMs))
  ipcMain.handle(ipcChannels.libraryListFolders, () =>
    indexer.request("library:list-folders"))
  ipcMain.handle(ipcChannels.libraryListMedia, (_event, payload) =>
    indexer.request("library:list-media", listMediaRequestSchema.parse(payload ?? {})))
  ipcMain.handle(ipcChannels.libraryStats, () => indexer.request("library:stats"))
  ipcMain.handle(ipcChannels.librarySetFolderSharing, (_event, payload) =>
    indexer.request("library:set-folder-sharing", setFolderSharingRequestSchema.parse(payload), folderChangeTimeoutMs))
  ipcMain.handle(ipcChannels.libraryRescanFolder, (_event, payload) => {
    const { folderId } = sourceFolderRequestSchema.parse(payload)
    return indexer.request("library:rescan", folderId)
  })
  ipcMain.handle(ipcChannels.libraryRevealFolder, async (_event, payload) => {
    const { folderId } = sourceFolderRequestSchema.parse(payload)
    const folder = await indexer.request<{ path: string }>("library:get-folder", folderId)
    await openPath(folder.path)
  })
  ipcMain.handle(ipcChannels.libraryRemoveFolder, (_event, payload) => {
    const { folderId } = sourceFolderRequestSchema.parse(payload)
    return indexer.request("library:remove-folder", folderId, folderChangeTimeoutMs)
  })
  ipcMain.handle(ipcChannels.clipsGetOutputFolder, () =>
    indexer.request<string | null>("clips:get-output-folder"))
  ipcMain.handle(ipcChannels.clipsSelectOutputFolder, async (event) => {
    const currentPath = await indexer.request<string | null>("clips:get-output-folder")
    const result = await dialog.showOpenDialog(ownerWindow(event), {
      title: "Choose clip output folder",
      defaultPath: currentPath ?? app.getPath("videos"),
      properties: ["openDirectory", "createDirectory"]
    })
    if (result.canceled || !result.filePaths[0]) return currentPath
    return indexer.request<string>("clips:set-output-folder", { path: result.filePaths[0] })
  })
  ipcMain.handle(ipcChannels.clipsRevealOutputFolder, async () => openPath(await ensureClipOutputFolder()))
  ipcMain.handle(ipcChannels.clipsRevealFile, (_event, payload) => revealFile(String(payload)))
  ipcMain.handle(ipcChannels.searchQuery, (_event, payload) =>
    indexer.request("search:query", searchRequestSchema.parse(payload)))
  ipcMain.handle(ipcChannels.shortFormExport, async (event, payload) => {
    const project = shortFormProjectSchema.parse(payload)
    const sourcePath = await requireMediaPath(project.mediaId)
    const outputPath = await chooseExportPath(event, "Export short-form video", project.title, `-${fileTimestamp(project.startMs)}-short`)
    if (!outputPath) return { path: null }
    await exportShortFormVideo({
      project,
      sourcePath,
      outputPath,
      resourcesPath: runtimeResourcesPath
    })
    return { path: outputPath }
  })
  ipcMain.handle(ipcChannels.jobsList, () => indexer.request("jobs:list"))
  ipcMain.handle(ipcChannels.jobsRetry, (_event, payload) => {
    const { jobId } = retryJobRequestSchema.parse(payload)
    return indexer.request("jobs:retry", jobId)
  })
  ipcMain.handle(ipcChannels.jobsPauseAll, () => indexer.request("jobs:pause-all", "manual"))
  ipcMain.handle(ipcChannels.jobsResumeAll, () => indexer.request("jobs:resume-all"))
  ipcMain.handle(ipcChannels.jobsGetProcessingState, () => indexer.request("jobs:get-processing-state"))
  ipcMain.handle(ipcChannels.jobsGetResourceMode, () => indexer.request("jobs:get-resource-mode"))
  ipcMain.handle(ipcChannels.jobsSetResourceMode, (_event, payload) =>
    indexer.request("jobs:set-resource-mode", resourceModeSchema.parse(payload)))
  ipcMain.handle(ipcChannels.jobsGetProcessingSchedule, () =>
    indexer.request("jobs:get-processing-schedule"))
  ipcMain.handle(ipcChannels.jobsSetProcessingSchedule, (_event, payload) =>
    indexer.request("jobs:set-processing-schedule", processingScheduleSchema.parse(payload)))
  ipcMain.handle(ipcChannels.modelsList, () => indexer.request("models:list"))
  ipcMain.handle(ipcChannels.modelsDownload, (_event, modelId) =>
    indexer.request("models:download", String(modelId), 24 * 60 * 60 * 1000))
  ipcMain.handle(ipcChannels.modelsCancelDownload, (_event, modelId) =>
    indexer.request("models:cancel-download", String(modelId)))
  ipcMain.handle(ipcChannels.speakersStatus, () => indexer.request("speakers:status"))
  ipcMain.handle(ipcChannels.speakersReviewQueue, () => indexer.request("speakers:review-queue"))
  ipcMain.handle(ipcChannels.speakersCreateProfile, (_event, payload) =>
    indexer.request("speakers:create-profile", speakerCreateProfileRequestSchema.parse(payload)))
  ipcMain.handle(ipcChannels.speakersAssignProfile, (_event, payload) =>
    indexer.request("speakers:assign-profile", speakerAssignProfileRequestSchema.parse(payload)))
  ipcMain.handle(ipcChannels.speakersRenameProfile, (_event, payload) =>
    indexer.request("speakers:rename-profile", speakerRenameProfileRequestSchema.parse(payload)))
  ipcMain.handle(ipcChannels.codexStatus, () => requireCodexManager().status())
  ipcMain.handle(ipcChannels.codexInstall, () => requireCodexManager().install())
  ipcMain.handle(ipcChannels.codexLogin, () => requireCodexManager().login())
  ipcMain.handle(ipcChannels.codexCancelLogin, () => requireCodexManager().cancelLogin())
  ipcMain.handle(ipcChannels.mediaPlaybackSource, async (_event, payload) => {
    const { mediaId } = mediaPlaybackRequestSchema.parse(payload)
    const file = await indexer.request<{ path: string; version: string } | null>("media:file", mediaId)
    // The library only notices on its next scan that a drive was unplugged.
    if (file === null || !await filePresence.isThere(file.path)) return { url: "", available: false }
    playbackPaths.set(mediaId, file.path)
    // Chromium remembers what it read from an address, so a file that was replaced gets a new one.
    return { url: `vod-media://asset/${encodeURIComponent(mediaId)}?v=${file.version}`, available: true }
  })
  ipcMain.handle(ipcChannels.mediaDetail, (_event, mediaId) =>
    indexer.request("media:detail", String(mediaId)))
  ipcMain.handle(ipcChannels.mediaRevealInExplorer, async (_event, payload) => {
    const { mediaId } = mediaPlaybackRequestSchema.parse(payload)
    revealFile(await requireMediaPath(mediaId))
  })
  ipcMain.handle(ipcChannels.mediaOpenExternal, async (_event, payload) => {
    const { mediaId } = mediaExternalOpenRequestSchema.parse(payload)
    await openPath(await requireMediaPath(mediaId))
    return { mode: "default-player" as const, playerName: null }
  })
  ipcMain.handle(ipcChannels.mediaOpenExternalAt, async (_event, payload) => {
    const { mediaId, startMs } = mediaExternalOpenRequestSchema.parse(payload)
    if (startMs === undefined) throw new Error("A timestamp is required")
    const video = youtubeId(mediaId)
    if (video) {
      await shell.openExternal(`https://www.youtube.com/watch?v=${video}&t=${Math.floor(startMs / 1000)}s`)
      return { mode: "timestamp-player" as const, playerName: "YouTube" }
    }
    return openMediaAtTimestamp({
      sourcePath: await requireMediaPath(mediaId),
      mediaId,
      startMs,
      resourcesPath: runtimeResourcesPath,
      temporaryPath: app.getPath("temp"),
      openPath
    })
  })
  ipcMain.handle(ipcChannels.mediaExportClip, async (event, payload) => {
    const { mediaId, startMs, endMs } = mediaExportClipRequestSchema.parse(payload)
    const sourcePath = await requireMediaPath(mediaId)
    const recording = basename(sourcePath, extname(sourcePath))
    const outputPath = await chooseExportPath(event, "Export video clip", recording, `-${fileTimestamp(startMs)}`)
    if (!outputPath) return { path: null }
    await exportMediaClip({ sourcePath, outputPath, startMs, endMs, resourcesPath: runtimeResourcesPath })
    return { path: outputPath }
  })
}

async function chooseExportPath(event: IpcMainInvokeEvent, title: string, name: string, suffix: string): Promise<string | null> {
  const folder = await ensureClipOutputFolder().catch(() => app.getPath("videos"))
  const result = await dialog.showSaveDialog(ownerWindow(event), {
    title,
    defaultPath: join(folder, `${fileName(name, suffix)}.mp4`),
    filters: [{ name: "MP4 video", extensions: ["mp4"] }]
  })
  return result.canceled || !result.filePath ? null : mp4OutputPath(result.filePath)
}

/** A title can hold characters, or a length, that Windows does not accept. The suffix always stays, so names differ. */
function fileName(title: string, suffix: string): string {
  const name = title.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim()
  return (name.slice(0, 150 - suffix.length).replace(/[. ]+$/, "") || "Video") + suffix
}

function ownerWindow(event: IpcMainInvokeEvent): BrowserWindow {
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window) throw new Error("The window was closed")
  return window
}

async function openPath(path: string): Promise<void> {
  const reason = await shell.openPath(path)
  if (!reason) return
  console.error(`Windows could not open ${path}: ${reason}`)
  throw new Error(`“${path}” could not be opened. Check that it still exists and that its drive is connected.`)
}

function revealFile(path: string): void {
  if (!existsSync(path)) throw new Error("That file was moved or deleted, or its drive is not connected")
  shell.showItemInFolder(path)
}

function fileTimestamp(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor(totalSeconds % 3600 / 60)
  const seconds = totalSeconds % 60
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join("-")
}

async function ensureClipOutputFolder(): Promise<string> {
  const configuredPath = await indexer.request<string | null>("clips:get-output-folder")
  if (configuredPath) {
    await mkdir(configuredPath, { recursive: true }).catch(() => {
      throw new Error(`The clip folder “${configuredPath}” is not available. Connect its drive, or choose another folder in Settings > Exports.`)
    })
    return configuredPath
  }
  const defaultPath = join(app.getPath("videos"), "CutScout Clips")
  await mkdir(defaultPath, { recursive: true })
  return indexer.request<string>("clips:set-output-folder", { path: defaultPath })
}

async function requireMediaPath(mediaId: string): Promise<string> {
  const path = await indexer.request<string | null>("media:path", mediaId)
  if (!path) throw new Error("The source video is currently unavailable")
  return path
}

function requireCodexManager(): CodexManager {
  if (!codex) throw new Error("Codex manager is not ready")
  return codex
}

function registerProtocol(): void {
  protocol.handle("vod-media", async (request) => {
    const url = new URL(request.url)
    const mediaId = decodeURIComponent(url.pathname.slice(1))
    if (url.hostname !== "thumbnail") {
      const path = playbackPaths.get(mediaId)
      return path ? serveMediaFile(path, request) : new Response("Media unavailable", { status: 404 })
    }
    const path = await indexer.request<string | null>("media:path", mediaId).catch(() => null)
    const image = path && await thumbnails?.get(path, Math.max(0, Math.round(Number(url.searchParams.get("t")) || 0)))
    if (!image) return new Response("No frame available", { status: 404 })
    return new Response(await readFile(image), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "max-age=86400" }
    })
  })
}

function registerPowerControls(): void {
  const pauseForBattery = async (): Promise<void> => {
    const state = await indexer.request<ProcessingState>("jobs:get-processing-state")
    if (!state.paused) await indexer.request("jobs:pause-all", "battery")
  }
  const resumeOnPower = async (): Promise<void> => {
    const state = await indexer.request<ProcessingState>("jobs:get-processing-state")
    if (state.reason === "battery") await indexer.request("jobs:resume-all")
  }
  const report = (error: unknown): void => console.error("Power state could not be applied:", error)
  powerMonitor.on("on-battery", () => void pauseForBattery().catch(report))
  powerMonitor.on("on-ac", () => void resumeOnPower().catch(report))
  // The pause outlives a restart, so starting on mains power must also lift it.
  const apply = (): void => void (powerMonitor.isOnBatteryPower() ? pauseForBattery() : resumeOnPower()).catch(report)
  apply()
  indexer.on("restarted", apply)
}

function broadcast(channel: string): void {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(channel)
}
