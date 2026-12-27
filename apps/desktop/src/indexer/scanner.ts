import { subtle } from "node:crypto"
import { open, readFile, readdir, realpath, stat } from "node:fs/promises"
import { basename, extname, isAbsolute, relative, resolve, sep } from "node:path"
import type { Repository } from "@vod-search/database"
import { explainError, pathExists } from "@vod-search/inference"
import { chunkTranscript, decodeSubtitle, parseSubtitle, type ParsedSubtitleSegment } from "@vod-search/search"
import { recordedAt } from "./recording-date.js"
import { hasSameLines, importSharedMetadata } from "./shared-metadata.js"

const mediaExtensions = new Set([".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".ts"])
const subtitleExtensions = [".srt", ".vtt", ".ass"]
const fingerprintBytes = 1024 * 1024

export type Fingerprints = Map<string, { identity: string; fingerprint: string }>

export interface ScanOptions {
  onProgress?: () => void
  /** Called for a file that another program keeps to itself. It does not make the scan fail. */
  onLocked?: (path: string) => void
  excludedPaths?: string[]
  signal?: AbortSignal
  /** Only shared across scans of the same connected folder. */
  fingerprints?: Fingerprints
}

export async function scanSourceFolder(
  repository: Repository,
  sourceFolderId: string,
  sourcePath: string,
  options: ScanOptions = {}
): Promise<void> {
  repository.setSourceFolderScanState(sourceFolderId, "scanning")
  try {
    await scanFolder(repository, sourceFolderId, sourcePath, options)
    repository.finishSourceFolderScan(sourceFolderId)
  } catch (error) {
    repository.setSourceFolderScanState(sourceFolderId, "failed", error instanceof Error ? error.message : String(error))
    throw error
  }
}

async function scanFolder(repository: Repository, sourceFolderId: string, sourcePath: string, options: ScanOptions): Promise<void> {
  const files = await listFiles(sourcePath, options)
  const canonicalPaths: string[] = []
  for (let start = 0; start < files.media.length; start += 16) {
    options.signal?.throwIfAborted()
    const paths = await Promise.allSettled(files.media.slice(start, start + 16).map((path) => realpath(path)))
    for (const path of paths) if (path.status === "fulfilled") canonicalPaths.push(path.value)
  }
  if (options.fingerprints) {
    const seen = new Set(canonicalPaths)
    for (const path of options.fingerprints.keys()) if (!seen.has(path)) options.fingerprints.delete(path)
  }
  const subtitles = matchSubtitles(files.subtitles)
  // Marking first lets a moved file claim the entry of its old path.
  repository.markMissingExcept(sourceFolderId, [
    ...canonicalPaths,
    ...knownMediaWithin(repository, sourceFolderId, files.root, files.unreadableDirectories)
  ])

  const failures: string[] = []
  for await (const { canonicalPath, result } of inspectFiles(canonicalPaths, options)) {
    options.signal?.throwIfAborted()
    try {
      if (result.status === "rejected") throw result.reason
      const { fileStat, fingerprint } = result.value
      await releaseMovedMedia(repository, canonicalPath, fingerprint)
      const media = repository.upsertMedia({
        sourceFolderId,
        relativePath: relative(files.root, canonicalPath),
        canonicalPath,
        displayName: basename(canonicalPath),
        sizeBytes: fileStat.size,
        createdAtMs: recordedAt(basename(canonicalPath), fileStat),
        modifiedAtMs: Math.round(fileStat.mtimeMs),
        quickFingerprint: fingerprint
      })
      const probe = repository.enqueueJob(media.id, "probe", Math.round(fileStat.mtimeMs / 1000))
      const hasTranscript = await importTranscript(repository, media.id, files.root, subtitles.get(withoutExtension(canonicalPath)))
      if (hasTranscript || media.hasAudio === false) {
        repository.cancelJob(media.id, "transcribe")
      } else if (probe.status === "succeeded" && media.hasAudio && repository.getTranscriptVersion(media.id) === null) {
        repository.enqueueJob(media.id, "transcribe")
      }
      options.onProgress?.()
    } catch (error) {
      if (isLockError(error)) {
        console.warn(`Skipped a file that another program is using: ${error.path ?? canonicalPath}`)
        options.onLocked?.(error.path ?? canonicalPath)
        continue
      }
      console.error(`Failed to inspect ${canonicalPath}:`, error)
      failures.push(`${basename(canonicalPath)}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  if (failures.length > 0) {
    throw new Error(`${failures.length} ${failures.length === 1 ? "video" : "videos"} in ${sourcePath} could not be opened.\n${failures[0]}`)
  }
}

/** Bound open files and memory, and keep move detection and database writes in discovery order. */
async function* inspectFiles(paths: string[], options: ScanOptions) {
  const inspect = async (path: string) => {
    const fileStat = await stat(path)
    const { dev, ino, birthtimeMs, ctimeMs, mtimeMs, size } = fileStat
    const identity = [dev, ino, birthtimeMs, ctimeMs, mtimeMs, size].join(":")
    const cached = options.fingerprints?.get(path)
    if (ino && cached?.identity === identity) return { fileStat, fingerprint: cached.fingerprint }
    const fingerprint = await quickFingerprint(path, size)
    options.fingerprints?.set(path, { identity, fingerprint })
    return { fileStat, fingerprint }
  }
  for (let start = 0; start < paths.length; start += 4) {
    options.signal?.throwIfAborted()
    const batch = paths.slice(start, start + 4)
    const results = await Promise.allSettled(batch.map(inspect))
    for (const [index, result] of results.entries()) yield { canonicalPath: batch[index]!, result }
  }
}

/**
 * A video that moved to another source can be found here before its old folder is
 * scanned again. An entry marked as missing follows its file.
 */
async function releaseMovedMedia(repository: Repository, canonicalPath: string, fingerprint: string): Promise<void> {
  for (const media of repository.findSameMediaElsewhere(canonicalPath, fingerprint)) {
    if (!await pathExists(media.path)) repository.markMediaMissing(media.id)
  }
}

/** Metadata shared by another CutScout is richer than plain captions, so it goes first. */
async function importTranscript(repository: Repository, mediaId: string, root: string, captions: Captions | undefined): Promise<boolean> {
  let isOutdated = false
  try {
    const own = captions && { hasVideoName: captions.hasVideoName, changedAtMs: (await stat(captions.path)).mtimeMs, read: () => readCaptions(captions.path) }
    const shared = await importSharedMetadata(repository, mediaId, root, own)
    if (shared === "used") return true
    isOutdated = shared === "outdated"
  } catch (error) {
    console.warn(`Shared CutScout metadata could not be imported for ${mediaId}:`, error)
  }
  return captions !== undefined && await indexSidecar(repository, mediaId, captions, isOutdated)
}

/** Returns false when the file holds no usable captions, so the video still gets transcribed. */
async function indexSidecar(repository: Repository, mediaId: string, captions: Captions, replacesShared: boolean): Promise<boolean> {
  const subtitleStat = await stat(captions.path)
  const file = `${Math.round(subtitleStat.mtimeMs)}:${subtitleStat.size}`
  const version = `sidecar-v2:${file}`
  const currentVersion = repository.getTranscriptVersion(mediaId)
  if (currentVersion === version) return true
  // Only a file named after the video replaces a transcript that was made from its sound.
  const isFromCaptions = currentVersion?.startsWith("sidecar-") || (replacesShared && currentVersion?.startsWith("shared-"))
  if (!captions.hasVideoName && currentVersion !== null && !isFromCaptions) return false
  const segments = await readCaptions(captions.path)
  if (segments.length === 0) return false
  // 0.2.0 garbled some captions. Where it did not, the summaries made from them are still right.
  if (currentVersion === `sidecar-v1:${file}` && hasSameLines(repository.getTranscript(mediaId), segments)) {
    repository.setTranscriptVersion(mediaId, version)
    return true
  }
  repository.replaceTranscript(mediaId, "sidecar", version, segments)
  repository.setMediaStage(mediaId, "subtitled")
  repository.replaceChunks(mediaId, "chunk-v1", chunkTranscript(segments))
  repository.requeueJob(mediaId, "enrich")
  return true
}

async function readCaptions(path: string): Promise<ParsedSubtitleSegment[]> {
  return parseSubtitle(decodeSubtitle(await readFile(path)), extname(path))
}

const languageNames = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" })
/** ".en", ".en-US" or ".pt-BR.cc". Forced tracks hold only a few foreign lines, so ".en.forced" is no match. */
const languageSuffix = /\.([a-z]{2,3}|english)(?:[-_][a-z0-9]+)*(?:\.(?:sdh|cc))?$/

interface Captions {
  path: string
  /** False for "<name>.<language>" files. */
  hasVideoName: boolean
}

/**
 * Finds the best captions for each video name: a file with exactly that name,
 * then the English one of a "<name>.<language>" set such as yt-dlp writes, then
 * any other language.
 */
export function matchSubtitles(subtitlePaths: string[]): Map<string, Captions> {
  const best = new Map<string, Captions & { rank: number }>()
  const offer = (videoName: string, path: string, rank: number): void => {
    const current = best.get(videoName)
    if (!current || rank < current.rank) best.set(videoName, { path, rank, hasVideoName: rank < 10 })
  }
  // Short names first: "talk.en.vtt" is a better guess than "talk.en-orig.vtt".
  for (const path of [...subtitlePaths].sort((left, right) => left.length - right.length)) {
    const name = withoutExtension(path)
    const formatRank = subtitleExtensions.indexOf(extname(path).toLowerCase())
    offer(name, path, formatRank)
    const suffix = languageSuffix.exec(name)
    if (!suffix) continue
    const isEnglish = ["en", "eng", "english"].includes(suffix[1]!)
    if (isEnglish || languageNames.of(suffix[1]!)) offer(name.slice(0, suffix.index), path, (isEnglish ? 10 : 20) + formatRank)
  }
  return best
}

function withoutExtension(path: string): string {
  return path.slice(0, -extname(path).length).toLowerCase()
}

/** Videos under a folder that cannot be opened right now have not disappeared. */
function knownMediaWithin(repository: Repository, sourceFolderId: string, root: string, directories: string[]): string[] {
  if (directories.length === 0) return []
  // SQLite reads a negative limit as "all of them".
  return repository.listMedia({ sourceFolderId, offset: 0, limit: -1 })
    .map((media) => resolve(root, media.relativePath))
    .filter((path) => directories.some((directory) => isPathWithin(path, directory)))
}

/** What Windows answers while a file is being copied or recorded by a program that does not share it. */
function isLockError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === "EBUSY"
}

/** Reads what a scan reads, so that a file which is not locked here does not stop the next scan either. */
export async function isLocked(path: string): Promise<boolean> {
  return stat(path).then((entry) => quickFingerprint(path, entry.size)).then(() => false, isLockError)
}

async function quickFingerprint(path: string, size: number): Promise<string> {
  const handle = await open(path, "r")
  try {
    const firstLength = Math.min(size, fingerprintBytes)
    const lastLength = Math.min(Math.max(0, size - firstLength), fingerprintBytes)
    // Keep the original size + NUL + first/last MiB format, but hash off the indexer thread.
    const prefix = String(size) + "\0"
    const bytes = Buffer.alloc(prefix.length + firstLength + lastLength)
    bytes.write(prefix)
    if (firstLength) await handle.read(bytes, prefix.length, firstLength, 0)
    if (lastLength) await handle.read(bytes, prefix.length + firstLength, lastLength, size - lastLength)
    return Buffer.from(await subtle.digest("SHA-256", bytes)).toString("hex")
  } finally {
    await handle.close()
  }
}

interface FolderFiles {
  root: string
  media: string[]
  subtitles: string[]
  unreadableDirectories: string[]
}

/** The recycle bin holds deleted videos, and Windows lets nobody read the other one. */
const systemDirectories = new Set(["$recycle.bin", "system volume information"])

export function isSystemDirectory(path: string): boolean {
  return systemDirectories.has(basename(path).toLowerCase())
}

async function listFiles(sourcePath: string, options: ScanOptions): Promise<FolderFiles> {
  const root = await realpath(sourcePath).catch((error: unknown) => { throw unreachableFolder(sourcePath, error) })
  const excludedRoots = await Promise.all((options.excludedPaths ?? []).map(canonicalizePath))
  const files: FolderFiles = { root, media: [], subtitles: [], unreadableDirectories: [] }
  const directories = [root]
  while (directories.length > 0) {
    options.signal?.throwIfAborted()
    const directory = directories.pop()!
    if (excludedRoots.some((excludedRoot) => isPathWithin(directory, excludedRoot))) continue
    try {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = resolve(directory, entry.name)
        const extension = extname(entry.name).toLowerCase()
        if (entry.isDirectory()) { if (!isSystemDirectory(path)) directories.push(path) }
        else if (!entry.isFile() || isHidden(path)) continue
        else if (mediaExtensions.has(extension)) files.media.push(path)
        else if (subtitleExtensions.includes(extension)) files.subtitles.push(path)
      }
    } catch (error) {
      // An unreadable source is a failed scan, not evidence that its videos disappeared.
      if (directory === root) throw unreachableFolder(sourcePath, error)
      console.warn(`Skipped a folder that cannot be opened: ${directory}`, error)
      files.unreadableDirectories.push(directory)
    }
  }
  return files
}

function unreachableFolder(path: string, cause: unknown): Error {
  return explainError(`${path} cannot be opened. Connect its drive or network share, or check that the folder still exists.`, cause)
}

/** Such as "._Stream.mp4" from a Mac, or a clip that CutScout is still exporting. */
function isHidden(path: string): boolean {
  return basename(path).startsWith(".")
}

export function isLibraryFile(path: string): boolean {
  if (isHidden(path)) return false
  const extension = extname(path).toLowerCase()
  return mediaExtensions.has(extension) || subtitleExtensions.includes(extension)
}

/** The real path of an existing file or folder, otherwise the path as written. */
export async function canonicalizePath(path: string): Promise<string> {
  return realpath(path).catch(() => resolve(path))
}

export function isPathWithin(path: string, parent: string): boolean {
  const pathFromParent = relative(resolve(parent), resolve(path))
  return pathFromParent === "" ||
    (!isAbsolute(pathFromParent) && pathFromParent !== ".." && !pathFromParent.startsWith(`..${sep}`))
}
