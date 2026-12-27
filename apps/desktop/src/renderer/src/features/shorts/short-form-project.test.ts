import { describe, expect, it } from "vitest"
import { shortFormProjectSchema, type MediaDetail, type ShortFormLayout, type TranscriptSegment } from "@vod-search/contracts"
import { wrapWords } from "./short-form-canvas.js"
import {
  buildShortFormCaptionCues,
  canTrimTo,
  changeLayout,
  coverSourceRect,
  createShortFormProject,
  cropAspect,
  moveCrop,
  resizeCrop,
  trimShort,
  visibleCrop
} from "./short-form-project.js"

const wide = 16 / 9

function line(id: number, startMs: number, endMs: number, text: string): TranscriptSegment {
  return { id, mediaId: "media-1", startMs, endMs, text, source: "whisper", confidence: null, mediaSpeakerId: null }
}

function detail(displayName: string, durationMs: number, transcript: TranscriptSegment[] = []): MediaDetail {
  return { media: { id: "media-1", displayName, durationMs }, transcript } as unknown as MediaDetail
}

describe("createShortFormProject", () => {
  it("keeps 30 seconds on each side, with captions for all of it", () => {
    const project = createShortFormProject(detail("Stream.mp4", 600_000, [line(1, 75_000, 76_000, "before"), line(2, 145_000, 146_000, "after"), line(3, 200_000, 201_000, "far")]), 100_000, 120_000)
    expect([project.contextStartMs, project.startMs, project.endMs, project.contextEndMs]).toEqual([70_000, 100_000, 120_000, 150_000])
    expect(project.captions.map((cue) => cue.text)).toEqual(["before", "after"])
    expect(project.layout.mode).toBe("single")
  })

  it("stops at the ends of the recording", () => {
    const project = createShortFormProject(detail("Stream.mp4", 50_000), 10_000, 60_000)
    expect([project.contextStartMs, project.endMs, project.contextEndMs]).toEqual([0, 50_000, 50_000])
  })

  it.each([
    ["a file name longer than a title may be", "x".repeat(240), 10_000, 20_000],
    ["a clip as long as a short may be", "Stream.mp4", 0, 30 * 60_000],
    ["a clip longer than a short may be", "Stream.mp4", 1_000_000, 9_000_000]
  ])("makes a valid project from %s", (_case, name, startMs, endMs) => {
    expect(shortFormProjectSchema.safeParse(createShortFormProject(detail(name, 10_000_000), startMs, endMs)).error).toBeUndefined()
  })
})

describe("buildShortFormCaptionCues", () => {
  it("groups lines into phrases of a few words, timed by their length", () => {
    const cues = buildShortFormCaptionCues([line(9, 1_000, 5_000, "one two three four five six seven")], 0, 9_000)
    expect(cues.map((cue) => cue.text)).toEqual(["one two three four", "five six seven"])
    expect(cues[0]?.startMs).toBe(1_000)
    expect(cues[0]?.endMs).toBe(cues[1]?.startMs)
    expect(cues[1]?.endMs).toBe(5_000)
  })

  it("keeps the timing of a line that began before the footage, and drops what was said earlier", () => {
    const whole = buildShortFormCaptionCues([line(9, 0, 4_000, "aaaa bbbb cccc dddd eeee ffff gggg hhhh")], 0, 4_000)
    const cut = buildShortFormCaptionCues([line(9, 0, 4_000, "aaaa bbbb cccc dddd eeee ffff gggg hhhh")], 2_500, 4_000)
    expect(whole.map((cue) => cue.startMs)).toEqual([0, 2_000])
    expect(cut).toEqual([{ ...whole[1], startMs: 2_500 }])
  })

  it("splits a long line without spaces into phrases that fit", () => {
    const text = "字".repeat(260)
    const project = createShortFormProject(detail("Stream.mp4", 60_000, [line(9, 0, 20_000, text)]), 0, 20_000)
    expect(shortFormProjectSchema.safeParse(project).error).toBeUndefined()
    expect(project.captions).toHaveLength(6)
    expect(project.captions.map((cue) => cue.text.replaceAll(" ", "")).join("")).toBe(text)
    expect(project.captions.at(-1)!.endMs).toBe(20_000)
  })

  it("keeps a full stop or comma with the words before it", () => {
    const text = "今天我们要讨论的是如何在长时间录制之前做好准备工作，这样你就不会在直播过程中遇到任何意外的问题或者麻烦。"
    const pieces = buildShortFormCaptionCues([line(1, 0, 9_000, text)], 0, 9_000).flatMap((cue) => cue.text.split(" "))
    expect(pieces.join("")).toBe(text)
    for (const piece of pieces) {
      expect(piece.length).toBeLessThanOrEqual(14)
      expect(piece).not.toMatch(/^[，。]/u)
    }
  })

  it("does not cut Thai between a letter and its marks", () => {
    const text = "วันนี้เราจะมาคุยกันเรื่องการเตรียมตัวก่อนบันทึกวิดีโอที่ยาวนานและสิ่งที่ต้องตรวจสอบ"
    const pieces = buildShortFormCaptionCues([line(1, 0, 9_000, text)], 0, 9_000).flatMap((cue) => cue.text.split(" "))
    expect(pieces.join("")).toBe(text)
    expect(pieces.length).toBeGreaterThan(5)
    for (const piece of pieces) {
      expect(piece.length).toBeLessThanOrEqual(12)
      expect(piece).not.toMatch(/^\p{M}/u)
    }
  })

  it("joins lines spoken at the same time and ends others where the next begins", () => {
    const cues = buildShortFormCaptionCues([line(1, 0, 3_000, "hello there"), line(2, 200, 3_000, "hi"), line(3, 2_000, 4_000, "bye")], 0, 9_000)
    expect(cues.map(({ text, startMs, endMs }) => [text, startMs, endMs])).toEqual([["hello there hi", 0, 2_000], ["bye", 2_000, 4_000]])
  })
})

