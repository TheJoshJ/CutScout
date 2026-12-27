import { describe, expect, it } from "vitest"
import {
  shortFormCaptionLook,
  shortFormCaptionStyleSchema,
  shortFormCaptionWords,
  shortFormLineDirection,
  shortFormPanels,
  shortFormProjectSchema,
  shortFormWordStarts,
  shownShortFormCaptions
} from "./short-form.js"

const layout = {
  mode: "split" as const,
  contentRect: { x: 0, y: 0, width: 1, height: 1 },
  faceRect: { x: 0.68, y: 0, width: 0.32, height: 0.42 },
  contentFraction: 0.64,
  faceFirst: false
}

const validProject = {
  mediaId: "media-1",
  title: "Trim test",
  contextStartMs: 10_000,
  contextEndMs: 130_000,
  startMs: 25_000,
  endMs: 70_000,
  layout,
  captionStyle: {
    enabled: true,
    preset: "impact" as const,
    fontSize: 78,
    positionY: 0.6,
    textColor: "#ffffff",
    highlightColor: "#a3ff12",
    uppercase: true
  },
  captions: []
}

function caption(id: string, startMs: number, endMs: number, text = id) {
  return { id, startMs, endMs, text }
}

describe("shortFormProjectSchema", () => {
  it("accepts final in and out points inside a wider source context", () => {
    expect(shortFormProjectSchema.safeParse(validProject).success).toBe(true)
  })

  it("rejects final trim points outside the recoverable source context", () => {
    const result = shortFormProjectSchema.safeParse({ ...validProject, startMs: 5_000 })
    expect(result.success).toBe(false)
    if (!result.success) expect(result.error.issues[0]?.message).toContain("source context")
  })

  it("reads projects saved before there was a choice of layout as split", () => {
    const { mode: _mode, ...oldLayout } = layout
    expect(shortFormProjectSchema.parse({ ...validProject, layout: oldLayout }).layout.mode).toBe("split")
  })

  it("accepts a caption whose text has been cleared", () => {
    expect(shortFormProjectSchema.safeParse({ ...validProject, captions: [caption("a", 30_000, 31_000, " ")] }).success).toBe(true)
  })
})

describe("shortFormPanels", () => {
  it("gives the whole frame to a single picture", () => {
    expect(shortFormPanels({ ...layout, mode: "single" })).toEqual([{ source: "contentRect", y: 0, height: 1920 }])
  })

  it("fills the frame with two even heights in the chosen order", () => {
    expect(shortFormPanels(layout)).toEqual([
      { source: "contentRect", y: 0, height: 1228 },
      { source: "faceRect", y: 1228, height: 692 }
    ])
    expect(shortFormPanels({ ...layout, faceFirst: true })).toEqual([
      { source: "faceRect", y: 0, height: 692 },
      { source: "contentRect", y: 692, height: 1228 }
    ])
  })
})

describe("shownShortFormCaptions", () => {
  it("skips blank captions, orders the rest and never shows two at once", () => {
    const shown = shownShortFormCaptions([
      caption("later", 3_000, 5_000),
      caption("blank", 1_500, 2_000, "  "),
      caption("first", 1_000, 4_000),
      caption("hidden", 3_000, 3_500)
    ])
    expect(shown.map(({ id, startMs, endMs }) => [id, startMs, endMs])).toEqual([
      ["first", 1_000, 3_000],
      ["hidden", 3_000, 3_500]
    ])
  })
})

describe("caption words", () => {
  it("applies capitals and ignores extra spaces", () => {
    const style = shortFormCaptionStyleSchema.parse(validProject.captionStyle)
    expect(shortFormCaptionWords(caption("a", 0, 1, " don’t  stop "), style)).toEqual(["DON’T", "STOP"])
    expect(shortFormCaptionWords(caption("a", 0, 1, "don’t stop"), { ...style, uppercase: false })).toEqual(["don’t", "stop"])
  })

  it("reads each caption from the side of its first letter", () => {
    expect(shortFormLineDirection(["This", "is", "huge"])).toBeNull()
    expect(shortFormLineDirection(["مرحبا", "بكم"])).toBe("rtl")
    expect(shortFormLineDirection(["2026:", "שלום", "Minecraft"])).toBe("rtl")
    expect(shortFormLineDirection(["Welcome", "مرحبا"])).toBe("ltr")
  })

  it("sets right-to-left captions in one color and in a font that has their letters", () => {
    const style = shortFormCaptionStyleSchema.parse(validProject.captionStyle)
    expect(shortFormCaptionLook(["This", "is"], style)).toMatchObject({ font: "Arial Black", followsSpeech: true })
    expect(shortFormCaptionLook(["مرحبا", "بكم"], style)).toMatchObject({ font: "Segoe UI", followsSpeech: false, outline: 0.09 })
  })

  it("starts each word after a share of the time that matches its length", () => {
    expect(shortFormWordStarts(["This", "is", "huge!!"], { startMs: 1_000, endMs: 2_000 })).toEqual([1_000, 1_400, 1_600])
  })
})
