import { EventEmitter } from "node:events"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { IndexerClient } from "./indexer-client.js"

class FakeProcess extends EventEmitter {
  readonly sent: Array<{ type: string; id: string; method: string }> = []
  readonly stdout = new EventEmitter()
  readonly stderr = new EventEmitter()
  readonly kill = vi.fn()
  postMessage(message: { type: string; id: string; method: string }): void { this.sent.push(message) }
  ready(): void { this.emit("message", { type: "event", name: "ready", payload: { path: "index.db", skippedPath: null } }) }
  crash(): void { this.emit("exit", 1) }
}

const processes: FakeProcess[] = []
vi.mock("electron", () => ({
  utilityProcess: { fork: () => { const child = new FakeProcess(); processes.push(child); return child } }
}))

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const start = (client: IndexerClient) => client.start("index.db", "models", "resources", "codex.exe", null)

describe("IndexerClient", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
  })
  afterEach(() => { processes.length = 0; vi.useRealTimers() })

  it("holds requests back until the index is open", async () => {
    const client = new IndexerClient()
    const opened = start(client)
    const stats = client.request("library:stats")
    await settle()
    expect(processes[0]!.sent).toEqual([])
    processes[0]!.ready()
    expect(await opened).toEqual({ path: "index.db", skippedPath: null })
    await settle()
    const [request] = processes[0]!.sent
    processes[0]!.emit("message", { type: "response", id: request!.id, result: 7 })
    expect(await stats).toBe(7)
  })

  it("reports why the indexer could not start, to the caller and to waiting requests", async () => {
    const client = new IndexerClient()
    const opened = start(client)
    const waiting = client.request("library:stats")
    processes[0]!.stderr.emit("data", "Error: The index is damaged\n    at open")
    processes[0]!.crash()
    await expect(opened).rejects.toThrow("The index is damaged")
    await expect(waiting).rejects.toThrow("The index is damaged")
    expect(processes).toHaveLength(1)
  })

  it("rejects requests in flight when the indexer dies, then restarts it", async () => {
    const client = new IndexerClient()
    const restarted = vi.fn()
    client.on("restarted", restarted)
    void start(client)
    processes[0]!.ready()
    await settle()
    const interrupted = client.request("library:rescan", "folder")
    await settle()
    processes[0]!.crash()
    await expect(interrupted).rejects.toThrow("is restarting. Try again in a moment.")

    const next = client.request("library:stats")
    await settle()
    expect(processes[1]!.sent).toEqual([])
    processes[1]!.ready()
    await settle()
    expect(restarted).toHaveBeenCalledOnce()
    processes[1]!.emit("message", { type: "response", id: processes[1]!.sent[0]!.id, result: "stats" })
    expect(await next).toBe("stats")
  })

  it("gives up after repeated crashes", async () => {
    const client = new IndexerClient()
    const stopped = vi.fn()
    client.on("stopped", stopped)
    void start(client)
    for (let crash = 0; crash < 4; crash += 1) {
      processes[crash]!.ready()
      await settle()
      processes[crash]!.crash()
    }
    expect(processes).toHaveLength(4)
    expect(stopped).toHaveBeenCalledOnce()
    await expect(client.request("library:stats")).rejects.toThrow("Quit and reopen CutScout")
  })

  it("does not restart after a deliberate stop", async () => {
    const client = new IndexerClient()
    void start(client)
    processes[0]!.ready()
    await settle()
    const stopping = client.stop()
    processes[0]!.crash()
    await stopping
    expect(processes).toHaveLength(1)
  })

  it("explains a request that is never answered", async () => {
    const client = new IndexerClient()
    void start(client)
    processes[0]!.ready()
    await settle()
    vi.useFakeTimers()
    const request = client.request("library:stats", undefined, 1_000)
    const outcome = expect(request).rejects.toThrow("did not answer in time")
    await vi.advanceTimersByTimeAsync(1_000)
    await outcome
  })
})
