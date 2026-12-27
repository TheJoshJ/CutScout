import { describe, expect, it } from "vitest"
import { analyzeTextMatch, findTimedTexts, isCoherentTextMatch, type TimedText } from "./relevance.js"

describe("analyzeTextMatch", () => {
  it("matches a full query against a close ASR compound", () => {
    const match = analyzeTextMatch("Dude, 500k and Bando's Robleggs.", "bandos legs")
    expect(match).toMatchObject({ full: true, exactPhrase: false, minimumWindow: 2 })
  })

  it("does not combine terms from separate fields", () => {
    expect(analyzeTextMatch("My rune plate legs are stronger.", "bandos legs").full).toBe(false)
    expect(analyzeTextMatch("The account is ready for Bandos.", "bandos legs").full).toBe(false)
  })

  it("does not treat terms far apart in a long passage as one coherent match", () => {
    const match = analyzeTextMatch(`Bandos ${"unrelated ".repeat(30)} legs`, "bandos legs")
    expect(match.full).toBe(true)
    expect(isCoherentTextMatch(match)).toBe(false)
  })

  it.each(["Mike", "Sam", "that crazy", "you know what"])("finds %s where it is said with 's", (query) => {
    const text = "Mike's house, Sam’s dog, that's crazy, you know what's funny"
    expect(isCoherentTextMatch(analyzeTextMatch(text, query))).toBe(true)
  })

  it("does not take is for i", () => {
    expect(analyzeTextMatch("This is it.", "i").full).toBe(false)
  })

  it("does not fuzzy-match short ordinary words such as lets to legs", () => {
    expect(analyzeTextMatch("Bandos lets us enter.", "bandos legs").full).toBe(false)
  })

  it("recognizes a phrase that contains small words", () => {
    expect(analyzeTextMatch("My death to Kalphite King.", "death to kalphite king").exactPhrase).toBe(true)
    expect(analyzeTextMatch("Death by the Kalphite King.", "death to kalphite king").exactPhrase).toBe(false)
  })

  it("matches a query made only of small words", () => {
    expect(analyzeTextMatch("It goes on and on.", "on and on")).toMatchObject({ full: true, exactPhrase: true })
  })

  it("ignores accents, like the full-text index", () => {
    expect(analyzeTextMatch("Pokémon at the café", "pokemon cafe").full).toBe(true)
  })

  it("recognizes an exact normalized phrase", () => {
    expect(analyzeTextMatch("A Bandos legs drop appears.", "bandos legs"))
      .toMatchObject({ full: true, exactPhrase: true, minimumWindow: 2 })
  })
})

describe("findTimedTexts", () => {
  const findBest = (lines: TimedText[], query: string) => findTimedTexts(lines, query, 15_000)[0]

  it("selects the precise transcript line that satisfies the whole query", () => {
    const result = findBest([
      { startMs: 1_000, endMs: 2_000, text: "We are heading to Bandos." },
      { startMs: 50_020, endMs: 54_000, text: "Dude, 500k and Bando's Robleggs." }
    ], "bandos legs")
    expect(result).toEqual({ startMs: 50_020, endMs: 54_000, text: "Dude, 500k and Bando's Robleggs.", complete: true, said: false })
  })

  it("joins neighbouring lines when a phrase runs across them", () => {
    const lines = ["the king is up", "that was my", "death to", "Kalphite King", "easy death"]
      .map((text, index) => ({ startMs: index * 1_000, endMs: (index + 1) * 1_000, text }))
    expect(findBest(lines, "death to Kalphite King"))
      .toEqual({ startMs: 2_000, endMs: 4_000, text: "death to Kalphite King", complete: true, said: true })
  })

  it("prefers the spoken phrase over the same words in another order", () => {
    const lines = ["again the boss", "try the boss again"].map((text, index) => ({ startMs: index * 1_000, endMs: (index + 1) * 1_000, text }))
    expect(findBest(lines, "boss again")?.startMs).toBe(1_000)
  })

  it("falls back to the line that covers most of the query", () => {
    const lines = ["a king appears", `the kalphite king ${"filler ".repeat(20)}`, "my death"]
      .map((text, index) => ({ startMs: index * 1_000, endMs: (index + 1) * 1_000, text }))
    expect(findBest(lines, "death to Kalphite King")).toMatchObject({ startMs: 1_000, endMs: 2_000, complete: false })
  })

  it("does not guess from a small part of the query", () => {
    expect(findBest([{ startMs: 0, endMs: 1_000, text: "a king appears" }], "death to Kalphite King")).toBeUndefined()
  })

  it("lists similar words, which may be misheard, after those that say the word itself", () => {
    const at = (texts: string[], query: string) => findTimedTexts(texts.map((text, index) => ({ startMs: index * 60_000, endMs: index * 60_000 + 1_000, text })), query, 15_000).map((moment) => [moment.text, moment.said])
    expect(at(["that is right", "turn on the light", "lights out"], "light")).toEqual([["turn on the light", true], ["lights out", true], ["that is right", false]])
    expect(at(["that is right"], "light")).toEqual([["that is right", false]])
  })

  it.each([
    ["fight", ["fights", "fighting"], ["fright", "fighters"]],
    ["die", ["died", "dies"], ["diet", "dice"]],
    ["light", ["lights", "lighted"], ["lightning", "right"]],
    ["hop", ["hops", "hopped", "hopping"], ["hope", "hopes", "hoping"]],
    ["tim", ["tims"], ["time", "times", "timed", "timing"]],
    ["begin", ["begins", "beginning"], ["began"]],
    ["visit", ["visited", "visiting"], ["visible"]],
    ["quit", ["quits", "quitting"], ["quite", "quiet"]],
    ["equip", ["equipped", "equipping"], ["equity"]],
    ["break", ["breaks", "breaking"], ["bread"]],
    ["broke", ["broken"], ["broker"]],
    ["office", ["offices"], ["officer"]],
    ["plane", ["planes"], ["planet"]],
    ["new", [], ["news"]],
    ["news", [], ["new"]],
    ["do", [], ["does", "dog"]],
    ["boss", ["bosses"], ["bossy"]],
    ["dogs", ["dog"], ["dig", "do"]],
    ["boxes", ["box"], ["boxer"]],
    ["times", ["time"], ["tim"]],
    ["dragons", ["dragon"], ["drag", "wagons"]],
    ["heroes", ["hero"], ["heron"]],
    ["start", ["starts", "started"], ["star", "smart"]],
    ["though", [], ["thought"]],
    ["she", [], ["shed"]],
    ["str", [], ["string"]],
    ["drache", ["drachen"], ["drachme"]]
  ])("counts %s with a normal ending as the word itself", (query, same, others) => {
    for (const word of same) expect(analyzeTextMatch(`they ${word} now`, query).said, word).toBe(true)
    for (const word of others) expect(analyzeTextMatch(`they ${word} now`, query).said, word).toBe(false)
  })

  it("does not take his for hi", () => {
    expect(analyzeTextMatch("that was his", "hi").matchedTermCount).toBe(0)
    expect(analyzeTextMatch("Al's house", "al").matchedTermCount).toBe(1)
  })

  it("finds every separate moment, best first", () => {
    const lines = ["the dragon king appears", "nothing here", "a king, then a dragon", "the king dragon again", "nothing", "my dragon", "is this a dragon king"]
      .map((text, index) => ({ startMs: index * 10_000, endMs: (index + 1) * 10_000, text }))
    expect(findTimedTexts(lines, "dragon king", 15_000).map((moment) => moment.startMs)).toEqual([0, 60_000, 30_000])
  })
})
