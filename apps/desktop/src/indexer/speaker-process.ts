import { fork } from "node:child_process"
import { getSherpaNativeLibraryPath, type SherpaOptions, type SherpaResult } from "@vod-search/inference"

export type SpeakerProcessMessage =
  | { type: "progress"; progress: number }
  | { type: "result"; result: SherpaResult }
  | { type: "error"; error: string }

/** Runs speaker detection in its own process, and settles however that process ends. */
export function detectSpeakers(
  workerPath: string,
  options: SherpaOptions,
  signal: AbortSignal,
  onProgress: (progress: number) => void
): Promise<SherpaResult> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === "path") ?? "PATH"
    const worker = fork(workerPath, [], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        [pathKey]: `${getSherpaNativeLibraryPath()};${process.env[pathKey] ?? ""}`
      },
      serialization: "advanced",
      stdio: ["ignore", "ignore", "pipe", "ipc"]
    })
    const stop = (): void => { worker.kill() }
    signal.addEventListener("abort", stop, { once: true })

    let stderr = ""
    let exitCode: number | null | undefined
    worker.stderr?.setEncoding("utf8")
    worker.stderr?.on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-1_000) })
    worker.on("message", (message: SpeakerProcessMessage) => {
      if (message.type === "progress") onProgress(message.progress)
      else if (message.type === "result") resolve(message.result)
      else reject(new Error(message.error))
    })
    worker.on("error", reject)
    // The exit can be reported before the last messages were read. The channel closes after them.
    const settleWithoutResult = (): void => {
      if (exitCode === undefined || worker.connected) return
      signal.removeEventListener("abort", stop)
      reject(new Error(`Speaker detection stopped before it finished.\nExit code ${exitCode}. ${stderr.trim()}`))
    }
    worker.on("exit", (code) => { exitCode = code; settleWithoutResult() })
    worker.on("disconnect", settleWithoutResult)
    worker.send(options)
  })
}
