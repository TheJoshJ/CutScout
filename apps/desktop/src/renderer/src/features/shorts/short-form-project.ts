import {
  maxShortFormCaptions,
  maxShortFormMs,
  maxShortFormTitleLength,
  shortFormFrame,
  shortFormPanels,
  type MediaDetail,
  type NormalizedVideoRect,
  type ShortFormCaptionCue,
  type ShortFormLayout,
  type ShortFormProject,
  type TranscriptSegment
} from "@vod-search/contracts"
import { cleanMediaTitle } from "@/lib/search-workflow"

/** Footage kept on each side of a new clip, so it can be extended later. */
const contextPaddingMs = 30_000
const minShortMs = 500
/** Lines that start closer together than this are read as one. */
const minLineMs = 500
const minCrop = 0.08
/** A longer "word" is a sentence in a script without spaces, such as Chinese or Thai. It is split into pieces. */
const maxWordLength = 40
const maxPieceLength = 12
/** Commas, full stops and closing brackets, which do not start a line. */
const closing = /^[\p{Pe}\p{Pf}\p{Po}]+$/u

export interface SourceDrawRect {
  sx: number
  sy: number
  sw: number
  sh: number
}

export function createShortFormProject(detail: MediaDetail, startMs: number, endMs: number): ShortFormProject {
  const durationMs = detail.media.durationMs || Math.round(endMs)
  const start = Math.round(clamp(startMs, 0, durationMs - 1))
  const end = Math.round(clamp(endMs, start + 1, Math.min(durationMs, start + maxShortFormMs)))
  const padding = Math.min(contextPaddingMs, Math.floor((maxShortFormMs - (end - start)) / 2))
  const contextStartMs = Math.max(0, start - padding)
  const contextEndMs = Math.min(durationMs, end + padding)
  return {
    mediaId: detail.media.id,
    mediaFingerprint: detail.media.quickFingerprint,
    title: cleanMediaTitle(detail.media.displayName).slice(0, maxShortFormTitleLength).trim() || "Untitled short",
    contextStartMs,
    contextEndMs,
    startMs: start,
    endMs: end,
    layout: {
      mode: "single",
      contentRect: { x: 0, y: 0, width: 1, height: 1 },
      faceRect: { x: 0.68, y: 0, width: 0.32, height: 0.42 },
      contentFraction: 0.64,
      faceFirst: false
    },
    captionStyle: {
      enabled: true,
      preset: "impact",
      fontSize: 78,
      positionY: 0.7,
      textColor: "#ffffff",
      highlightColor: "#ffd60a",
      uppercase: true
    },
    captions: buildShortFormCaptionCues(detail.transcript, contextStartMs, contextEndMs)
  }
}

/** Splits spoken lines into phrases of a few words, timed by their length. */
export function buildShortFormCaptionCues(
  transcript: TranscriptSegment[],
  fromMs: number,
  toMs: number,
  maxWords = 4
): ShortFormCaptionCue[] {
  const cues: ShortFormCaptionCue[] = []
  for (const line of separateLines(transcript.filter((segment) => segment.endMs > fromMs && segment.startMs < toMs))) {
    const words = line.text.split(/\s+/).filter(Boolean).flatMap((word) => word.length > maxWordLength ? splitSentence(word) : word)
    const groups = Array.from({ length: Math.ceil(words.length / maxWords) }, (_, index) =>
      words.slice(index * maxWords, (index + 1) * maxWords).join(" "))
    const total = groups.reduce((sum, group) => sum + group.length, 0)
    let elapsed = 0
    groups.forEach((text, index) => {
      const timeAt = (characters: number): number => Math.round(line.startMs + (line.endMs - line.startMs) * characters / total)
      const startMs = Math.max(fromMs, timeAt(elapsed))
      elapsed += text.length
      const endMs = Math.min(toMs, timeAt(elapsed))
      if (endMs > startMs) cues.push({ id: `${line.id}:${index}`, startMs, endMs, text })
    })
  }
  return cues.slice(0, maxShortFormCaptions)
}

const wordsOf = new Intl.Segmenter(undefined, { granularity: "word" })
const lettersOf = new Intl.Segmenter(undefined, { granularity: "grapheme" })

/** Cuts between words where it can, and never between a letter and its vowel or tone marks. */
function splitSentence(sentence: string): string[] {
  const parts = [...wordsOf.segment(sentence)].flatMap(({ segment }) => segment.length > maxPieceLength ? [...lettersOf.segment(segment)].map((letter) => letter.segment) : segment)
  const pieces: string[] = []
  for (const part of parts) {
    const last = pieces.at(-1)
    const room = closing.test(part) ? maxPieceLength + 2 : maxPieceLength
    if (last !== undefined && last.length + part.length <= room) pieces[pieces.length - 1] = last + part
    else pieces.push(part)
  }
  return pieces
}

