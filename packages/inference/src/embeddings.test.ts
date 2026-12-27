import { pipeline } from "@huggingface/transformers"
import { describe, expect, it, vi } from "vitest"
import { BgeEmbedder, buildSemanticPassage } from "./embeddings.js"

vi.mock("@huggingface/transformers", () => ({ env: {}, pipeline: vi.fn() }))

describe("BgeEmbedder", () => {
  it("loads the model with the chosen threads, and again when they change, but never while it works", async () => {
    const events: string[] = []
    vi.mocked(pipeline).mockImplementation((async (_task: string, _model: string, options: { session_options: { intraOpNumThreads: number } }) => {
      const threads = options.session_options.intraOpNumThreads
      events.push(`load ${threads}`)
      const extract = async (texts: string[]) => {
        events.push(`start ${texts[0]}`)
        await new Promise((resolve) => setTimeout(resolve, 5))
        events.push(`end ${texts[0]}`)
        if (texts[0] === "broken") throw new Error("The model stopped")
        return { dims: [texts.length, 384], data: new Float32Array(texts.length * 384), type: "float32" }
      }
      return Object.assign(extract, { dispose: async () => { events.push(`unload ${threads}`) } })
    }) as unknown as typeof pipeline)
    let threads = 8
    const embedder = new BgeEmbedder("model", () => threads)
    const first = embedder.embedPassages(["a", "b"])
    await vi.waitFor(() => expect(events).toContain("start a"))
    threads = 2
    const broken = expect(embedder.embedPassages(["broken"])).rejects.toThrow("The model stopped")
    const last = embedder.embedPassages(["c"])
    expect(await first).toHaveLength(2)
    await broken
    expect(await last).toHaveLength(1)
    expect(events).toEqual(["load 8", "start a", "end a", "unload 8", "load 2", "start broken", "end broken", "start c", "end c"])
  })
})

describe("buildSemanticPassage", () => {
  it("uses the concise synopsis when enrichment is available", () => {
    const passage = buildSemanticPassage({
      summary: "The player continues an island quest.",
      transcript: "Dude, 500k and Bando's Robleggs.",
      metadata: ["Bandos equipment"]
    })
    expect(passage).toContain("Summary: The player continues an island quest.")
    expect(passage).not.toContain("Robleggs")
    expect(passage).toContain("Bandos equipment")
  })

  it("falls back to transcript content when no synopsis exists", () => {
    expect(buildSemanticPassage({
      summary: null,
      transcript: "Dude, 500k and Bando's Robleggs.",
      metadata: []
    })).toContain("Transcript: Dude, 500k and Bando's Robleggs.")
  })
})
