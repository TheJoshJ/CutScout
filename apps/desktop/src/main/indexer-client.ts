import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { utilityProcess, type UtilityProcess } from "electron"
import type { CodexCommandBinding } from "./codex-manager.js"

interface RpcRequest {
  type: "request"
  id: string
  method: string
  payload: unknown
}

interface RpcResponse {
  type: "response"
  id: string
  result?: unknown
  error?: string
}

export interface OpenedIndex {
  path: string
  legacyCaptions?: number
  skippedPath: string | null
}

interface IndexerEvent {
  type: "event"
  name: "ready" | "library-changed" | "jobs-changed" | "models-changed" | "restarted" | "stopped"
  payload?: unknown
}

const maxRestarts = 3
const restartWindowMs = 60_000
// Opening a large library can include upgrading its index, which must not be cut short.
const startTimeoutMs = 5 * 60_000
const requestTimeoutMs = 60_000

const notRunning = "CutScout’s indexer is not running. Quit and reopen CutScout."

export class IndexerClient {
  private child: UtilityProcess | null = null
  private opened: Promise<OpenedIndex> | null = null
  private restarts: number[] = []
  private readonly pending = new Map<string, {
    resolve: (value: unknown) => void
    reject: (error: Error) => void
    timer: NodeJS.Timeout
  }>()
  private readonly listeners = new Map<string, Set<(payload: unknown) => void>>()

  async start(
    databasePath: string,
    modelsPath: string,
    resourcesPath: string,
    managedCodexPath: string,
    codexBinding: CodexCommandBinding | null
  ): Promise<OpenedIndex> {
    if (this.child) throw new Error("The indexer is already running")
    const entry = join(__dirname, "indexer.js")
    const child = utilityProcess.fork(entry, [], {
      serviceName: "CutScout Indexer",
      env: {
        ...process.env,
        VOD_SEARCH_DB_PATH: databasePath,
        VOD_SEARCH_MODELS_PATH: modelsPath,
        VOD_SEARCH_RESOURCES_PATH: resourcesPath,
        VOD_SEARCH_CODEX_MANAGED_PATH: managedCodexPath,
        VOD_SEARCH_CODEX_PATH: codexBinding?.executablePath,
        VOD_SEARCH_CODEX_PREFIX_ARGS: codexBinding ? JSON.stringify(codexBinding.prefixArgs) : undefined
      },
      stdio: "pipe"
    })
    this.child = child
    child.on("message", (message: RpcResponse | IndexerEvent) => this.onMessage(message))
    let ready = false
    let errorOutput = ""
    child.on("exit", (code) => {
      const detail = errorOutput.match(/^\w*Error: .*$/m)?.[0]
      const error = new Error(`The indexer stopped unexpectedly${detail ? `: ${detail.replace(/^\w*Error: /, "")}` : ` (code ${code})`}`)
      const unexpected = this.child === child
      this.child = null
      const now = Date.now()
      this.restarts = [...this.restarts.filter((at) => now - at < restartWindowMs), now]
      const restarting = unexpected && ready && this.restarts.length <= maxRestarts
      this.rejectPending(restarting ? "CutScout’s indexer stopped and is restarting. Try again in a moment." : notRunning)
      this.emit("exit-before-ready", error)
      if (!unexpected || !ready) return
      if (!restarting) { this.emit("stopped", error.message); return }
      console.error(`${error.message}. Restarting the indexer.`)
      this.start(databasePath, modelsPath, resourcesPath, managedCodexPath, codexBinding)
        .then(() => this.emit("restarted"), (reason: unknown) => this.emit("stopped", reason instanceof Error ? reason.message : String(reason)))
    })
    child.stderr?.on("data", (chunk) => {
      errorOutput = `${errorOutput}${String(chunk)}`.slice(-8_000)
      console.error(`[indexer] ${String(chunk).trimEnd()}`)
    })
    child.stdout?.on("data", (chunk) => console.info(`[indexer] ${String(chunk).trimEnd()}`))
    this.opened = this.waitUntilReady(child)
    const index = await this.opened
    ready = true
    return index
  }

  /** Requests made while the indexer starts or restarts wait until it is ready. */
  async request<T>(method: string, payload?: unknown, timeoutMs = requestTimeoutMs): Promise<T> {
    await this.opened
    const child = this.child
    if (!child) throw new Error(notRunning)
    const id = randomUUID()
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        console.warn(`The indexer did not answer ${method} within ${timeoutMs / 1000} seconds`)
        reject(new Error("CutScout is busy with your library and did not answer in time. Try again in a moment."))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer
      })
      const request: RpcRequest = { type: "request", id, method, payload }
      child.postMessage(request)
    })
  }

  private emit(name: IndexerEvent["name"] | "exit-before-ready", payload?: unknown): void {
    for (const listener of this.listeners.get(name) ?? []) listener(payload)
  }

  on(name: IndexerEvent["name"] | "exit-before-ready", listener: (payload: unknown) => void): () => void {
    const listeners = this.listeners.get(name) ?? new Set()
    listeners.add(listener)
    this.listeners.set(name, listeners)
    return () => listeners.delete(listener)
  }

  async stop(): Promise<void> {
    const child = this.child
    if (!child) return
    this.child = null
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => { child.kill(); resolve() }, 2_000)
      child.once("exit", () => { clearTimeout(timer); resolve() })
      child.postMessage({ type: "shutdown" })
    })
  }

  private rejectPending(reason: string): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error(reason))
    }
    this.pending.clear()
  }

  private onMessage(message: RpcResponse | IndexerEvent): void {
    if (message.type === "event") { this.emit(message.name, message.payload); return }
    const pending = this.pending.get(message.id)
    if (!pending) return
    clearTimeout(pending.timer)
    this.pending.delete(message.id)
    if (message.error) pending.reject(new Error(message.error))
    else pending.resolve(message.result)
  }

  private waitUntilReady(child: UtilityProcess): Promise<OpenedIndex> {
    return new Promise((resolve, reject) => {
      const stopWaiting = (): void => { clearTimeout(timer); offReady(); offExit() }
      const timer = setTimeout(() => {
        stopWaiting()
        child.kill()
        reject(new Error("The indexer did not start in time"))
      }, startTimeoutMs)
      const offReady = this.on("ready", (payload) => { stopWaiting(); resolve(payload as OpenedIndex) })
      const offExit = this.on("exit-before-ready", (error) => { stopWaiting(); reject(error as Error) })
    })
  }
}