describe("trimShort", () => {
  const project = createShortFormProject(detail("Stream.mp4", 600_000), 100_000, 120_000)

  it("extends either end into the spare footage and no further", () => {
    expect(trimShort(project, "end", 140_000)).toEqual({ startMs: 100_000, endMs: 140_000 })
    expect(trimShort(project, "end", 500_000).endMs).toBe(150_000)
    expect(trimShort(project, "start", 0).startMs).toBe(70_000)
  })

  it("leaves half a second at least", () => {
    expect(trimShort(project, "start", 130_000)).toEqual({ startMs: 119_500, endMs: 120_000 })
    expect(trimShort(project, "end", 90_000)).toEqual({ startMs: 100_000, endMs: 100_500 })
  })
})

describe("canTrimTo", () => {
  const project = createShortFormProject(detail("Stream.mp4", 600_000), 100_000, 120_000)

  it("allows any point the other end leaves room for", () => {
    expect([70_000, 119_500].map((ms) => canTrimTo(project, "start", ms))).toEqual([true, true])
    expect([100_500, 150_000].map((ms) => canTrimTo(project, "end", ms))).toEqual([true, true])
  })

  it("refuses points past the other end, where the short would jump to half a second", () => {
    expect([119_501, 130_000].map((ms) => canTrimTo(project, "start", ms))).toEqual([false, false])
    expect([90_000, 100_499].map((ms) => canTrimTo(project, "end", ms))).toEqual([false, false])
  })
})

describe("crops", () => {
  const single: ShortFormLayout = createShortFormProject(detail("Stream.mp4", 600_000), 0, 10_000).layout

  it("shows the middle of the picture for a new short", () => {
    const shown = visibleCrop(single.contentRect, cropAspect(single, "contentRect", wide))
    expect(shown.height).toBe(1)
    expect(shown.width).toBeCloseTo(81 / 256)
    expect(shown.x).toBeCloseTo((1 - 81 / 256) / 2)
  })

  it("stops at the edges of the picture", () => {
    expect(moveCrop({ x: 0.5, y: 0.2, width: 0.4, height: 0.5 }, 0.9, -0.9)).toEqual({ x: 0.6, y: 0, width: 0.4, height: 0.5 })
  })

  it("resizes around the opposite corner and keeps the panel's shape", () => {
    const rect = { x: 0.2, y: 0.2, width: 0.2, height: 0.4 }
    const resized = resizeCrop(rect, 0.6, 0.5, { x: 0, y: 0 })
    expect(resized.x).toBeCloseTo(0.2)
    expect(resized.y).toBeCloseTo(0.2)
    expect(resized.width / resized.height).toBeCloseTo(0.5)
    expect(resizeCrop(rect, 5, 0.5).height).toBe(1)
    expect(resizeCrop(rect, 0, 0.5).width).toBeCloseTo(0.08)
  })

  it("gives every crop the shape of its panel when the layout changes, and keeps a corner camera in its corner", () => {
    const split = changeLayout(single, { mode: "split" }, wide)
    for (const source of ["contentRect", "faceRect"] as const) {
      expect(split[source].width / split[source].height).toBeCloseTo(cropAspect(split, source, wide))
    }
    expect(split.faceRect.x + split.faceRect.width).toBeCloseTo(1)
    expect(split.faceRect.y).toBeCloseTo(0)
  })

  it("fills a panel without stretching", () => {
    const { sx, sw, sh } = coverSourceRect({ x: 0, y: 0, width: 1, height: 1 }, 1920, 1080, 1080, 1200)
    expect(sw / sh).toBeCloseTo(0.9)
    expect(sh).toBe(1080)
    expect(sx).toBeGreaterThan(0)
  })
})

describe("wrapWords", () => {
  // Every word is 10 wide and every space 1.
  const widthOf = (first: number, end: number): number => (end - first) * 11 - 1

  it("keeps a caption that fits on one line", () => {
    expect(wrapWords(3, widthOf, 33)).toEqual([0])
    // libass breaks at the limit itself.
    expect(wrapWords(3, widthOf, 32)).toEqual([0, 2])
  })

  it("evens out the lines of one that does not", () => {
    expect(wrapWords(4, widthOf, 32)).toEqual([0, 2])
  })

  it("gives a word wider than the frame its own line", () => {
    expect(wrapWords(2, widthOf, 5)).toEqual([0, 1])
  })
})
