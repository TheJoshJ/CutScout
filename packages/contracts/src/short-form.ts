import { z } from "zod"

export const normalizedVideoRectSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().min(0.08).max(1),
  height: z.number().min(0.08).max(1)
}).superRefine((rect, context) => {
  if (rect.x + rect.width > 1.000_001) {
    context.addIssue({ code: "custom", message: "Crop extends past the right edge", path: ["width"] })
  }
  if (rect.y + rect.height > 1.000_001) {
    context.addIssue({ code: "custom", message: "Crop extends past the bottom edge", path: ["height"] })
  }
})

export type NormalizedVideoRect = z.infer<typeof normalizedVideoRectSchema>

export const shortFormLayoutSchema = z.object({
  /** "single" fills the frame with contentRect; "split" stacks it with faceRect. */
  mode: z.enum(["single", "split"]).default("split"),
  contentRect: normalizedVideoRectSchema,
  faceRect: normalizedVideoRectSchema,
  contentFraction: z.number().min(0.4).max(0.82),
  faceFirst: z.boolean()
})

export type ShortFormLayout = z.infer<typeof shortFormLayoutSchema>

export const shortFormCaptionPresetSchema = z.enum(["impact", "clean", "minimal"])
export type ShortFormCaptionPreset = z.infer<typeof shortFormCaptionPresetSchema>

export const shortFormCaptionStyleSchema = z.object({
  enabled: z.boolean(),
  preset: shortFormCaptionPresetSchema,
  fontSize: z.number().int().min(36).max(140),
  positionY: z.number().min(0.12).max(0.9),
  textColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  highlightColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  uppercase: z.boolean()
})

export type ShortFormCaptionStyle = z.infer<typeof shortFormCaptionStyleSchema>

export const shortFormCaptionCueSchema = z.object({
  id: z.string().min(1),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive(),
  /** A blank caption is not shown. */
  text: z.string().trim().max(240),
  /** How the preview laid this caption out, so the export breaks lines in the same places. Only set for exporting. */
  fit: z.object({
    scale: z.number().positive().max(1),
    /** Index of the first word on each line. */
    lineStarts: z.array(z.number().int().nonnegative()).min(1)
  }).optional()
}).refine((cue) => cue.endMs > cue.startMs, {
  message: "Caption end must follow its start",
  path: ["endMs"]
})

export type ShortFormCaptionCue = z.infer<typeof shortFormCaptionCueSchema>

export const maxShortFormTitleLength = 160
export const maxShortFormMs = 30 * 60_000
/** Thirty minutes of fast speech in phrases of four words. */
export const maxShortFormCaptions = 2_000

