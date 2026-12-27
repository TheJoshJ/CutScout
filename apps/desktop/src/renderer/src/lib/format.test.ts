import { describe, expect, it } from "vitest"
import { dateRange, formatDuration } from "./format"

it("describes even a library of short clips", () => {
  expect(formatDuration(8300)).toBe("8 seconds")
  expect(formatDuration(60_000)).toBe("1 minute")
  expect(formatDuration(3_600_000)).toBe("1 hour")
})

describe("dateRange", () => {
  it("runs from the start of the first day to the end of the last", () => {
    expect(dateRange("2026-11-04", "2026-11-04")).toEqual({
      createdAfterMs: new Date(2026, 10, 4).getTime(),
      createdBeforeMs: new Date(2026, 10, 5).getTime() - 1
    })
  })

  it("leaves out dates that are empty or whose year is still being typed", () => {
    for (const partial of ["", "0002-01-01", "0020-01-01", "0202-01-01"]) expect(dateRange(partial, partial)).toEqual({})
  })
})
