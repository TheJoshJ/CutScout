import type { MediaDetail, MediaSummarySection, SearchHit, TranscriptSegment } from "@vod-search/contracts"
import { sayEveryWord } from "@/lib/search-workflow"
import type { TimeRange } from "./use-player"

export const minClipMs = 500
export const maxClipMs = 30 * 60_000
const newClipMs = 30_000

/** The new detail, with every part whose content is the same kept as it was, so that only what changed is drawn again. */
export function mergeDetail(current: MediaDetail, next: MediaDetail): MediaDetail {
  const kept = Object.fromEntries((Object.keys(next) as Array<keyof MediaDetail>)
    .filter((key) => JSON.stringify(current[key]) === JSON.stringify(next[key]))
    .map((key) => [key, current[key]]))
  return Object.keys(kept).length === Object.keys(next).length ? current : { ...next, ...kept }
}

export interface Turn {
  speakerId: number | null
  segments: TranscriptSegment[]
}

/** Joins lines that follow each other from the same voice. */
export function groupTurns(transcript: TranscriptSegment[]): Turn[] {
  const turns: Turn[] = []
  for (const segment of transcript) {
    const last = turns.at(-1)
    if (last && last.speakerId === segment.mediaSpeakerId) last.segments.push(segment)
    else turns.push({ speakerId: segment.mediaSpeakerId, segments: [segment] })
  }
  return turns
}

export interface VoiceRun {
  speakerId: number | null
  from: number
  to: number
}

/**
 * Who talks most in each of `slots` equal parts of the video, with equal
 * neighbours joined. Hours of short turns stay readable at timeline size.
 */
export function voiceRuns(transcript: TranscriptSegment[], durationMs: number, slots: number): VoiceRun[] {
  const slotMs = durationMs / slots
  const talk = Array.from({ length: slots }, () => new Map<number | null, number>())
  for (const { startMs, endMs, mediaSpeakerId } of transcript) {
    const last = Math.min(slots - 1, Math.floor(Math.max(startMs, endMs - 1) / slotMs))
    for (let slot = Math.floor(startMs / slotMs); slot <= last; slot += 1) {
      const spoken = Math.min(endMs, (slot + 1) * slotMs) - Math.max(startMs, slot * slotMs)
      talk[slot]!.set(mediaSpeakerId, (talk[slot]!.get(mediaSpeakerId) ?? 0) + spoken)
    }
  }
  const runs: VoiceRun[] = []
  talk.forEach((voices, slot) => {
    if (voices.size === 0) return
    const [speakerId] = [...voices].reduce((most, voice) => voice[1] > most[1] ? voice : most)
    const previous = runs.at(-1)
    if (previous && previous.to === slot && previous.speakerId === speakerId) previous.to = slot + 1
    else runs.push({ speakerId, from: slot, to: slot + 1 })
  })
  return runs
}

export interface TranscriptChunk {
  id: number
  /** Turns can span chunks; only the first part shows who is speaking. */
  turns: Array<Turn & { continued: boolean }>
  estimatedHeight: number
}

/** Splits a transcript into blocks small enough to mount and unmount while scrolling. */
export function chunkTurns(turns: Turn[], linesPerChunk = 40): TranscriptChunk[] {
  const chunks: TranscriptChunk[] = []
  let room = 0
  for (const turn of turns) {
    for (let offset = 0; offset < turn.segments.length;) {
      if (room === 0) {
        chunks.push({ id: turn.segments[offset]!.id, turns: [], estimatedHeight: 0 })
        room = linesPerChunk
      }
      const segments = turn.segments.slice(offset, offset + room)
      const chunk = chunks.at(-1)!
      chunk.turns.push({ speakerId: turn.speakerId, segments, continued: offset > 0 })
      chunk.estimatedHeight += (offset > 0 ? 0 : 28) + segments.reduce((height, segment) => height + 8 + 20 * Math.ceil(segment.text.length / 44), 0)
      offset += segments.length
      room -= segments.length
    }
  }
  return chunks
}

export interface Moment extends TimeRange {
  text: string
}

/**
 * Every match in playing order. Search returns one moment for each stretch of
 * talk, so other lines that say the same words are added here.
 */
