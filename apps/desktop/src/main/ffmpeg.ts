import { spawn, type ChildProcess } from "node:child_process"
import { join } from "node:path"

const running = new Set<ChildProcess>()

export function ffmpegPath(resourcesPath: string, environment: NodeJS.ProcessEnv = process.env): string {
  return environment.VOD_SEARCH_FFMPEG_PATH ?? join(resourcesPath, "runtime", "windows", "ffmpeg", "bin", "ffmpeg.exe")
}

/** Runs one encode. A failure rejects with a sentence for the interface, never the command line. */
export function runFfmpeg(executablePath: string, args: string[], cwd?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(executablePath, args, { cwd, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] })
    running.add(child)
    // A damaged recording can log for minutes, so only the end is kept.
    let errorOutput = ""
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { errorOutput = `${errorOutput}${chunk}`.slice(-8_000) })
    child.once("error", (error) => {
      running.delete(child)
      console.error("FFmpeg could not be started:", error)
      reject(new Error("The video encoder could not be started. Reinstall CutScout to restore it."))
    })
    child.once("close", (exitCode) => {
      running.delete(child)
      if (exitCode === 0) { resolve(); return }
      console.error(`FFmpeg exited with code ${exitCode}:\n${errorOutput.trimEnd()}`)
      reject(new Error(describeFfmpegFailure(errorOutput)))
    })
  })
}

/** Kills every encode started by runFfmpeg; their promises reject as usual. */
export function stopFfmpeg(): void {
  for (const child of running) child.kill()
}

export function describeFfmpegFailure(errorOutput: string): string {
  const lines = errorOutput
    .split(/\r?\n/)
    .map((line) => line.replace(/^(\[[^\]]* @ [^\]]*\]\s*)+/, "").trim())
    .filter((line) => line && line !== "Conversion failed!")
  const last = lines.at(-1)
  if (!last) return "The video encoder stopped before it finished."
  if (last.startsWith("Output file is empty")) return "The selected range contains no video."
  // "Error opening input files: Invalid data found when processing input" and the like.
  const reason = last.replace(/^(Error|Failed) [^:]*: /i, "").replace(/\.$/, "")
  return `The video could not be encoded: ${reason}.`
}
