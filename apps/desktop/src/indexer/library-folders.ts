import { stat } from "node:fs/promises"
import { watch, type FSWatcher } from "chokidar"
import { captionLibraryId, isProcessingWindowOpen, type SourceFolder } from "@vod-search/contracts"
import type { Repository } from "@vod-search/database"
import { canonicalizePath, isLibraryFile, isPathWithin, isLocked, isSystemDirectory, scanSourceFolder, type Fingerprints } from "./scanner.js"

interface OpenFolder {
  id: string
  path: string
  watcher: FSWatcher | null
  /** Tells the watched folder from one that was made anew at the same path. */
  watchedIdentity: string | null
  fingerprints: Fingerprints
  /** Groups bursts of file changes into one scan. */
  changeTimer: NodeJS.Timeout | undefined
  scan: { controller: AbortController; finished: Promise<void> } | null
  /** Set while a scan waits for the running one, or for the processing schedule. */
  scanRequested: boolean
  /** Files that the last scan skipped, because another program keeps them to itself. */
  lockedPaths: string[]
  lockTimer: NodeJS.Timeout | undefined
}

const changeDelayMs = 2_000
const progressIntervalMs = 500
const lockCheckIntervalMs = 5_000

/** Keeps the library in step with the source folders on disk. */
export class LibraryFolders {
  private readonly folders = new Map<string, OpenFolder>()

  constructor(
    private readonly repository: Repository,
    private readonly notify: { libraryChanged: () => void; jobsChanged: () => void },
    private readonly checkIntervalMs = 30_000
  ) {}

  async start(): Promise<void> {
    const folders = this.repository.listSourceFolders().filter((folder) => folder.id !== captionLibraryId).map((folder) => this.open(folder))
    this.checkLater()
    await Promise.all(folders.map(async (folder) => {
      await this.connect(folder)
      this.scan(folder)
    }))
  }

  async add(path: string, publishSharedMetadata: boolean): Promise<SourceFolder> {
    const canonicalPath = await canonicalizePath(path)
    await this.assertCanAdd(path, canonicalPath)
    const source = this.repository.addSourceFolder(path, canonicalPath, publishSharedMetadata)
    const folder = this.open(source)
    await this.connect(folder)
    this.scan(folder)
    return this.repository.getSourceFolder(source.id)
  }

  async rescan(id: string): Promise<void> {
    const folder = this.get(id)
    await this.connect(folder)
    this.scan(folder, true)
  }

  rescanAll(): void {
    for (const folder of this.folders.values()) this.scan(folder, true)
  }

  /** Stops watching and scanning, so nothing touches the folder's rows after this. */
  async close(id: string): Promise<void> {
    const folder = this.get(id)
    this.folders.delete(id)
    clearTimeout(folder.changeTimer)
    clearTimeout(folder.lockTimer)
    folder.scan?.controller.abort()
    await Promise.all([folder.watcher?.close(), folder.scan?.finished])
  }

  /** Starts scans that were waiting for the processing schedule. */
  startScheduledScans(): void {
    if (!isProcessingWindowOpen(this.repository.getProcessingSchedule().ingestion)) return
    for (const folder of this.folders.values()) {
      if (folder.scanRequested && !folder.scan) this.scan(folder)
    }
  }

  private open(source: SourceFolder): OpenFolder {
    const folder: OpenFolder = {
      id: source.id, path: source.path, watcher: null, watchedIdentity: null, fingerprints: new Map(), changeTimer: undefined,
      scan: null, scanRequested: false, lockedPaths: [], lockTimer: undefined
    }
    this.folders.set(source.id, folder)
    return folder
  }

  private get(id: string): OpenFolder {
    const folder = this.folders.get(id)
    if (!folder) throw new Error("This folder is no longer in your library.")
    return folder
  }

  private async assertCanAdd(path: string, canonicalPath: string): Promise<void> {
    if (await stat(canonicalPath).then((entry) => !entry.isDirectory(), () => false)) {
      throw new Error(`${path} is a file. Choose the folder that contains it.`)
    }
    const clipFolder = this.repository.getClipOutputFolder()
    if (clipFolder && isPathWithin(canonicalPath, clipFolder)) {
      throw new Error(`${path} is where CutScout saves your clips, so it cannot also be a source.`)
    }
    for (const source of this.repository.listSourceFolders()) {
      if (source.id === captionLibraryId) continue
      const sourcePath = await canonicalizePath(source.path)
      const isInside = isPathWithin(canonicalPath, sourcePath)
      const contains = isPathWithin(sourcePath, canonicalPath)
      if (isInside && contains) throw new Error(`${path} is already in your library.`)
      if (isInside) throw new Error(`${path} is already covered, because ${source.path} is in your library.`)
      if (contains) throw new Error(`${path} contains ${source.path}, which is already in your library. Add its other subfolders one at a time instead.`)
    }
  }

