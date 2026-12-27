import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { detectSpeakers } from "./speaker-process.js"

let root: string
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "vod-search-speakers-")) })
afterEach(async () => { await rm(root, { recursive: true, force: true, maxRetries: 5 }) })

const options = { segmentationModelPath: "", embeddingModelPath: "", wavPath: "", threads: 1 }

async function detect(worker: string, signal = new AbortController().signal) {
  const path = join(root, "worker.mjs")
  await writeFile(path, `process.once("message", () => { ${worker} })`)
  return detectSpeakers(path, options, signal, () => undefined)
}

describe("detectSpeakers", () => {
  it("receives results larger than a pipe buffer", async () => {
    const result = await detect(`
      const turns = Array.from({ length: 20000 }, (_, index) => ({ label: "speaker-1", startMs: index, endMs: index + 1 }))
      process.send({ type: "result", result: { speakers: [], turns } }, () => process.disconnect())`)
    expect(result.turns).toHaveLength(20_000)
  })

  it("passes on an error from the worker", async () => {
    await expect(detect(`process.send({ type: "error", error: "No voices" }, () => process.disconnect())`)).rejects.toThrow("No voices")
  })

  it("fails when the process ends without an answer", async () => {
    await expect(detect("process.exit(0)")).rejects.toThrow("Speaker detection stopped before it finished.")
    await expect(detect(`console.error("native fault"); process.exit(3)`)).rejects.toThrow(/Exit code 3\. native fault/)
  })

  it("stops the process when the job is stopped", async () => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 200)
    await expect(detect("setInterval(() => undefined, 1000)", controller.signal)).rejects.toThrow("Speaker detection stopped")
  })
})