export function listMoments(hits: SearchHit[], transcript: TranscriptSegment[], query = ""): Moment[] {
  const found = [...hits].sort((left, right) => left.startMs - right.startMs)
    .map((hit): Moment => ({ startMs: hit.startMs, endMs: hit.endMs, text: hit.transcriptExcerpt.trim() || hit.summary || "Match" }))
  const matches = sayEveryWord(query)
  const others = transcript.filter((line) => matches(line.text)
    && !found.some((moment) => line.startMs < moment.endMs && line.endMs > moment.startMs))
  return [...found, ...others.map(({ startMs, endMs, text }): Moment => ({ startMs, endMs, text }))]
    .sort((left, right) => left.startMs - right.startMs)
    .filter((moment, index, all) => moment.startMs !== all[index - 1]?.startMs)
}

/** Index of the last item that has started, or -1 before the first one. */
export function lastStartedIndex(items: Array<{ startMs: number }>, ms: number): number {
  let low = 0
  let high = items.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (items[middle]!.startMs <= ms) low = middle + 1
    else high = middle
  }
  return low - 1
}

/**
 * Where next/previous should go. Previous steps back to the start of the current
 * item first, unless playback only just reached it.
 */
export function stepMoment(items: Array<{ startMs: number }>, ms: number, direction: -1 | 1): number | null {
  if (items.length === 0) return null
  const current = lastStartedIndex(items, ms)
  if (direction === 1) return items[(current + 1) % items.length]!.startMs
  if (current >= 0 && ms - items[current]!.startMs > 1_500) return items[current]!.startMs
  return items[(Math.max(current, 0) - 1 + items.length) % items.length]!.startMs
}

/** A first guess for a clip: the moment under the playhead, or half a minute from the current line. */
export function suggestClip(detail: MediaDetail, moments: Moment[], ms: number, durationMs: number): TimeRange {
  const moment = moments.find((hit) => ms >= hit.startMs && ms <= hit.endMs)
  if (moment) return clampRange({ startMs: moment.startMs, endMs: Math.max(moment.endMs, moment.startMs + 5_000) }, durationMs)
  const line = detail.transcript[lastStartedIndex(detail.transcript, ms)]
  const startMs = line && ms <= line.endMs ? line.startMs : ms
  return clampRange({ startMs, endMs: startMs + newClipMs }, durationMs)
}

/** Moves one edge of a clip and keeps the length and bounds valid. */
export function moveEdge(range: TimeRange, edge: "start" | "end", ms: number, durationMs: number): TimeRange {
  if (edge === "start") {
    const startMs = Math.round(Math.max(0, Math.min(ms, durationMs - minClipMs)))
    const endMs = Math.max(range.endMs, startMs + minClipMs)
    return { startMs, endMs: Math.min(endMs, startMs + maxClipMs) }
  }
  const endMs = Math.round(Math.max(minClipMs, Math.min(ms, durationMs)))
  const startMs = Math.min(range.startMs, endMs - minClipMs)
  return { startMs: Math.max(startMs, endMs - maxClipMs), endMs }
}

/** Grows a clip so it covers a line. Without a clip, the line becomes one. */
export function includeLine(range: TimeRange | null, line: TimeRange, durationMs: number): TimeRange {
  if (!range) return clampRange(line, durationMs)
  return clampRange({ startMs: Math.min(range.startMs, line.startMs), endMs: Math.max(range.endMs, line.endMs) }, durationMs)
}

function clampRange(range: TimeRange, durationMs: number): TimeRange {
  const startMs = Math.round(Math.max(0, Math.min(range.startMs, durationMs - minClipMs)))
  const endMs = Math.round(Math.min(durationMs, Math.max(range.endMs, startMs + minClipMs), startMs + maxClipMs))
  return { startMs, endMs }
}

/** The topic playing at a time, if summaries cover it. */
export function topicAt(topics: MediaSummarySection[], ms: number): MediaSummarySection | undefined {
  const topic = topics[lastStartedIndex(topics, ms)]
  return topic && ms <= topic.endMs ? topic : undefined
}