  /**
   * Watches the folder that is at the path now, and returns whether that changed.
   * chokidar retries a missing drive forever at full speed.
   */
  private async connect(folder: OpenFolder): Promise<boolean> {
    const identity = await folderIdentity(folder.path)
    if (this.folders.get(folder.id) !== folder) return false
    if (identity === folder.watchedIdentity && (folder.watcher || identity === null)) return false
    this.stopWatching(folder)
    folder.watchedIdentity = identity
    if (identity !== null) folder.watcher = this.watch(folder)
    return true
  }

  private stopWatching(folder: OpenFolder): void {
    folder.fingerprints = new Map()
    void folder.watcher?.close()
    folder.watcher = null
  }

  private watch(folder: OpenFolder): FSWatcher {
    const changed = (path: string): void => {
      if (!isLibraryFile(path)) return
      folder.fingerprints.delete(path)
      const clipFolder = this.repository.getClipOutputFolder()
      if (clipFolder && isPathWithin(path, clipFolder)) return
      this.scanSoon(folder)
    }
    return watch(folder.path, {
      ignoreInitial: true,
      persistent: true,
      // Each watched file takes a Windows handle, and a drive can hold hundreds of thousands of other files.
      ignored: (path, stats) => isSystemDirectory(path) || (stats?.isFile() === true && !isLibraryFile(path)),
      ignorePermissionErrors: true,
      awaitWriteFinish: { stabilityThreshold: 1_500, pollInterval: 100 },
      followSymlinks: false
    })
      .on("add", changed).on("change", changed).on("unlink", changed)
      .on("unlinkDir", (path) => {
        if (!isPathWithin(folder.path, path)) return
        // chokidar keeps reading the handle of a deleted folder at full speed.
        this.stopWatching(folder)
        this.scanSoon(folder)
      })
      .on("error", (error) => console.error(`Source folder watcher failed for ${folder.path}:`, error))
  }

  /** Notices drives and network shares that come and go, and the hours set in the schedule. */
  private checkLater(): void {
    setTimeout(() => {
      void this.check()
        .catch((error: unknown) => console.error("Source folders could not be checked:", error))
        .finally(() => this.checkLater())
    }, this.checkIntervalMs).unref()
  }

  private async check(): Promise<void> {
    this.startScheduledScans()
    await Promise.all([...this.folders.values()].map(async (folder) => {
      if (await this.connect(folder)) this.scan(folder)
    }))
  }

  private scanSoon(folder: OpenFolder): void {
    clearTimeout(folder.changeTimer)
    folder.changeTimer = setTimeout(() => this.scan(folder), changeDelayMs)
  }

  /** Windows does not let chokidar watch a locked file, so no event tells when its copy is done. */
  private waitForLockedFiles(folder: OpenFolder): void {
    if (folder.lockedPaths.length === 0 || folder.scan || this.folders.get(folder.id) !== folder) return
    folder.lockTimer = setTimeout(() => {
      void Promise.all(folder.lockedPaths.map(isLocked)).then((locked) => {
        if (locked.every(Boolean)) this.waitForLockedFiles(folder)
        else this.scan(folder)
      })
    }, Math.min(lockCheckIntervalMs, this.checkIntervalMs))
  }

  private scan(folder: OpenFolder, force = false): void {
    if (this.folders.get(folder.id) !== folder) return
    if (folder.scan) {
      folder.scanRequested = true
      return
    }
    if (!force && !isProcessingWindowOpen(this.repository.getProcessingSchedule().ingestion)) {
      folder.scanRequested = true
      this.repository.setSourceFolderScanState(folder.id, "queued")
      this.notify.libraryChanged()
      return
    }
    folder.scanRequested = false
    folder.lockedPaths = []
    clearTimeout(folder.lockTimer)
    const controller = new AbortController()
    const clipFolder = this.repository.getClipOutputFolder()
    const finished = scanSourceFolder(this.repository, folder.id, folder.path, {
      fingerprints: folder.fingerprints,
      onProgress: throttle(this.notify.libraryChanged, progressIntervalMs),
      onLocked: (path) => folder.lockedPaths.push(path),
      excludedPaths: clipFolder ? [clipFolder] : [],
      signal: controller.signal
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) console.error(`Failed to scan source folder ${folder.path}:`, error)
    }).then(() => {
      folder.scan = null
      this.notify.libraryChanged()
      this.notify.jobsChanged()
      if (folder.scanRequested) this.scan(folder)
      else this.waitForLockedFiles(folder)
    })
    folder.scan = { controller, finished }
    this.notify.libraryChanged()
  }
}

/** Null when the folder cannot be reached. */
async function folderIdentity(path: string): Promise<string | null> {
  return stat(path, { bigint: true }).then((entry) => `${entry.dev}:${entry.ino}`, () => null)
}

function throttle(callback: () => void, intervalMs: number): () => void {
  let calledAt = 0
  return () => {
    if (Date.now() - calledAt < intervalMs) return
    calledAt = Date.now()
    callback()
  }
}