export const shortFormProjectSchema = z.object({
  mediaId: z.string().min(1),
  /** The recording's quickFingerprint. Finds it again under the new id it gets when its folder is removed and added back. */
  mediaFingerprint: z.string().optional(),
  title: z.string().trim().min(1).max(maxShortFormTitleLength),
  contextStartMs: z.number().int().nonnegative(),
  contextEndMs: z.number().int().positive(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive(),
  layout: shortFormLayoutSchema,
  captionStyle: shortFormCaptionStyleSchema,
  captions: z.array(shortFormCaptionCueSchema).max(maxShortFormCaptions)
}).superRefine((project, context) => {
  if (project.contextEndMs <= project.contextStartMs || project.contextEndMs - project.contextStartMs > maxShortFormMs) {
    context.addIssue({
      code: "custom",
      message: "Short-form context must be between one millisecond and 30 minutes",
      path: ["contextEndMs"]
    })
  }
  if (project.endMs <= project.startMs || project.endMs - project.startMs > maxShortFormMs) {
    context.addIssue({
      code: "custom",
      message: "Short-form duration must be between one millisecond and 30 minutes",
      path: ["endMs"]
    })
  }
  if (project.startMs < project.contextStartMs || project.endMs > project.contextEndMs) {
    context.addIssue({
      code: "custom",
      message: "Short-form in and out points must stay inside the source context",
      path: ["startMs"]
    })
  }
})

export type ShortFormProject = z.infer<typeof shortFormProjectSchema>

export const shortFormExportResponseSchema = z.object({ path: z.string().nullable() })
export type ShortFormExportResponse = z.infer<typeof shortFormExportResponseSchema>

/*
 * Everything below decides what a short looks like. FFmpeg draws the export and
 * a canvas draws the preview; both read it from here so they cannot drift apart.
 */

export const shortFormFrame = { width: 1080, height: 1920 } as const

/** Pixels of the frame kept free on each side of a caption: 4% of its width. */
export const shortFormCaptionMargin = 43

export interface ShortFormCaptionLook {
  font: string
  weight: number
  /** Ascent and descent from the font file, in ems. Their sum is one line. */
  ascent: number
  descent: number
  /** Black outline around the letters, in ems. */
  outline: number
  /** Black box behind the caption. Padding is in ems. */
  box: { opacity: number; paddingX: number; paddingY: number } | null
  /** Colors each word while it is spoken. */
  followsSpeech: boolean
}

export const shortFormCaptionLooks: Record<ShortFormCaptionPreset, ShortFormCaptionLook> = {
  impact: { font: "Arial Black", weight: 900, ascent: 2254 / 2048, descent: 634 / 2048, outline: 0.09, box: null, followsSpeech: true },
  clean: { font: "Segoe UI Semibold", weight: 600, ascent: 2210 / 2048, descent: 514 / 2048, outline: 0, box: { opacity: 0.62, paddingX: 0.32, paddingY: 0.02 }, followsSpeech: false },
  minimal: { font: "Segoe UI Semibold", weight: 600, ascent: 2210 / 2048, descent: 514 / 2048, outline: 0.045, box: null, followsSpeech: false }
}

export interface ShortFormPanel {
  source: "contentRect" | "faceRect"
  y: number
  height: number
}

/** Where each cropped picture goes in the finished frame, top to bottom. */
export function shortFormPanels(layout: ShortFormLayout): ShortFormPanel[] {
  if (layout.mode === "single") return [{ source: "contentRect", y: 0, height: shortFormFrame.height }]
  // Video chroma needs even heights.
  const contentHeight = Math.round(shortFormFrame.height * layout.contentFraction / 2) * 2
  const content = { source: "contentRect", height: contentHeight } as const
  const face = { source: "faceRect", height: shortFormFrame.height - contentHeight } as const
  const [top, bottom] = layout.faceFirst ? [face, content] : [content, face]
  return [{ ...top, y: 0 }, { ...bottom, y: top.height }]
}

/** Captions as they appear: blank ones skipped, and each gone before the next one starts. */
export function shownShortFormCaptions(captions: ShortFormCaptionCue[]): ShortFormCaptionCue[] {
  const cues = captions.filter((cue) => cue.text.trim()).sort((left, right) => left.startMs - right.startMs)
  return cues.flatMap((cue, index) => {
    const endMs = Math.min(cue.endMs, cues[index + 1]?.startMs ?? cue.endMs)
    return endMs > cue.startMs ? [{ ...cue, endMs }] : []
  })
}

export function shortFormCaptionWords(cue: ShortFormCaptionCue, style: ShortFormCaptionStyle): string[] {
  const text = style.uppercase ? cue.text.toLocaleUpperCase("en-US") : cue.text
  return text.split(/\s+/).filter(Boolean)
}

/** Letters of Arabic, Hebrew and the other scripts that read from right to left. */
const rightToLeftLetter = "[\\p{Script=Arabic}\\p{Script=Hebrew}\\p{Script=Syriac}\\p{Script=Thaana}\\p{Script=Nko}]"
const hasRightToLeft = new RegExp(rightToLeftLetter, "u")
const startsRightToLeft = new RegExp(`^\\P{L}*${rightToLeftLetter}`, "u")

/**
 * Which way to draw a caption: null word by word, otherwise a whole line at a time
 * from the side its first letter reads from. Drawn word by word, or in more than
 * one color, words that read from right to left end up in the wrong order.
 */
export function shortFormLineDirection(words: string[]): "ltr" | "rtl" | null {
  const text = words.join(" ")
  return !hasRightToLeft.test(text) ? null : startsRightToLeft.test(text) ? "rtl" : "ltr"
}

/** The look of one caption. Arial Black has no right-to-left letters, so those captions are set in another heavy font, in one color. */
export function shortFormCaptionLook(words: string[], style: ShortFormCaptionStyle): ShortFormCaptionLook {
  const look = shortFormCaptionLooks[style.preset]
  if (style.preset !== "impact" || shortFormLineDirection(words) === null) return look
  return { ...look, font: "Segoe UI", weight: 700, ascent: 2210 / 2048, descent: 514 / 2048, followsSpeech: false }
}

/** When each word is spoken, guessed from its length. Transcripts only time whole lines. */
export function shortFormWordStarts(words: string[], cue: { startMs: number; endMs: number }): number[] {
  const weights = words.map((word) => Math.max(1, word.replace(/[^\p{L}\p{N}]/gu, "").length))
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let elapsed = 0
  return weights.map((weight) => {
    const startMs = cue.startMs + (cue.endMs - cue.startMs) * elapsed / total
    elapsed += weight
    return startMs
  })
}
