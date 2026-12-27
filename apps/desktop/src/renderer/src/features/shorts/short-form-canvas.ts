import {
  shortFormCaptionLook,
  shortFormCaptionMargin,
  shortFormCaptionWords,
  shortFormFrame,
  shortFormLineDirection,
  shortFormPanels,
  shortFormWordStarts,
  shownShortFormCaptions,
  type ShortFormCaptionCue,
  type ShortFormCaptionLook,
  type ShortFormCaptionStyle,
  type ShortFormProject
} from "@vod-search/contracts"
import { coverSourceRect } from "./short-form-project"

/** A decoded frame, from the player or a still. */
export interface Picture {
  image: CanvasImageSource
  width: number
  height: number
}

const { width: frameWidth, height: frameHeight } = shortFormFrame
const wrapWidth = frameWidth - 2 * shortFormCaptionMargin

/** Draws the finished frame at `ms`, exactly as main/short-form-export.ts renders it. */
export function drawShort(canvas: HTMLCanvasElement, picture: Picture | null, project: ShortFormProject, ms: number): void {
  const context = canvas.getContext("2d")
  if (!context) return
  context.setTransform(canvas.width / frameWidth, 0, 0, canvas.height / frameHeight, 0, 0)
  context.fillStyle = "#000000"
  context.fillRect(0, 0, frameWidth, frameHeight)
  if (picture) {
    for (const panel of shortFormPanels(project.layout)) {
      const { sx, sy, sw, sh } = coverSourceRect(project.layout[panel.source], picture.width, picture.height, frameWidth, panel.height)
      context.drawImage(picture.image, sx, sy, sw, sh, 0, panel.y, frameWidth, panel.height)
    }
  }
  const cue = captionAt(project, ms)
  if (cue) drawCaption(context, cue, project.captionStyle, ms)
}

export function captionAt(project: ShortFormProject, ms: number): ShortFormCaptionCue | undefined {
  if (!project.captionStyle.enabled) return undefined
  return shownShortFormCaptions(project.captions).find((cue) => ms >= cue.startMs && ms < cue.endMs)
}

/** Where a caption sits in the frame, as shares of its height. */
export function captionBounds(cue: ShortFormCaptionCue, style: ShortFormCaptionStyle): { top: number; height: number } {
  const { look, scale, lineStarts } = layOutCaption(measuringContext(), shortFormCaptionWords(cue, style), style)
  const height = lineStarts.length * style.fontSize * scale * (look.ascent + look.descent) / frameHeight
  return { top: style.positionY - height / 2, height }
}

/** Records how each caption is laid out here, because FFmpeg measures text slightly differently. */
export function fitCaptions(project: ShortFormProject): ShortFormProject {
  const context = measuringContext()
  return {
    ...project,
    captions: shownShortFormCaptions(project.captions).map((cue) => {
      const { scale, lineStarts } = layOutCaption(context, shortFormCaptionWords(cue, project.captionStyle), project.captionStyle)
      return { ...cue, fit: { scale, lineStarts } }
    })
  }
}

