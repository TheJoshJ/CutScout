import type { SpeakerReviewItem } from "@vod-search/contracts"
import { describe, expect, it } from "vitest"
import { mergeInbox, nextUnnamed, sampleRange, type InboxEntry } from "./inbox-model"

function voice(id: number, patch: Partial<SpeakerReviewItem> = {}): SpeakerReviewItem {
  return {
    id, mediaId: `m${id}`, diarizationLabel: "SPEAKER_00", profileId: null, displayName: "Speaker 1", speechMs: 1, turnCount: 1, firstStartMs: 0,
    suggestedProfileId: null, suggestionScore: null, mediaTitle: "a", relativePath: "a", mediaCreatedAtMs: 1, sampleStartMs: 0, sampleEndMs: 1, sampleText: null, ...patch
  }
}

const ids = (entries: InboxEntry[]): number[] => entries.map((entry) => entry.voice.id)

describe("mergeInbox", () => {
  it("keeps rows in place when suggestions reorder the queue", () => {
    const first = mergeInbox([], [voice(1), voice(2), voice(3)])
    const next = mergeInbox(first, [voice(3, { suggestedProfileId: "alex" }), voice(4), voice(1), voice(2)])
    expect(ids(next)).toEqual([1, 2, 3, 4])
    expect(next[2]!.voice.suggestedProfileId).toBe("alex")
  })

  it("keeps voices named here, and drops voices named or removed elsewhere", () => {
    const first = mergeInbox([], [voice(1), voice(2), voice(3)]).map((entry) => entry.voice.id === 2 ? { ...entry, profileId: "alex" } : entry)
    const next = mergeInbox(first, [voice(3)])
    expect(next.map((entry) => [entry.voice.id, entry.profileId])).toEqual([[2, "alex"], [3, null]])
  })

  it("asks again when a name was removed", () => {
    expect(mergeInbox([{ voice: voice(1), profileId: "alex" }], [voice(1)])[0]!.profileId).toBeNull()
  })
})

describe("nextUnnamed", () => {
  const entries: InboxEntry[] = [{ voice: voice(1), profileId: null }, { voice: voice(2), profileId: "a" }, { voice: voice(3), profileId: null }, { voice: voice(4), profileId: "a" }]

  it("goes down the list, then back to the first one left", () => {
    expect(nextUnnamed(entries, 1)).toBe(3)
    expect(nextUnnamed(entries, 3)).toBe(1)
    expect(nextUnnamed(entries, 4)).toBe(1)
  })

  it("stops when every voice has a name", () => {
    expect(nextUnnamed(entries.slice(0, 2), 1)).toBeNull()
  })
})

describe("sampleRange", () => {
  it("plays the sample, but not a whole monologue", () => {
    expect(sampleRange(voice(1, { sampleStartMs: 1_000, sampleEndMs: 4_000 }))).toEqual({ startMs: 1_000, endMs: 4_000 })
    expect(sampleRange(voice(1, { sampleStartMs: 1_000, sampleEndMs: 400_000 })).endMs).toBe(16_000)
  })
})
