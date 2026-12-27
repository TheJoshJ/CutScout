import { describe, expect, it, vi } from "vitest"
import type { TimedText } from "./relevance.js"
import { SearchService, type LexicalSearchRecord, type SearchRepository } from "./service.js"

const wrongCrossField: LexicalSearchRecord = {
  chunkId: 1,
  mediaId: "video",
  title: "God Wars",
  relativePath: "god-wars.mp4",
  createdAtMs: 1,
  startMs: 18 * 60_000 + 55_000,
  endMs: 22 * 60_000 + 29_000,
  transcript: "My rune plate legs have more armour.",
  summary: "The account is now ready for Bandos.",
  entitiesJson: "[]",
  eventsJson: "[]",
  aliasesJson: "[]",
  searchPhrasesJson: "[]",
  availability: "available",
  rank: 0.85
}

const desiredMoment: LexicalSearchRecord = {
  ...wrongCrossField,
  chunkId: 2,
  startMs: 50 * 60_000,
  endMs: 52 * 60_000,
  transcript: "Dude, 500k and Bando's Robleggs.",
  summary: "The player continues the quest.",
  rank: 1.10
}

function repository(): SearchRepository {
  return {
    lexicalSearch: () => [wrongCrossField],
    semanticSearch: () => [wrongCrossField, desiredMoment],
    countSearchChunks: () => 2,
    getTranscriptSegmentsInRange: (_mediaId, startMs) => startMs >= 50 * 60_000
      ? [{ startMs: 50 * 60_000 + 20_000, endMs: 50 * 60_000 + 24_000, text: "Dude, 500k and Bando's Robleggs." }]
      : [
          { startMs: 21 * 60_000 + 2_000, endMs: 21 * 60_000 + 6_000, text: "My rune plate legs have more armour." },
          { startMs: 21 * 60_000 + 59_000, endMs: 22 * 60_000 + 3_000, text: "We are ready for Bandos." }
        ]
  }
}