/** Draws one caption in frame coordinates. The outline of every word goes under all of the letters, as in FFmpeg. */
export function drawCaption(context: CanvasRenderingContext2D, cue: ShortFormCaptionCue, style: ShortFormCaptionStyle, ms: number): void {
  const words = shortFormCaptionWords(cue, style)
  context.save()
  const { look, scale, lineStarts, widthOf } = layOutCaption(context, words, style)
  const size = style.fontSize * scale
  const lineHeight = size * (look.ascent + look.descent)
  const centerY = frameHeight * style.positionY
  const lines = lineStarts.map((from, index) => ({ from, to: lineStarts[index + 1] ?? words.length }))
  const direction = shortFormLineDirection(words)
  const placed = lines.flatMap(({ from, to }, line) => {
    const left = (frameWidth - widthOf(from, to) * scale) / 2
    const y = centerY + (line - lines.length / 2) * lineHeight + size * look.ascent
    if (direction) return [{ text: words.slice(from, to).join(" "), x: left, y }]
    return words.slice(from, to).map((text, index) => ({ text, x: left + (widthOf(from, from + index + 1) - widthOf(from + index, from + index + 1)) * scale, y }))
  })
  if (look.box) {
    const width = Math.max(...lines.map(({ from, to }) => widthOf(from, to))) * scale + 2 * size * look.box.paddingX
    const height = lines.length * lineHeight + 2 * size * look.box.paddingY
    context.fillStyle = `rgb(0 0 0 / ${look.box.opacity})`
    context.fillRect((frameWidth - width) / 2, centerY - height / 2, width, height)
  }
  context.font = captionFont(look, size)
  context.textAlign = "left"
  context.direction = direction ?? "ltr"
  if (look.outline > 0) {
    context.lineJoin = "round"
    context.lineWidth = 2 * size * look.outline
    context.strokeStyle = "#000000"
    for (const { text, x, y } of placed) context.strokeText(text, x, y)
  }
  const spoken = look.followsSpeech && words.length > 1 ? shortFormWordStarts(words, cue).findLastIndex((startMs) => ms >= startMs) : -1
  placed.forEach(({ text, x, y }, index) => {
    context.fillStyle = index === spoken ? style.highlightColor : style.textColor
    context.fillText(text, x, y)
  })
  context.restore()
}

/** Wraps a caption, and shrinks it if a single word is wider than the frame allows. */
function layOutCaption(context: CanvasRenderingContext2D, words: string[], style: ShortFormCaptionStyle): {
  look: ShortFormCaptionLook
  scale: number
  /** Index of the first word on each line. */
  lineStarts: number[]
  /** Width of a run of words before scaling. */
  widthOf: (from: number, to: number) => number
} {
  const look = shortFormCaptionLook(words, style)
  context.font = captionFont(look, style.fontSize)
  context.textRendering = "geometricPrecision"
  const widths = words.map((word) => context.measureText(word).width)
  const space = context.measureText(" ").width
  const widthOf = (from: number, to: number): number => widths.slice(from, to).reduce((sum, width) => sum + width, space * (to - from - 1))
  const scale = Math.min(1, wrapWidth / Math.max(...widths))
  return { look, scale, lineStarts: wrapWords(words.length, widthOf, wrapWidth / scale), widthOf }
}

function measuringContext(): CanvasRenderingContext2D {
  return document.createElement("canvas").getContext("2d")!
}

function captionFont({ font, weight }: ShortFormCaptionLook, size: number): string {
  return `${weight} ${size}px "${font}", "Segoe UI", sans-serif`
}

/**
 * Breaks words into lines the way libass does for WrapStyle 0: fill each line,
 * then hand last words down while that evens out two neighbouring lines.
 * Returns the index of the first word on each line.
 */
export function wrapWords(count: number, widthOf: (from: number, to: number) => number, maxWidth: number): number[] {
  const starts = new Set([0])
  let lineStart = 0
  for (let index = 1; index < count; index += 1) {
    if (widthOf(lineStart, index + 1) < maxWidth) continue
    starts.add(index)
    lineStart = index
  }
  for (let changed = true; changed;) {
    changed = false
    let [first, second, third] = [-1, -1, 0]
    for (let index = 1; index <= count; index += 1) {
      if (index < count && !starts.has(index)) continue
      ;[first, second, third] = [second, third, index]
      if (first < 0 || second - 1 <= first) continue
      const difference = Math.abs(widthOf(first, second) - widthOf(second, third))
      if (Math.abs(widthOf(first, second - 1) - widthOf(second - 1, third)) >= difference) continue
      starts.delete(second)
      starts.add(second - 1)
      changed = true
    }
  }
  return [...starts].sort((left, right) => left - right)
}
