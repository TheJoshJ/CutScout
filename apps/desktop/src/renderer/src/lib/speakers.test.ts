import type { SpeakerProfile } from "@vod-search/contracts"
import { describe, expect, it } from "vitest"
import { matchProfiles } from "./speakers"

function person(name: string, sampleCount = 1): SpeakerProfile {
  return { id: name, name, sampleCount, createdAtMs: 0, updatedAtMs: 0 }
}

describe("matchProfiles", () => {
  const people = [person("Sally", 9), person("Alex"), person("Mary Alba", 4)]
  const names = (typed: string, suggestedId?: string): string[] => matchProfiles(people, typed, suggestedId).profiles.map((profile) => profile.name)

  it("puts names with a word that starts as typed first", () => {
    expect(names("al")).toEqual(["Mary Alba", "Alex", "Sally"])
    expect(matchProfiles(people, "al").startsWord).toBe(true)
  })

  it("tells when a name only contains what was typed", () => {
    expect(matchProfiles(people, "lly")).toMatchObject({ profiles: [{ name: "Sally" }], startsWord: false })
  })

  it("starts with the voice that sounds similar, then with the most heard", () => {
    expect(names("", "Alex")).toEqual(["Alex", "Sally", "Mary Alba"])
  })
})
