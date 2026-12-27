import { describe, expect, it } from "vitest"
import { recordedAt } from "./recording-date.js"

const copied = new Date(2026, 11, 26, 9, 30).getTime()
const recorded = new Date(2025, 2, 1, 20).getTime()
const times = { birthtimeMs: copied, mtimeMs: recorded }

describe("recordedAt", () => {
  it.each([
    ["20261104 - Dragon Night with the Crew.mp4", new Date(2026, 10, 4)],
    ["2026-11-04 Dragon Night.mkv", new Date(2026, 10, 4)],
    ["2026_11_04.mp4", new Date(2026, 10, 4)],
    ["2026-11-04 20-15-33.mkv", new Date(2026, 10, 4, 20, 15, 33)],
    ["2026-11-04_20-15-33 Dragon Night.mkv", new Date(2026, 10, 4, 20, 15, 33)],
    ["20261104_201533.mp4", new Date(2026, 10, 4, 20, 15, 33)],
    ["20261104201533.mp4", new Date(2026, 10, 4, 20, 15, 33)],
    ["20240229 - Leap day.mp4", new Date(2024, 1, 29)]
  ])("reads the date in %s", (name, date) => {
    expect(new Date(recordedAt(name, times))).toEqual(date)
  })

  it("keeps the day when the numbers after it are not a time", () => {
    expect(new Date(recordedAt("20261104 991533.mp4", times))).toEqual(new Date(2026, 10, 4))
    expect(new Date(recordedAt("2026-11-04 1080p60.mp4", times))).toEqual(new Date(2026, 10, 4))
    expect(new Date(recordedAt("2026-11-04 1234567.mp4", times))).toEqual(new Date(2026, 10, 4))
  })

  it.each(["Dragon 20261104.mp4", "20260230 - Never.mp4", "20261304.mp4", "19891231.mp4", "202611045.mp4", "2026-1104.mp4", "clip.mp4"])(
    "uses the earlier file time for %s", (name) => {
      expect(recordedAt(name, times)).toBe(recorded)
      expect(recordedAt(name, { birthtimeMs: recorded, mtimeMs: copied })).toBe(recorded)
    }
  )

  it("ignores a file time that was never set", () => {
    expect(recordedAt("clip.mp4", { birthtimeMs: 0, mtimeMs: copied })).toBe(copied)
    expect(recordedAt("clip.mp4", { birthtimeMs: copied, mtimeMs: new Date(1980, 0, 1).getTime() })).toBe(copied)
  })
})
