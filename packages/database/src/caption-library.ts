import Database from "better-sqlite3"
import { captionLibraryId, youtubeId } from "@vod-search/contracts"
import { findUnknownMigrations } from "./migrations.js"
import { Repository, type NewSearchChunk, type NewTranscriptSegment } from "./repository.js"

const legacyVersions = [
  "5:resumable_transcription_and_job_telemetry",
  "6:unified_library_sources",
  "7:youtube_interval_polling_and_sync_feedback"
]

function openCaptions(path: string): Database.Database {
  const db = new Database(path, { readonly: true, fileMustExist: true })
  try {
    db.pragma("query_only = ON")
    if (findUnknownMigrations(db).join() !== legacyVersions.join()) throw new Error("Unrecognized caption library.")
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

const available = `FROM media_assets ma WHERE origin = 'youtube' AND length(external_id) = 11
  AND external_id NOT GLOB '*[^a-zA-Z0-9_-]*'
  AND EXISTS (SELECT 1 FROM transcript_segments WHERE media_id = ma.id AND source = 'youtube-caption')`

export function countLegacyCaptions(path: string | null): number {
  if (!path) return 0
  try {
    const db = openCaptions(path)
    try {
      return db.prepare(`SELECT count(distinct external_id) ${available}`).pluck().get() as number
    } finally { db.close() }
  } catch { return 0 }
}

/** A rolling caption can repeat the previous line before appending new words.
 * Compare with the original cue since the previous output already lost its prefix. */
export function cleanRollingCaptions(lines: NewTranscriptSegment[]): NewTranscriptSegment[] {
  const result: NewTranscriptSegment[] = []
  let previous: string[] = []
  let until = -1
  for (const { startMs, endMs, text } of lines) {
    if (!text.trim() || startMs < 0 || endMs <= startMs) continue
    const words = text.trim().split(/\s+/)
    let overlap = 0
    if (Math.abs(startMs - until) <= 100) {
      for (let n = Math.min(words.length, previous.length); n >= 1; n--) {
        if (n === 1 && previous.length > 1 && words.length > 1) break
        if (previous.slice(-n).every((word, index) => word === words[index])) { overlap = n; break }
      }
    }
    if (overlap < words.length) result.push({ startMs, endMs, text: words.slice(overlap).join(" ") })
    else if (result.length) result[result.length - 1]!.endMs = endMs
    previous = words
    until = endMs
  }
  return result
}

/** Copy only caption data into the separate CutScout index. Never run migrations,
 * follow paths, copy URLs or import account settings from the other application. */
export function importLegacyCaptions(
  path: string,
  target: Database.Database,
  chunk: (lines: NewTranscriptSegment[]) => NewSearchChunk[]
): number {
  const source = openCaptions(path)
  const repo = new Repository(target)
  try {
    const read = source.prepare(`SELECT start_ms startMs, end_ms endMs, text FROM transcript_segments
      WHERE media_id = ? AND source = 'youtube-caption' ORDER BY start_ms, id`)
    const exists = target.prepare("SELECT 1 FROM media_assets WHERE id = ?")
    const add = target.transaction(() => {
      const videos = source.prepare(`SELECT id, external_id, display_name, created_at_ms, duration_ms ${available}`).all() as Array<{
        id: string; external_id: string; display_name: string; created_at_ms: number; duration_ms: number | null
      }>
      let added = 0
      for (const video of videos) {
        const id = "youtube:" + video.external_id
        if (!youtubeId(id) || exists.get(id)) continue
        const lines = cleanRollingCaptions(read.all(video.id) as NewTranscriptSegment[])
        if (!lines.length) continue
        if (!added) target.prepare(`INSERT OR IGNORE INTO source_folders(id, path, canonical_path, added_at_ms)
          VALUES (?, 'YouTube captions', 'youtube:captions', ?)`).run(captionLibraryId, Date.now())
        repo.upsertMedia({
          id, sourceFolderId: captionLibraryId, canonicalPath: id, quickFingerprint: id,
          displayName: video.display_name, relativePath: "YouTube / " + video.display_name,
          sizeBytes: 0, modifiedAtMs: video.created_at_ms, durationMs: video.duration_ms
        })
        repo.replaceTranscript(id, "sidecar", "youtube-caption-v1", lines)
        repo.replaceChunks(id, "chunk-v1", chunk(lines))
        added++
      }
      return added
    })
    return source.transaction(() => add())()
  } finally { source.close() }
}