describe("SearchService ranking modes", () => {
  it("reranks before the limit and jumps to the matching cue even without shared words", async () => {
    const rows = [0, 1].map((i) => ({
      ...desiredMoment, summary: null, mediaId: "video-" + i, chunkId: i + 1, rank: 0.78 + 0.04 * i,
      startMs: 0, endMs: 45_000, transcript: i ? "Good morning. The processor is too hot." : "Good morning. My coffee is too hot."
    }))
    const service = new SearchService({
      lexicalSearch: () => [], semanticSearch: () => rows, countSearchChunks: () => 300,
      countSemanticChunks: () => 2,
      getTranscriptSegmentsInRange: (id) => [
        { startMs: 0, endMs: 2100, text: "Good morning." },
        { startMs: 26_500, endMs: 31_000, text: id === "video-1" ? "The processor is too hot." : "My coffee is too hot." }
      ]
    })
    const encoder = { embedPassages: async (texts: string[]) => texts.map((text) =>
      new Float32Array(text.includes("processor") ? [1, 0] : [0, 1])) }
    const result = await service.searchMoments({ query: "computer overheating", mode: "semantic", limit: 1, includeMissing: false }, new Float32Array([1, 0]), encoder)
    expect(result.indexedChunkCount).toBe(2)
    expect(result.hits).toMatchObject([{ mediaId: "video-1", startMs: 26_500, endMs: 31_000, transcriptExcerpt: "The processor is too hot." }])
    expect(result.hits[0]?.scoreBreakdown.semantic).toBe(result.hits[0]?.score)
  })

  it("keeps word matches and recovers the passage if line comparison fails", async () => {
    const service = new SearchService({ ...repository(), semanticSearch: () => [wrongCrossField, { ...desiredMoment, rank: 0.9 }] })
    const encoder = { embedPassages: async () => { throw new Error("unavailable") } }
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const request = { query: "rune plate", mode: "hybrid" as const, includeMissing: false, limit: 10 }
      const result = await service.searchMoments(request, new Float32Array([1]), encoder)
      expect(warning).toHaveBeenCalledOnce()
      expect(result.hits).toEqual(service.search(request, new Float32Array([1])).hits)
    } finally { warning.mockRestore() }
  })

  it("uses whole-query same-field evidence to rerank semantic and hybrid results", () => {
    const service = new SearchService(repository())
    const embedding = new Float32Array([1])

    const semantic = service.search({ query: "bandos legs", mode: "semantic", includeMissing: false, limit: 10 }, embedding)
    const hybrid = service.search({ query: "bandos legs", mode: "hybrid", includeMissing: false, limit: 10 }, embedding)

    expect(semantic.hits[0]).toMatchObject({
      startMs: 50 * 60_000 + 20_000,
      transcriptExcerpt: "Dude, 500k and Bando's Robleggs.",
      matchReasons: ["similar", "semantic"]
    })
    expect(hybrid.hits[0]).toMatchObject({
      startMs: 50 * 60_000 + 20_000,
      transcriptExcerpt: "Dude, 500k and Bando's Robleggs.",
      matchReasons: ["similar", "semantic"]
    })
    expect(semantic.hits[0]!.scoreBreakdown.semantic).toBeGreaterThan(0)
    expect(semantic.hits[0]!.scoreBreakdown.transcript).toBeGreaterThan(0)
    expect(semantic.hits[0]!.score).not.toBe(hybrid.hits[0]!.score)
  })

  it("rejects a keyword hit whose terms only match across different fields", () => {
    const response = new SearchService(repository()).search({
      query: "bandos legs",
      mode: "keyword",
      includeMissing: false,
      limit: 10
    })
    expect(response.hits).toEqual([])
  })

  it("drops a best-match hit that has neither the words nor a close meaning", () => {
    const service = new SearchService({ ...repository(), semanticSearch: () => [desiredMoment] })
    const response = service.search({ query: "bandos legs", mode: "hybrid", includeMissing: false, limit: 10 }, new Float32Array([1]))
    expect(response.hits.map((hit) => hit.startMs)).toEqual([50 * 60_000 + 20_000])
  })

  it("lists every moment in a long topic, after the best moment of each other video", () => {
    const topic: LexicalSearchRecord = { ...desiredMoment, mediaId: "stream", startMs: 0, endMs: 3_600_000, transcript: "dragon ".repeat(6), summary: null }
    const other: LexicalSearchRecord = { ...topic, chunkId: 3, mediaId: "short video", transcript: "a dragon" }
    const service = new SearchService({
      lexicalSearch: () => [topic, other],
      countSearchChunks: () => 2,
      getTranscriptSegmentsInRange: (mediaId) => Array.from({ length: mediaId === "stream" ? 6 : 1 }, (_, index) => (
        { startMs: index * 600_000, endMs: index * 600_000 + 5_000, text: `dragon ${index}` }
      ))
    })
    const search = (limit: number) => service.search({ query: "dragon", mode: "keyword", includeMissing: false, limit }).hits
    expect(search(100)).toHaveLength(7)
    expect(new Set(search(100).map((hit) => `${hit.mediaId} ${hit.startMs}`)).size).toBe(7)
    expect(search(3).map((hit) => hit.mediaId)).toEqual(["stream", "short video", "stream"])
  })

  it("lists every place that says the words before chunks that are only near in meaning", () => {
    const topic: LexicalSearchRecord = { ...desiredMoment, mediaId: "stream", startMs: 0, endMs: 3_600_000, transcript: "dragon ".repeat(6), summary: null }
    const unrelated = Array.from({ length: 100 }, (_, index): LexicalSearchRecord => (
      { ...topic, chunkId: 10 + index, mediaId: `other ${index}`, transcript: "nothing of the kind", rank: 1 }
    ))
    const service = new SearchService({
      lexicalSearch: () => [topic],
      semanticSearch: () => unrelated,
      countSearchChunks: () => 101,
      getTranscriptSegmentsInRange: () => Array.from({ length: 6 }, (_, index) => ({ startMs: index * 600_000, endMs: index * 600_000 + 5_000, text: "a dragon" }))
    })
    const { hits } = service.search({ query: "dragon", mode: "hybrid", includeMissing: false, limit: 100 }, new Float32Array([1]))
    expect(hits).toHaveLength(100)
    expect(hits.slice(0, 6).map((hit) => hit.mediaId)).toEqual(Array(6).fill("stream"))
  })

  describe("with words that only sound similar", () => {
    const lines: Record<string, TimedText[]> = {
      said: [{ startMs: 0, endMs: 1_000, text: "turn on the light" }, { startMs: 60_000, endMs: 61_000, text: "that is right" }],
      misheard: [{ startMs: 0, endMs: 1_000, text: "he might" }]
    }
    const row = (mediaId: string, chunkId: number): LexicalSearchRecord => (
      { ...desiredMoment, mediaId, chunkId, startMs: 0, endMs: 100_000, transcript: lines[mediaId]!.map((line) => line.text).join(" "), summary: null, rank: 1 }
    )
    const search = (rows: LexicalSearchRecord[]) => new SearchService({
      lexicalSearch: () => rows.filter((each) => each.mediaId === "said"),
      semanticSearch: () => rows,
      countSearchChunks: () => rows.length,
      getTranscriptSegmentsInRange: (mediaId) => lines[mediaId]!
    }).search({ query: "light", mode: "hybrid", includeMissing: false, limit: 10 }, new Float32Array([1])).hits

    it("does not count them where somebody says the word", () => {
      const hits = search([row("misheard", 1), row("said", 2)])
      expect(hits.map((hit) => [hit.transcriptExcerpt, hit.matchReasons])).toEqual([
        ["turn on the light", ["exact", "transcript", "semantic"]],
        ["that is right", ["similar"]],
        ["he might", ["similar", "semantic"]]
      ])
      expect(hits.map((hit) => hit.scoreBreakdown.transcript > 0)).toEqual([true, true, false])
      expect(hits[1]!.score).toBeLessThan(hits[0]!.score * 0.7)
    })

    it("counts them where nobody does", () => {
      const [hit] = search([row("misheard", 1)])
      expect(hit).toMatchObject({ transcriptExcerpt: "he might", matchReasons: ["similar", "semantic"] })
      expect(hit!.scoreBreakdown.transcript).toBeGreaterThan(0)
    })
  })

  it("counts other forms of a word, except when exact words are asked for", () => {
    const lines = ["the dragons are here", "that dragon is dead"].map((text, index) => ({ startMs: index * 60_000, endMs: index * 60_000 + 1_000, text }))
    const topic: LexicalSearchRecord = { ...desiredMoment, startMs: 0, endMs: 100_000, transcript: lines.map((line) => line.text).join(" "), summary: null }
    const service = new SearchService({ lexicalSearch: () => [topic], countSearchChunks: () => 1, getTranscriptSegmentsInRange: () => lines })
    const reasons = (mode: "hybrid" | "keyword") => service.search({ query: "dragons", mode, includeMissing: false, limit: 10 }).hits.map((hit) => hit.matchReasons)
    expect(reasons("hybrid")).toEqual([["exact", "transcript"], ["exact", "transcript"]])
    expect(reasons("keyword")).toEqual([["exact", "transcript"], ["similar"]])
  })

  it("scores the exact phrase above looser lines of the same topic", () => {
    const lines = [
      { startMs: 0, endMs: 5_000, text: "the king ran away and then a dragon came" },
      { startMs: 600_000, endMs: 605_000, text: "it is the dragon king himself" },
      { startMs: 900_000, endMs: 905_000, text: "say dragon king again" }
    ]
    const topic: LexicalSearchRecord = { ...desiredMoment, startMs: 0, endMs: 1_000_000, transcript: lines.map((line) => line.text).join(" "), summary: null }
    const service = new SearchService({ lexicalSearch: () => [topic], countSearchChunks: () => 1, getTranscriptSegmentsInRange: () => lines })
    const { hits } = service.search({ query: "dragon king", mode: "keyword", includeMissing: false, limit: 10 })
    expect(hits.map((hit) => hit.startMs)).toEqual([600_000, 900_000, 0])
    expect(hits[1]!.score).toBe(hits[0]!.score)
    expect(hits[2]!.score).toBeLessThan(hits[0]!.score)
  })

  it("passes selected media constraints to both retrieval modes", () => {
    const calls: Array<string[] | undefined> = []
    const constrained: SearchRepository = {
      lexicalSearch: (_query, _missing, _limit, _after, _before, mediaIds) => { calls.push(mediaIds); return [] },
      semanticSearch: (_embedding, _missing, _limit, _after, _before, mediaIds) => { calls.push(mediaIds); return [] },
      countSearchChunks: () => 0
    }
    new SearchService(constrained).search({
      query: "a story beat",
      mode: "hybrid",
      includeMissing: false,
      limit: 10,
      mediaIds: ["chosen-video"]
    }, new Float32Array([1]))
    expect(calls).toEqual([["chosen-video"], ["chosen-video"]])
  })
})
