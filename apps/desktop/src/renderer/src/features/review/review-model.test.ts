import type { MediaDetail, SearchHit, TranscriptSegment } from "@vod-search/contracts"
import { describe, expect, it } from "vitest"
import { chunkTurns, groupTurns, includeLine, lastStartedIndex, listMoments, maxClipMs, mergeDetail, moveEdge, stepMoment, suggestClip, voiceRuns } from "./review-model"

function line(startMs: number, mediaSpeakerId: number | null = null): TranscriptSegment {
  return { id: startMs, mediaId: "a", startMs, endMs: startMs + 900, text: "x", source: "whisper", confidence: null, mediaSpeakerId }
}

describe("mergeDetail", () => {
  const detail = (): MediaDetail => ({
    media: { id: "a" } as MediaDetail["media"], transcript: [line(0), line(1_000)], summaries: [], speakers: [], speakerProfiles: [],
    speakerAnalysis: { state: "queued", error: null }
  })

  it("keeps the detail as it is when nothing in it changed", () => {
    const current = detail()
    expect(mergeDetail(current, detail())).toBe(current)
  })

  it("keeps the parts that did not change", () => {
    const current = detail()
    const merged = mergeDetail(current, { ...detail(), speakerAnalysis: { state: "ready", error: null } })
    expect(merged.transcript).toBe(current.transcript)
    expect(merged.speakerAnalysis.state).toBe("ready")
  })
})

describe("groupTurns", () => {
  it("starts a new turn only when the voice changes", () => {
    expect(groupTurns([line(0, 1), line(1_000, 1), line(2_000, 2), line(3_000, 1)]).map((turn) => turn.segments.length)).toEqual([2, 1, 1])
  })
})

describe("voiceRuns", () => {
  it("shows the main voice of each part, joins equal parts and leaves silence empty", () => {
    const transcript = [line(0, 1), line(1_000, 1), line(2_000, 2), { ...line(2_900, 1), endMs: 3_000 }, line(8_000, 2)]
    expect(voiceRuns(transcript, 10_000, 10)).toEqual([
      { speakerId: 1, from: 0, to: 2 }, { speakerId: 2, from: 2, to: 3 }, { speakerId: 2, from: 8, to: 9 }
    ])
  })

  it("copes with lines past the end of the video", () => {
    expect(voiceRuns([line(9_500, 1)], 10_000, 10)).toEqual([{ speakerId: 1, from: 9, to: 10 }])
    expect(voiceRuns([line(12_000, 1)], 10_000, 10)).toEqual([])
  })
})

describe("chunkTurns", () => {
  it("keeps every line in order and marks turns that carry on in the next chunk", () => {
    const transcript = Array.from({ length: 10 }, (_, index) => line(index * 1_000, index < 7 ? 1 : 2))
    const chunks = chunkTurns(groupTurns(transcript), 4)
    expect(chunks.map((chunk) => chunk.turns.map((turn) => [turn.speakerId, turn.segments.length, turn.continued])))
      .toEqual([[[1, 4, false]], [[1, 3, true], [2, 1, false]], [[2, 2, true]]])
    expect(chunks.flatMap((chunk) => chunk.turns.flatMap((turn) => turn.segments))).toEqual(transcript)
  })
})

describe("moments", () => {
  it("add lines that say the same words as the search hits", () => {
    const transcript = ["for the dragon", "nothing here", "the dragon lifts its head", "dragons everywhere"].map((text, index) => ({ ...line(index * 5_000), text }))
    const hit = { startMs: 0, endMs: 900, transcriptExcerpt: "for the dragon", summary: null } as SearchHit
    expect(listMoments([hit], transcript, "dragon").map((moment) => moment.startMs)).toEqual([0, 10_000, 15_000])
    expect(listMoments([hit], transcript, "the dragon").map((moment) => moment.text)).toEqual(["for the dragon", "the dragon lifts its head"])
    expect(listMoments([], transcript)).toEqual([])
  })

  const items = [{ startMs: 1_000 }, { startMs: 5_000 }, { startMs: 9_000 }]

  it("finds the last started item", () => {
    expect([0, 1_000, 6_000, 99_000].map((ms) => lastStartedIndex(items, ms))).toEqual([-1, 0, 1, 2])
  })

  it("steps forward, back and around the ends", () => {
    expect(stepMoment(items, 0, 1)).toBe(1_000)
    expect(stepMoment(items, 9_500, 1)).toBe(1_000)
    expect(stepMoment(items, 5_200, -1)).toBe(1_000)
    expect(stepMoment(items, 8_000, -1)).toBe(5_000)
    expect(stepMoment(items, 0, -1)).toBe(9_000)
    expect(stepMoment([], 0, 1)).toBeNull()
  })
})

describe("clip ranges", () => {
  it("pushes the other edge instead of inverting the clip", () => {
    expect(moveEdge({ startMs: 1_000, endMs: 4_000 }, "start", 6_000, 10_000)).toEqual({ startMs: 6_000, endMs: 6_500 })
    expect(moveEdge({ startMs: 3_000, endMs: 4_000 }, "end", 1_000, 10_000)).toEqual({ startMs: 500, endMs: 1_000 })
  })

  it("never exceeds the export limit or the video", () => {
    const long = moveEdge({ startMs: 0, endMs: 1_000 }, "end", 5 * maxClipMs, 10 * maxClipMs)
    expect(long.endMs - long.startMs).toBe(maxClipMs)
    expect(moveEdge({ startMs: 0, endMs: 1_000 }, "end", 99_000, 10_000).endMs).toBe(10_000)
  })

  it("grows to include another line", () => {
    expect(includeLine(null, { startMs: 2_000, endMs: 3_000 }, 10_000)).toEqual({ startMs: 2_000, endMs: 3_000 })
    expect(includeLine({ startMs: 2_000, endMs: 3_000 }, { startMs: 5_000, endMs: 6_000 }, 10_000)).toEqual({ startMs: 2_000, endMs: 6_000 })
  })

  it("starts from the match or line under the playhead", () => {
    const detail = { transcript: [line(0), line(4_000)] } as MediaDetail
    const hit = { startMs: 10_000, endMs: 18_000, text: "x" }
    expect(suggestClip(detail, [hit], 12_000, 60_000)).toEqual({ startMs: 10_000, endMs: 18_000 })
    expect(suggestClip(detail, [], 4_500, 60_000)).toEqual({ startMs: 4_000, endMs: 34_000 })
    expect(suggestClip(detail, [], 59_900, 60_000)).toEqual({ startMs: 59_500, endMs: 60_000 })
  })
})
