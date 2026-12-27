import type { MediaAsset } from "@vod-search/contracts"
import { describe, expect, it } from "vitest"
import { arrangeLibrary, canOfferClip, countByFilter, libraryLayout, matchTitles, videoTitle } from "./library"

function media(id: string, patch: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id, sourceFolderId: "raids", displayName: `${id}.mp4`, relativePath: `${id}.mp4`, durationMs: 1, sizeBytes: 1, createdAtMs: 1,
    modifiedAtMs: 1, quickFingerprint: id, availability: "available", highestCompletedStage: "chunked", hasAudio: true, ...patch
  }
}

const library = [
  media("Episode 10", { createdAtMs: 3, durationMs: 50 }),
  media("Episode 2", { createdAtMs: 9, sourceFolderId: "streams", relativePath: "2026\\Episode 2.mp4" }),
  media("Lost", { availability: "missing", createdAtMs: 5 }),
  media("New", { highestCompletedStage: "probed", createdAtMs: 7 })
]

describe("library view", () => {
  it("prioritizes episode numbers without changing the underlying name", () => {
    expect(videoTitle("Series (Day 31 ).. The finale |")).toEqual({ title: "Series (Day 31 ).. The finale |", episode: "Day 31", name: "Series · The finale" })
    expect(videoTitle("News [Part 2]")).toMatchObject({ episode: "Part 2", name: "News" })
    expect(videoTitle("A day in town.mp4")).toEqual({ title: "A day in town", name: "A day in town", episode: null })
    expect(videoTitle("Session (Day 1] recap").episode).toBeNull()
  })

  it("defaults to compact transcripts and honors either saved layout", () => {
    const transcript = media("youtube:abcdefgHIJK")
    expect(libraryLayout([transcript], null)).toBe("list")
    expect(libraryLayout([transcript], "grid")).toBe("grid")
    expect(libraryLayout([transcript, ...library], null)).toBe("grid")
    expect(libraryLayout(library, "list")).toBe("list")
  })

  it("offers clips only for present local videos with a known duration", () => {
    expect(canOfferClip(media("local", { durationMs: 10_000 }))).toBe(true)
    expect(canOfferClip(media("youtube:abcdefgHIJK", { durationMs: 10_000 }))).toBe(false)
    expect(canOfferClip(media("local", { durationMs: null }))).toBe(false)
    expect(canOfferClip(media("local", { durationMs: 10_000, availability: "missing" }))).toBe(false)
  })

  it("sorts titles the way people count", () => {
    const names = arrangeLibrary(library, new Map(), { sort: "title", filter: "all", folderId: null }).map((item) => item.id)
    expect(names).toEqual(["Episode 2", "Episode 10", "Lost", "New"])
  })

  it("filters by folder and state", () => {
    expect(arrangeLibrary(library, new Map(), { sort: "newest", filter: "all", folderId: "streams" }).map((item) => item.id)).toEqual(["Episode 2"])
    expect(countByFilter(library, new Map())).toEqual({ all: 4, searchable: 2, working: 1, attention: 1 })
  })

  it("finds videos by every word in their name or folder", () => {
    expect(matchTitles(library, "2026 episode").map((item) => item.id)).toEqual(["Episode 2"])
    expect(matchTitles(library, "  ")).toEqual([])
  })

  it("does not take a file extension for part of a name", () => {
    expect(matchTitles(library, "mp4")).toEqual([])
  })

  it("looks for names only within the chosen dates", () => {
    expect(matchTitles(library, "episode", { createdAfterMs: 4 }).map((item) => item.id)).toEqual(["Episode 2"])
    expect(matchTitles(library, "episode", { createdBeforeMs: 3 }).map((item) => item.id)).toEqual(["Episode 10"])
  })
})
