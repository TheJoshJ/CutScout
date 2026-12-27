import { randomUUID } from "node:crypto"
import { readdir, realpath, rename, rm, stat, unlink } from "node:fs/promises"
import { basename, dirname, extname, join } from "node:path"
import { stopFfmpeg } from "./ffmpeg.js"

// The library skips names that start with a dot, so an unfinished clip is never indexed.
const unfinishedPrefix = ".cutscout-export-"
const active = new Set<Promise<void>>()

/**
 * Runs an export without ever touching the source, or a file already at the
 * target, until the new video is complete. FFmpeg only refuses to overwrite its
 * input when both paths are spelled the same.
 */
export async function exportSafely(
  sourcePath: string,
  outputPath: string,
  encode: (temporaryPath: string) => Promise<void>
): Promise<void> {
  const task = replaceWhenDone(sourcePath, outputPath, encode)
  active.add(task)
  try { await task } finally { active.delete(task) }
}

export function exportsRunning(): boolean {
  return active.size > 0
}

/** Stops the encoders and waits until their unfinished files are gone. */
export async function cancelExports(): Promise<void> {
  stopFfmpeg()
  await Promise.race([Promise.allSettled(active), new Promise((resolve) => setTimeout(resolve, 3_000))])
}

/**
 * Exports are always MP4. The save dialog asked about replacing the name as it
 * was typed, so a name completed here must not land on an existing file.
 */
export async function mp4OutputPath(chosenPath: string): Promise<string> {
  if (extname(chosenPath).toLowerCase() === ".mp4") return chosenPath
  let path = `${chosenPath}.mp4`
  for (let copy = 2; await stat(path).then(() => true, () => false); copy += 1) path = `${chosenPath} (${copy}).mp4`
  return path
}

/** Deletes what an earlier day left behind. A file that is still open somewhere stays until next time. */
export async function removeOldFiles(directory: string, prefix = ""): Promise<void> {
  const oldest = Date.now() - 24 * 60 * 60_000
  const names = (await readdir(directory).catch(() => [])).filter((name) => name.startsWith(prefix))
  await Promise.all(names.map(async (name) => {
    const path = join(directory, name)
    try { if ((await stat(path)).mtimeMs < oldest) await unlink(path) } catch { /* Still in use. */ }
  }))
}

async function replaceWhenDone(
  sourcePath: string,
  outputPath: string,
  encode: (temporaryPath: string) => Promise<void>
): Promise<void> {
  if (await isSameFile(sourcePath, outputPath)) {
    throw new Error("That is the original video. Choose another name or folder for the export.")
  }
  const folder = dirname(outputPath)
  await removeOldFiles(folder, unfinishedPrefix)
  const temporaryPath = join(folder, `${unfinishedPrefix}${randomUUID().slice(0, 8)}.mp4`)
  try {
    await encode(temporaryPath)
    await rename(temporaryPath, outputPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EPERM" && error.code !== "EBUSY" && error.code !== "EACCES") throw error
      throw new Error(`"${basename(outputPath)}" could not be replaced. Close any program that has it open, then export again.`)
    })
  } finally {
    await rm(temporaryPath, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined)
  }
}

async function isSameFile(left: string, right: string): Promise<boolean> {
  const [leftStat, rightStat] = await Promise.all([left, right].map((path) => stat(path, { bigint: true }).catch(() => null)))
  if (!leftStat || !rightStat) return false
  // Some network and FAT volumes report no file id.
  if (leftStat.ino && rightStat.ino) return leftStat.dev === rightStat.dev && leftStat.ino === rightStat.ino
  const [leftPath, rightPath] = await Promise.all([realpath(left), realpath(right)])
  return leftPath.toLowerCase() === rightPath.toLowerCase()
}
