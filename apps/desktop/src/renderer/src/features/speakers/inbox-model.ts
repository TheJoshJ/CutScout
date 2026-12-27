import type { SpeakerReviewItem } from "@vod-search/contracts"

export interface InboxEntry {
  voice: SpeakerReviewItem
  /** Who it was named on this visit. Null while it still needs a name. */
  profileId: string | null
}

/**
 * Folds a fresh queue into the list on screen. Naming one voice changes the
 * suggestions, and so the queue order, of the others. Rows keep their place
 * anyway, and named ones stay until the next visit, so nothing moves under the pointer.
 */
export function mergeInbox(current: InboxEntry[], queue: SpeakerReviewItem[]): InboxEntry[] {
  const waiting = new Map(queue.map((voice) => [voice.id, voice]))
  const known = new Set(current.map((entry) => entry.voice.id))
  return [
    ...current.flatMap((entry) => {
      const voice = waiting.get(entry.voice.id)
      if (voice) return [{ voice, profileId: null }]
      return entry.profileId === null ? [] : [entry]
    }),
    ...queue.filter((voice) => !known.has(voice.id)).map((voice) => ({ voice, profileId: null }))
  ]
}

/** The voice to name after `id`: the next one down, or the first one left above it. */
export function nextUnnamed(entries: InboxEntry[], id: number): number | null {
  const from = entries.findIndex((entry) => entry.voice.id === id) + 1
  const next = [...entries.slice(from), ...entries.slice(0, from)].find((entry) => entry.profileId === null && entry.voice.id !== id)
  return next?.voice.id ?? null
}

const longestSampleMs = 15_000

/** The part of the video to play. One turn can last minutes, and a few seconds are enough to know a voice. */
export function sampleRange(voice: SpeakerReviewItem): { startMs: number; endMs: number } {
  return { startMs: voice.sampleStartMs, endMs: Math.min(voice.sampleEndMs, voice.sampleStartMs + longestSampleMs) }
}
