import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { access, mkdir, stat } from "node:fs/promises"
import { extname, join } from "node:path"
import { exportSafely, removeOldFiles } from "./export-file.js"
import { ffmpegPath, runFfmpeg } from "./ffmpeg.js"

const clipsInProgress = new Map<string, Promise<void>>()

export interface ExternalOpenResult {
  mode: "timestamp-player" | "generated-clip"
  playerName: string | null
}

export async function exportMediaClip(input: {
  sourcePath: string
  outputPath: string
  startMs: number
  endMs: number
  resourcesPath: string
  execute?: (executablePath: string, args: string[]) => Promise<void>
}): Promise<void> {
  const execute = input.execute ?? runFfmpeg
  await exportSafely(input.sourcePath, input.outputPath, (temporaryPath) => execute(
    ffmpegPath(input.resourcesPath),
    buildTimestampClipArguments(input.sourcePath, temporaryPath, input.startMs, input.endMs - input.startMs)
  ))
}

interface TimestampPlayer {
  name: string
  path: string
  args: (sourcePath: string, startMs: number) => string[]
}

export async function openMediaAtTimestamp(input: {
  sourcePath: string
  mediaId: string
  startMs: number
  resourcesPath: string
  temporaryPath: string
  environment?: NodeJS.ProcessEnv
  openPath: (path: string) => Promise<void>
  execute?: (executablePath: string, args: string[]) => Promise<void>
}): Promise<ExternalOpenResult> {
  const player = await findTimestampPlayer(input.environment ?? process.env)
  if (player) {
    await spawnDetached(player.path, player.args(input.sourcePath, input.startMs))
    return { mode: "timestamp-player", playerName: player.name }
  }

  await removeOldTemporaryClips(input.temporaryPath)
  const clipDirectory = temporaryClipDirectory(input.temporaryPath)
  await mkdir(clipDirectory, { recursive: true })
  const sourceStats = await stat(input.sourcePath)
  const cacheKey = createHash("sha256")
    .update(`${input.mediaId}:${input.startMs}:${sourceStats.size}:${sourceStats.mtimeMs}`)
    .digest("hex")
    .slice(0, 16)
  const clipPath = join(clipDirectory, `${cacheKey}.mp4`)
  if (!await access(clipPath).then(() => true, () => false)) {
    const task = clipsInProgress.get(clipPath)
      ?? exportMediaClip({ ...input, outputPath: clipPath, endMs: input.startMs + 30_000 })
        .finally(() => clipsInProgress.delete(clipPath))
    clipsInProgress.set(clipPath, task)
    await task
  }
  await input.openPath(clipPath)
  return { mode: "generated-clip", playerName: null }
}

/** Clips made for players that cannot start at a timestamp are only needed while they play. */
export async function removeOldTemporaryClips(temporaryPath: string): Promise<void> {
  await removeOldFiles(temporaryClipDirectory(temporaryPath))
}

function temporaryClipDirectory(temporaryPath: string): string {
  return join(temporaryPath, "CutScout", "clips")
}

/**
 * Seconds decoded before the clip and thrown away. In a .ts file FFmpeg lands
 * between keyframes, and shows nothing until the next one.
 */
const leadInMs = 12_000

export function buildTimestampClipArguments(
  sourcePath: string,
  outputPath: string,
  startMs: number,
  durationMs: number
): string[] {
  const leadMs = extname(sourcePath).toLowerCase() === ".ts" ? Math.min(leadInMs, startMs) : 0
  return [
    "-hide_banner",
    "-loglevel", "error",
    "-y",
    "-abort_on", "empty_output",
    "-ss", ((startMs - leadMs) / 1000).toFixed(3),
    "-i", sourcePath,
    ...(leadMs > 0 ? ["-ss", (leadMs / 1000).toFixed(3)] : []),
    "-t", (durationMs / 1000).toFixed(3),
    "-map", "0:v:0?",
    "-map", "0:a:0?",
    "-c:v", "libopenh264",
    "-b:v", "4M",
    "-c:a", "aac",
    "-movflags", "+faststart",
    outputPath
  ]
}

export function timestampPlayerCandidates(environment: NodeJS.ProcessEnv): TimestampPlayer[] {
  const paths = [
    environment.ProgramFiles ? join(environment.ProgramFiles, "VideoLAN", "VLC", "vlc.exe") : null,
    environment["ProgramFiles(x86)"] ? join(environment["ProgramFiles(x86)"]!, "VideoLAN", "VLC", "vlc.exe") : null,
    environment.LOCALAPPDATA ? join(environment.LOCALAPPDATA, "Programs", "VideoLAN", "VLC", "vlc.exe") : null,
    environment.ProgramFiles ? join(environment.ProgramFiles, "mpv", "mpv.exe") : null,
    environment.LOCALAPPDATA ? join(environment.LOCALAPPDATA, "Programs", "mpv", "mpv.exe") : null
  ].filter((path): path is string => Boolean(path))

  return paths.map((path) => path.toLocaleLowerCase("en-US").endsWith("vlc.exe")
    ? {
        name: "VLC",
        path,
        args: (sourcePath, startMs) => ["--start-time", (startMs / 1000).toFixed(3), sourcePath]
      }
    : {
        name: "mpv",
        path,
        args: (sourcePath, startMs) => [`--start=${(startMs / 1000).toFixed(3)}`, sourcePath]
      })
}

async function findTimestampPlayer(environment: NodeJS.ProcessEnv): Promise<TimestampPlayer | null> {
  for (const candidate of timestampPlayerCandidates(environment)) {
    try {
      await access(candidate.path)
      return candidate
    } catch {
      // Continue through known timestamp-aware players.
    }
  }
  return null
}

async function spawnDetached(executablePath: string, args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executablePath, args, { detached: true, stdio: "ignore" })
    child.once("error", reject)
    child.once("spawn", () => {
      child.unref()
      resolve()
    })
  })
}
