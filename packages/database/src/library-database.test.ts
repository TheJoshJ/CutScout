import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import Database from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { openDatabase, openLibraryDatabase } from "./database.js"
import { findUnknownMigrations } from "./migrations.js"
import { Repository } from "./repository.js"
import { captionLibraryId, youtubeId } from "@vod-search/contracts"
import { chunkTranscript } from "@vod-search/search"
import { cleanRollingCaptions, countLegacyCaptions, importLegacyCaptions } from "./caption-library.js"

describe("openLibraryDatabase", () => {
  let folder: string

  beforeEach(() => { folder = mkdtempSync(join(tmpdir(), "cutscout-index-")) })
  afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

  /** The index of a build that took another direction after version 4, with changes still in its write-ahead log. */
  function divergedIndex(): string {
    const path = join(folder, "vod-search.db")
    const other = openDatabase(path)
    other.db.exec(`
      DELETE FROM schema_migrations WHERE version > 4;
      INSERT INTO schema_migrations(version, name, applied_at_ms) VALUES
        (5, 'resumable_transcription_and_job_telemetry', 1),
        (6, 'unified_library_sources', 1),
        (7, 'youtube_interval_polling_and_sync_feedback', 1);
      ALTER TABLE source_folders RENAME TO library_sources;
    `)
    const files = [path, `${path}-wal`].map((file) => [file, readFileSync(file)] as const)
    other.close()
    for (const [file, content] of files) writeFileSync(file, content)
    return path
  }

  function hashIndexFiles(path: string): string[] {
    return [path, `${path}-wal`].map((file) => createHash("sha256").update(readFileSync(file)).digest("hex"))
  }

  it("opens a new or matching index in place", () => {
    const path = join(folder, "vod-search.db")
    openLibraryDatabase(path).close()
    const reopened = openLibraryDatabase(path)
    expect(reopened).toMatchObject({ path, skippedPath: null })
    reopened.close()
  })

  it("imports only saved captions, keeps the old file intact and avoids file jobs and external summaries", () => {
    const path = join(folder, "vod-search.db")
    const db = new Database(path)
    db.exec(`
      CREATE TABLE schema_migrations(version, name);
      INSERT INTO schema_migrations VALUES (5, 'resumable_transcription_and_job_telemetry'),
        (6, 'unified_library_sources'), (7, 'youtube_interval_polling_and_sync_feedback');
      CREATE TABLE media_assets(id,origin,external_id,display_name,created_at_ms,duration_ms);
      INSERT INTO media_assets VALUES (1,'youtube','0_video-id1','Practice',1234,10000),
        (2,'youtube','not/a/url!!','Ignore',1,2), (3,'youtube','missingtext','No captions',1,2);
      CREATE TABLE transcript_segments(id,media_id,source,start_ms,end_ms,text);
      INSERT INTO transcript_segments VALUES (1,1,'youtube-caption',1000,2000,'all our gear'),
        (2,1,'youtube-caption',2000,4000,'all our gear is gone'), (3,2,'youtube-caption',0,1,'Ignore');
    `)
    db.close()
    const before = readFileSync(path)
    const target = openLibraryDatabase(path)
    try {
      expect(countLegacyCaptions(path)).toBe(1)
      expect(importLegacyCaptions(path, target.db, chunkTranscript)).toBe(1)
      expect(importLegacyCaptions(path, target.db, chunkTranscript)).toBe(0)
      const repo = new Repository(target.db)
      const id = "youtube:0_video-id1"
      expect(youtubeId(id)).toBe("0_video-id1")
      expect(youtubeId("youtube:not/a/url!!")).toBeUndefined()
      expect(repo.getMediaPath(id)).toBeNull()
      expect(repo.getTranscript(id).map((line) => line.text)).toEqual(["all our gear", "is gone"])
      expect(repo.lexicalSearch("gear", false, 5)).toMatchObject([{ mediaId: id, startMs: 1000 }])
      expect(repo.ensureEnrichmentJobs("external")).toBe(0)
      expect(repo.ensureDiarizationJobs("speaker")).toBe(0)
      expect(repo.ensureEmbeddingJobs("bge")).toBe(1)
      expect(repo.meaningCoverage("bge")).toEqual({ ready: 0, total: 1, available: true })
      expect(repo.countSemanticChunks(false)).toBe(0)
      repo.storeEmbeddings([{ chunkId: repo.getChunksForEmbedding(id)[0]!.id, embedding: new Float32Array(384) }], "bge")
      expect(repo.countSemanticChunks(false, 0, 2000, [id])).toBe(1)
      expect(repo.countSemanticChunks(false, 2000)).toBe(0)
      expect(repo.countSemanticChunks(false, undefined, undefined, ["other"])).toBe(0)
      repo.removeSourceFolder(captionLibraryId)
      expect(repo.getStats().totalMedia).toBe(0)
      expect(repo.countSearchChunks()).toBe(0)
      expect(importLegacyCaptions(path, target.db, chunkTranscript)).toBe(1)
      expect(readFileSync(path).equals(before)).toBe(true)
    } finally { target.close() }
  })

  it("drops rolling prefixes but retains a phrase spoken again after a pause", () => {
    const lines = cleanRollingCaptions([
      { startMs: 0, endMs: 2000, text: "start and finish" },
      { startMs: 2000, endMs: 2010, text: "and finish" },
      { startMs: 2010, endMs: 3000, text: "and finish the race" },
      { startMs: 7000, endMs: 8000, text: "the race" }
    ])
    expect(lines.map((line) => line.text)).toEqual(["start and finish", "the race", "the race"])
    expect(lines[1]?.startMs).toBe(2010)
  })

  it("leaves an index from a different build untouched and keeps its own beside it", () => {
    const path = divergedIndex()
    expect(statSync(`${path}-wal`).size).toBeGreaterThan(0)
    const before = hashIndexFiles(path)

    const library = openLibraryDatabase(path)
    expect(library).toMatchObject({ path: join(folder, "cutscout.db"), skippedPath: path })
    new Repository(library.db).addSourceFolder("D:/videos", "D:/videos")
    library.close()

    expect(hashIndexFiles(path)).toEqual(before)
    const reopened = openLibraryDatabase(path)
    expect(new Repository(reopened.db).listSourceFolders()).toHaveLength(1)
    expect(hashIndexFiles(path)).toEqual(before)
    reopened.close()
  })

  it("recognises every migration of the other build, even where the version number is known here", () => {
    const db = new Database(divergedIndex(), { readonly: true })
    expect(findUnknownMigrations(db)).toEqual([
      "5:resumable_transcription_and_job_telemetry",
      "6:unified_library_sources",
      "7:youtube_interval_polling_and_sync_feedback"
    ])
    db.close()
  })
})
