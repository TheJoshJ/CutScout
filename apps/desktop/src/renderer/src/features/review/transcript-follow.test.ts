import { describe, expect, it } from "vitest"
import { getTranscriptFollowScrollTop } from "./transcript-follow"

describe("getTranscriptFollowScrollTop", () => {
  it("does not scroll when the active row is in the reading band", () => {
    expect(getTranscriptFollowScrollTop({
      containerTop: 100,
      containerHeight: 600,
      rowTop: 300,
      rowHeight: 40,
      scrollTop: 800
    })).toBeNull()
  })

  it("brings a row below the reading band up to the preferred position", () => {
    expect(getTranscriptFollowScrollTop({
      containerTop: 100,
      containerHeight: 600,
      rowTop: 650,
      rowHeight: 40,
      scrollTop: 800
    })).toBe(1160)
  })

  it("never returns a negative scroll position for a row above the reading band", () => {
    expect(getTranscriptFollowScrollTop({
      containerTop: 100,
      containerHeight: 600,
      rowTop: 90,
      rowHeight: 40,
      scrollTop: 10
    })).toBe(0)
  })
})
