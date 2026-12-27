import { describe, expect, it } from "vitest"
import { describeWindow, minuteToTime, timeToMinute } from "./schedule-model"

const at = (hours: number, minutes = 0): Date => new Date(2026, 6, 21, hours, minutes)
const overnight = { enabled: true, startMinute: 22 * 60, endMinute: 7 * 60 }

describe("schedule times", () => {
  it("round-trips every minute of the day", () => {
    for (let minute = 0; minute < 1_440; minute += 1) expect(timeToMinute(minuteToTime(minute))).toBe(minute)
  })

  it("does not read a half-typed time as midnight", () => {
    expect(timeToMinute("")).toBeNull()
    expect(timeToMinute("22")).toBeNull()
  })
})

describe("describeWindow", () => {
  it("says when closed work starts", () => {
    expect(describeWindow(overnight, at(12))).toMatch(/^Starts at 10:00/)
    expect(describeWindow({ enabled: true, startMinute: 8 * 60, endMinute: 9 * 60 }, at(12))).toMatch(/^Starts tomorrow at 8:00/)
  })

  it("says how long open work may start, on both sides of midnight", () => {
    expect(describeWindow(overnight, at(23))).toMatch(/^Can run now, until 7:00/)
    expect(describeWindow(overnight, at(3))).toMatch(/^Can run now, until 7:00/)
  })

  it("explains windows that never close", () => {
    expect(describeWindow({ ...overnight, enabled: false }, at(12))).toBeNull()
    expect(describeWindow({ enabled: true, startMinute: 60, endMinute: 60 }, at(12))).toContain("any time")
  })
})
