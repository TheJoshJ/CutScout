import { expect, it } from "vitest"
import { threadCounts } from "./thread-counts.js"

it("leaves most of a processor free at the light speed, and half of it at the balanced one", () => {
  for (const cores of [8, 16, 32]) {
    expect(Math.max(...Object.values(threadCounts("low", cores)))).toBeLessThanOrEqual(2)
    expect(Math.max(...Object.values(threadCounts("normal", cores)))).toBeLessThanOrEqual(cores / 2)
  }
  expect(threadCounts("high", 16)).toEqual({ transcribe: 15, diarize: 4, embed: 0 })
  expect(threadCounts("normal", 32).transcribe).toBe(16)
  expect(threadCounts("high", 32).transcribe).toBe(16)
})

it("always leaves one thread to work with", () => {
  expect(threadCounts("low", 1)).toEqual({ transcribe: 1, diarize: 1, embed: 1 })
  expect(threadCounts("normal", 1)).toEqual({ transcribe: 1, diarize: 1, embed: 1 })
  expect(threadCounts("high", 1)).toEqual({ transcribe: 1, diarize: 1, embed: 0 })
})
