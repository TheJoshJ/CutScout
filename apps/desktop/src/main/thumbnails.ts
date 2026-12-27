import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { access, mkdir, readdir, rename, rm, stat, unlink } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)
const maxParallel = 3
const maxCachedFiles = 6_000
const pruneInterval = 500
const retryUnreadableMs = 10 * 60_000

type ExtractFrame = (sourcePath: string, outputPath: string, seconds: number) => Promise<unknown>

/**
 * Extracts single frames with FFmpeg and keeps them on disk. The interface used
 * to mount a <video> element per row, which is slow for long lists and blank for
 * formats Chromium cannot decode.
 */
export class ThumbnailCache {
  private readonly inFlight = new Map<string, Promise<string | null>>()
  private readonly waiting: Array<() => void> = []
  /** Videos without a single decodable frame, so one broken file is not decoded for every row. */
  private readonly unreadable = new Map<string, number>()
  private running = 0
  private created = 0

  constructor(
    private readonly directory: string,
    private readonly extract: ExtractFrame
  ) {}

  async get(sourcePath: string, seconds: number): Promise<string | null> {
    let version: string
    try {
      const metadata = await stat(sourcePath)
      version = `${metadata.size}:${Math.round(metadata.mtimeMs)}`
    } catch {
      return null
    }
    const video = `${sourcePath}\0${version}`
    const key = createHash("sha256").update(`${video}\0${seconds}`).digest("hex").slice(0, 40)
    const outputPath = join(this.directory, `${key}.jpg`)
    if (await exists(outputPath)) return outputPath
    const pending = this.inFlight.get(key)
    if (pending) return pending
    const task = this.create(video, sourcePath, outputPath, seconds).finally(() => this.inFlight.delete(key))
    this.inFlight.set(key, task)
    return task
  }

  /** Drops the oldest frames once the cache outgrows its limit. */
  async prune(limit = maxCachedFiles): Promise<void> {
    const names = await readdir(this.directory).catch(() => [])
    if (names.length <= limit) return
    const files = await Promise.all(names.map(async (name) => {
      const path = join(this.directory, name)
      return { path, usedAt: (await stat(path).catch(() => null))?.mtimeMs ?? 0 }
    }))
    files.sort((left, right) => left.usedAt - right.usedAt)
    await Promise.all(files.slice(0, files.length - limit).map((file) => unlink(file.path).catch(() => undefined)))
  }

  private async create(video: string, sourcePath: string, outputPath: string, seconds: number): Promise<string | null> {
    await this.acquire()
    const partialPath = outputPath.replace(/\.jpg$/, ".partial.jpg")
    try {
      if (Date.now() - (this.unreadable.get(video) ?? 0) < retryUnreadableMs) return null
      await mkdir(this.directory, { recursive: true })
      // Seeking past the end writes nothing, so short videos fall back to the first frame.
      for (const at of seconds > 0 ? [seconds, 0] : [0]) {
        await this.extract(sourcePath, partialPath, at).catch(() => undefined)
        if (!await exists(partialPath)) continue
        await rename(partialPath, outputPath)
        this.created += 1
        if (this.created % pruneInterval === 0) void this.prune()
        return outputPath
      }
      this.unreadable.set(video, Date.now())
      return null
    } finally {
      await rm(partialPath, { force: true }).catch(() => undefined)
      this.release()
    }
  }

  private async acquire(): Promise<void> {
    if (this.running < maxParallel) { this.running += 1; return }
    // Newest request first: those are the rows on screen after a fast scroll.
    await new Promise<void>((resolve) => this.waiting.push(resolve))
  }

  private release(): void {
    const next = this.waiting.pop()
    if (next) next()
    else this.running -= 1
  }
}

export function ffmpegFrameExtractor(ffmpegPath: string): ExtractFrame {
  return (sourcePath, outputPath, seconds) => execFileAsync(ffmpegPath, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-ss", String(seconds),
    "-i", sourcePath,
    "-frames:v", "1",
    "-vf", "scale=480:-2",
    "-q:v", "4",
    outputPath
  ], { windowsHide: true, timeout: 20_000 })
}

async function exists(path: string): Promise<boolean> {
  try { await access(path); return true } catch { return false }
}
