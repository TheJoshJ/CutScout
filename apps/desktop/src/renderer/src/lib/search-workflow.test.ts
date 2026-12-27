import { describe, expect, it } from "vitest"
import type { SearchHit } from "@vod-search/contracts"
import { matchLabel, momentHeading } from "./search-presentation.js"
import { cleanMediaTitle, groupByVideo, organizeSearchHits, sayEveryWord, splitQueryMatches } from "./search-workflow.js"

describe("search workflow presentation", () => {
  it("keeps room for other videos and leaves all lower-ranked results available", () => {
    const hits = Array.from({ length: 55 }, (_, i) => hit("video-" + Math.floor(i / 20), i * 30_000, 24, ["semantic"]))
    const result = organizeSearchHits(hits, library)
    expect(result.groups.map((group) => group.hits.length)).toEqual([4, 4, 2])
    expect(result.weaker).toHaveLength(45)
    expect(groupByVideo(result.weaker.slice(0, 5))[0]?.hits).toEqual(hits.slice(4, 9))
    expect(new Set([...result.groups.flatMap((group) => group.hits), ...result.weaker])).toEqual(new Set(hits))
  })

  it("keeps strong results and hides low-confidence noise by default", () => {
    const hits = [hit("video-1", 0, 80), hit("video-1", 120_000, 60), hit("video-2", 0, 20)]
    expect(organizeSearchHits(hits, library)).toMatchObject({ outcome: "found", shownCount: 2, weaker: { length: 1 }, groups: [{ mediaId: "video-1" }] })
    expect(organizeSearchHits(hits, library).weaker).toEqual([hits[2]])
    expect(organizeSearchHits([], library)).toEqual({ outcome: "none", groups: [], shownCount: 0, weaker: [] })
  })

  it("lists every strong hit, however many there are and however close together", () => {
    const hits = Array.from({ length: 30 }, (_, index) => hit("video-1", index * 20_000, 70))
    const organized = organizeSearchHits(hits, library)
    expect(organized.groups[0]!.hits).toHaveLength(30)
    expect(organized.weaker).toHaveLength(0)
  })

  // Scores from the real app: "zebra crossing", "asdfgh" and a rephrased line in a library of 6 passages.
  it("does not count unrelated lines as moments when nobody says the words", () => {
    for (const scores of [[15.2, 14.2], [14.4, 12.8]]) {
      const noise = scores.map((score, index) => hit(`video-${index}`, 0, score, ["semantic"]))
      expect(organizeSearchHits(noise, { mode: "hybrid", passages: 6 })).toMatchObject({ outcome: "none", shownCount: 0, weaker: { length: 2 } })
      expect(organizeSearchHits(noise, { mode: "hybrid", passages: 6 }).weaker).toEqual(noise)
    }
  })

  it("leads with related answers and labels semantic evidence even with partial word overlap", () => {
    const hits = [hit("day-31", 8204479, 23, ["semantic"]), hit("day-31", 0, 12, ["semantic"])]
    expect(momentHeading(organizeSearchHits(hits, library))).toBe("1 related moment")
    expect(momentHeading(organizeSearchHits([...hits, hit("day-32", 0, 22, ["semantic"])], library))).toBe("2 related moments")
    expect(momentHeading(organizeSearchHits(hits.slice(1), library))).toBe("No close matches")
    expect(momentHeading(organizeSearchHits([hit("video", 0, 60)], library))).toBe("1 moment")
    expect(matchLabel(["semantic"])).toBe("Similar meaning")
    expect(matchLabel(["transcript", "semantic"])).toBeNull()
    expect(matchLabel(["tag", "semantic"])).toBe("Summary or tags")
  })

  it("offers lines close in meaning without calling them matches", () => {
    const hits = [hit("video-1", 0, 21.1, ["semantic"]), hit("video-2", 0, 12.9, ["semantic"])]
    expect(organizeSearchHits(hits, { mode: "hybrid", passages: 6 })).toMatchObject({ outcome: "related", shownCount: 1, weaker: { length: 1 } })
  })

  it("expects more of a line by meaning alone the larger the library is", () => {
    const hits = [hit("video-1", 0, 18.5, ["semantic"])]
    expect(organizeSearchHits(hits, { mode: "hybrid", passages: 6 }).outcome).toBe("related")
    expect(organizeSearchHits(hits, { mode: "hybrid", passages: 2_000 }).outcome).toBe("none")
  })

  it("leaves unrelated lines out of results that have the words", () => {
    const hits = [hit("video-1", 0, 34, ["tag", "semantic"]), hit("video-2", 0, 16, ["semantic"]), hit("video-3", 0, 24, ["semantic"])]
    const organized = organizeSearchHits(hits, library)
    expect(organized).toMatchObject({ outcome: "found", weaker: { length: 1 } })
    expect(organized.groups.map((group) => group.mediaId)).toEqual(["video-1", "video-3"])
  })

  it("counts similar words only when nobody says the words themselves", () => {
    const similar = [hit("video-1", 0, 60, ["similar"]), hit("video-2", 0, 50, ["similar", "semantic"])]
    expect(organizeSearchHits(similar, library)).toMatchObject({ outcome: "found", shownCount: 2, weaker: { length: 0 } })
    expect(organizeSearchHits([hit("video-3", 0, 70), ...similar], library)).toMatchObject({ outcome: "found", shownCount: 2, weaker: { length: 1 }, groups: [{ mediaId: "video-3" }, { mediaId: "video-2" }] })
    expect(organizeSearchHits([hit("video-3", 0, 70), hit("video-2", 0, 15, ["similar", "semantic"])], library)).toMatchObject({ shownCount: 1, weaker: { length: 1 } })
  })

  it("counts lines close in meaning when that is what was asked for", () => {
    const passages = 6
    // The same distances as above, on the scale of this mode.
    expect(organizeSearchHits([hit("video-1", 0, 39.2, ["semantic"]), hit("video-1", 60_000, 24, ["semantic"])], { mode: "semantic", passages })).toMatchObject({ outcome: "found", shownCount: 1, weaker: { length: 1 } })
    expect(organizeSearchHits([hit("video-1", 0, 28.2, ["semantic"])], { mode: "semantic", passages })).toMatchObject({ outcome: "none", weaker: { length: 1 } })
  })

  it("finds lines that say every searched word", () => {
    const matches = sayEveryWord("dragon shield")
    expect(matches("The dragon ignored my shield.")).toBe(true)
    expect(matches("The dragon is down!")).toBe(false)
    expect(sayEveryWord("dragons")("The dragon is down!")).toBe(true)
    expect(sayEveryWord("?")("Anything")).toBe(false)
  })

  it("cleans capture metadata from display titles", () => {
    expect(cleanMediaTitle("20260716 - Risking It All [JpLuluW2KPk].mp4")).toBe("Risking It All")
  })

  it("highlights exact and lightly fuzzy query terms", () => {
    const parts = splitQueryMatches("Dude, 500k and Bando's Robleggs.", "bandos legs")
    expect(parts.filter((part) => part.match).map((part) => part.text)).toEqual(["Bando's Robleggs"])
  })

  it("highlights the singular of a searched plural", () => {
    const marked = (text: string, query: string) => splitQueryMatches(text, query).filter((part) => part.match).map((part) => part.text)
    expect(marked("My dog sat in a box with Tim.", "dogs")).toEqual(["dog"])
    expect(marked("My dog sat in a box with Tim.", "boxes")).toEqual(["box"])
    expect(marked("My dog sat in a box with Tim.", "times")).toEqual([])
  })

  it("does not mistake common endings for the searched word", () => {
    const parts = splitQueryMatches("They keep discussing the timing while the Kalphite King is speaking.", "kalphite king")
    expect(parts.filter((part) => part.match).map((part) => part.text)).toEqual(["Kalphite King"])
  })
})

const library = { mode: "hybrid", passages: 1_000 } as const

function hit(mediaId: string, startMs: number, score: number, matchReasons: SearchHit["matchReasons"] = ["transcript", "semantic"]): SearchHit {
  return {
    mediaId,
    title: "20260716 - Sample video [abcdefghijk].mp4",
    relativePath: "Sample video.mp4",
    createdAtMs: 1,
    startMs,
    endMs: startMs + 30_000,
    transcriptExcerpt: "sample",
    summary: "sample",
    entities: [],
    events: [],
    availability: "available",
    matchReasons,
    score,
    scoreBreakdown: { semantic: score, lexical: 0, transcript: 0, summary: 0, metadata: 0 }
  }
}