/** Subtitle files can overlap when people talk at once. Only one line fits on screen. */
function separateLines(transcript: TranscriptSegment[]): TranscriptSegment[] {
  const lines: TranscriptSegment[] = []
  for (const segment of transcript.filter(({ text }) => text.trim()).sort((left, right) => left.startMs - right.startMs)) {
    const last = lines.at(-1)
    if (last && segment.startMs < last.endMs && segment.startMs - last.startMs < minLineMs) {
      lines[lines.length - 1] = { ...last, text: `${last.text} ${segment.text}`, endMs: Math.max(last.endMs, segment.endMs) }
    } else {
      if (last) lines[lines.length - 1] = { ...last, endMs: Math.min(last.endMs, segment.startMs) }
      lines.push(segment)
    }
  }
  return lines
}

/** Moves one end of the short, inside the footage the project keeps. */
export function trimShort(project: ShortFormProject, edge: "start" | "end", ms: number): Pick<ShortFormProject, "startMs" | "endMs"> {
  const { contextStartMs, contextEndMs, startMs, endMs } = project
  const shortest = Math.min(minShortMs, contextEndMs - contextStartMs)
  if (edge === "start") return { startMs: Math.round(clamp(ms, contextStartMs, endMs - shortest)), endMs }
  return { startMs, endMs: Math.round(clamp(ms, startMs + shortest, contextEndMs)) }
}

/** Whether one end of the short can go exactly to `ms`, and is not held back by the other end. */
export function canTrimTo({ contextStartMs, contextEndMs, startMs, endMs }: ShortFormProject, edge: "start" | "end", ms: number): boolean {
  const shortest = Math.min(minShortMs, contextEndMs - contextStartMs)
  return edge === "start" ? ms <= endMs - shortest : ms >= startMs + shortest
}

/** Shape of the panel a crop fills, as width over height in units of the source picture. */
export function cropAspect(layout: ShortFormLayout, source: "contentRect" | "faceRect", sourceAspect: number): number {
  const { height } = shortFormPanels(layout).find((panel) => panel.source === source)!
  return shortFormFrame.width / height / sourceAspect
}

/** The part of `rect` that ends up on screen: the largest centred box with the panel's shape. */
export function visibleCrop(rect: NormalizedVideoRect, aspect: number): NormalizedVideoRect {
  const { sx, sy, sw, sh } = coverSourceRect(rect, 1, 1, aspect, 1)
  return { x: sx, y: sy, width: sw, height: sh }
}

/** Resizes a crop around `anchor` (0 to 1 across and down the box) and keeps it on the picture. */
export function resizeCrop(rect: NormalizedVideoRect, height: number, aspect: number, anchor = { x: 0.5, y: 0.5 }): NormalizedVideoRect {
  const nextHeight = clamp(height, Math.max(minCrop, minCrop / aspect), Math.min(1, 1 / aspect))
  const nextWidth = nextHeight * aspect
  return moveCrop({
    x: rect.x + (rect.width - nextWidth) * anchor.x,
    y: rect.y + (rect.height - nextHeight) * anchor.y,
    width: nextWidth,
    height: nextHeight
  }, 0, 0)
}

export function moveCrop(rect: NormalizedVideoRect, byX: number, byY: number): NormalizedVideoRect {
  const width = clamp(rect.width, minCrop, 1)
  const height = clamp(rect.height, minCrop, 1)
  return { x: clamp(rect.x + byX, 0, 1 - width), y: clamp(rect.y + byY, 0, 1 - height), width, height }
}

/** Changes the layout and reshapes the crops to their new panels. A crop at an edge of the picture stays there. */
export function changeLayout(layout: ShortFormLayout, patch: Partial<ShortFormLayout>, sourceAspect: number): ShortFormLayout {
  const next = { ...layout, ...patch }
  for (const source of ["contentRect", "faceRect"] as const) {
    if (next.mode === "single" && source === "faceRect") continue
    // The second picture has no shape yet while there is only one.
    const unused = layout.mode === "single" && source === "faceRect"
    const shown = unused ? layout[source] : visibleCrop(layout[source], cropAspect(layout, source, sourceAspect))
    next[source] = resizeCrop(shown, shown.height, cropAspect(next, source, sourceAspect), {
      x: shown.width < 1 ? shown.x / (1 - shown.width) : 0.5,
      y: shown.height < 1 ? shown.y / (1 - shown.height) : 0.5
    })
  }
  return next
}

/** The part of a crop that fills the target without stretching. FFmpeg's cropFilter does the same. */
export function coverSourceRect(
  rect: NormalizedVideoRect,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number
): SourceDrawRect {
  const boxWidth = rect.width * sourceWidth
  const boxHeight = rect.height * sourceHeight
  const targetAspect = targetWidth / targetHeight
  const sw = Math.min(boxWidth, boxHeight * targetAspect)
  const sh = sw / targetAspect
  return {
    sx: rect.x * sourceWidth + (boxWidth - sw) / 2,
    sy: rect.y * sourceHeight + (boxHeight - sh) / 2,
    sw,
    sh
  }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value))
}
