import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { basename } from "node:path"

export interface ProcessResult {
  stdout: string
  stderr: string
  exitCode: number
}

export interface RunProcessOptions {
  cwd?: string | undefined
  env?: NodeJS.ProcessEnv | undefined
  signal?: AbortSignal | undefined
  stdin?: NodeJS.ReadableStream | undefined
  onStderr?: ((text: string) => void) | undefined
}

const pipeGraceMs = 5_000

/** Settles on every way a program can end: success, failure, abort, or never starting. */
export function runProcess(
  executable: string,
  args: string[],
  options: RunProcessOptions = {}
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    options.signal?.throwIfAborted()
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      stdio: [options.stdin ? "pipe" : "ignore", "pipe", "pipe"]
    }) as ChildProcessWithoutNullStreams
    let stdout = ""
    let stderr = ""

    child.stdout.setEncoding("utf8")
    child.stderr.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => { stdout += chunk })
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-64_000)
      options.onStderr?.(chunk)
    })

    if (options.stdin) {
      // A program that exits before reading its input is reported by its exit code.
      child.stdin.on("error", () => undefined)
      options.stdin.pipe(child.stdin)
    }
    const abort = (): void => { child.kill() }
    options.signal?.addEventListener("abort", abort, { once: true })

    child.once("error", (error) => {
      options.signal?.removeEventListener("abort", abort)
      reject(error)
    })
    // "close" waits for the pipes, which a grandchild can keep open long after the program is gone.
    let pipeTimer: NodeJS.Timeout | undefined
    child.once("exit", () => {
      pipeTimer = setTimeout(() => { child.stdout.destroy(); child.stderr.destroy() }, pipeGraceMs)
    })
    child.once("close", (exitCode) => {
      clearTimeout(pipeTimer)
      options.signal?.removeEventListener("abort", abort)
      const result = { stdout, stderr, exitCode: exitCode ?? -1 }
      if (options.signal?.aborted) reject(options.signal.reason)
      else if (exitCode === 0) resolve(result)
      else reject(new ProcessExecutionError(executable, args, result))
    })
  })
}

export class ProcessExecutionError extends Error {
  constructor(
    readonly executable: string,
    readonly args: string[],
    readonly result: ProcessResult
  ) {
    super(`${basename(executable)} exited with code ${result.exitCode}: ${result.stderr.trim().slice(-1000)}`)
    this.name = "ProcessExecutionError"
  }
}

/** The first line is written for people; the technical cause follows on its own line. */
export function explainError(explanation: string, cause: unknown): Error {
  return new Error(`${explanation}\n${cause instanceof Error ? cause.message : JSON.stringify(cause)}`, { cause })
}
