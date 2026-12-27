import { randomUUID } from "node:crypto"
import type Database from "better-sqlite3"
import {
  defaultProcessingSchedule,
  captionLibraryId,
  enrichmentSettingsSchema,
  type EnrichmentSettings,
  processingScheduleSchema,
  processingStateSchema,
  type Job,
  type JobStage,
  type LibraryStats,
  type ProcessingSchedule,
  type ProcessingState,
  resourceModeSchema,
  type ResourceMode,
  type SharedTranscriptTopic
} from "@vod-search/contracts"
import { mapJob, type JobRow } from "./repository-helpers.js"

/** The order in which waiting work is picked up: search first, optional summaries last. */
const stageOrder = `CASE stage WHEN 'probe' THEN 0 WHEN 'transcribe' THEN 1 WHEN 'embed' THEN 2
                                WHEN 'diarize' THEN 3 WHEN 'enrich' THEN 4 ELSE 5 END`

/** Work on a missing video cannot run. It waits until the file is found again. */
const fileIsPresent = `(media_id IS NULL OR EXISTS (
  SELECT 1 FROM media_assets WHERE id = jobs.media_id AND availability = 'available'
))`

export class JobRepository {
  constructor(private readonly db: Database.Database) {}

  requeueJob(mediaId: string, stage: JobStage, priority = 0): Job {
    const existing = this.db.prepare("SELECT id FROM jobs WHERE media_id = ? AND stage = ?").get(mediaId, stage) as { id: string } | undefined
    if (!existing) return this.enqueueJob(mediaId, stage, priority)
    this.db.prepare(
      `UPDATE jobs SET status = 'queued', priority = MAX(priority, ?), progress = 0,
                       error = NULL, updated_at_ms = ? WHERE id = ?`
    ).run(priority, Date.now(), existing.id)
    return this.getJob(existing.id)
  }

  /** Scans call this for every video, so a job that stays as it is keeps the time at which it finished. */
  enqueueJob(mediaId: string | null, stage: JobStage, priority = 0): Job {
    const existing = mediaId
      ? this.db.prepare("SELECT id, status FROM jobs WHERE media_id = ? AND stage = ?").get(mediaId, stage) as
          | { id: string; status: Job["status"] }
          | undefined
      : undefined
    if (existing) {
      this.db.prepare(
        `UPDATE jobs SET status = CASE WHEN status = 'cancelled' THEN 'queued' ELSE status END,
                         priority = MAX(priority, ?),
                         updated_at_ms = CASE WHEN status = 'cancelled' THEN ? ELSE updated_at_ms END
         WHERE id = ?`
      ).run(priority, Date.now(), existing.id)
      return this.getJob(existing.id)
    }

    const id = randomUUID()
    const now = Date.now()
    this.db.prepare(
      `INSERT INTO jobs(id, media_id, stage, status, priority, created_at_ms, updated_at_ms)
       VALUES (?, ?, ?, 'queued', ?, ?, ?)`
    ).run(id, mediaId, stage, priority, now, now)
    return this.getJob(id)
  }

  isEnrichmentComplete(mediaId: string, requiredVersion?: string): boolean {
    const staleCondition = requiredVersion
      ? "enrichment_version IS NULL OR enrichment_version <> ?"
      : "enrichment_version IS NULL"
    const row = this.db.prepare(
      `SELECT COUNT(*) AS total,
              COUNT(CASE WHEN ${staleCondition} THEN 1 END) AS pending
       FROM search_chunks WHERE media_id = ?`
    ).get(...(requiredVersion ? [requiredVersion, mediaId] : [mediaId])) as { total: number; pending: number }
    return row.total > 0 && row.pending === 0
  }

  getTopicsForSharing(mediaId: string): { enrichmentVersion: string; topics: SharedTranscriptTopic[] } | null {
    const rows = this.db.prepare(
      `SELECT start_ms, end_ms, summary, entities_json, events_json, aliases_json,
              search_phrases_json, enrichment_confidence, enrichment_version
       FROM search_chunks
       WHERE media_id = ?
       ORDER BY start_ms`
    ).all(mediaId) as Array<{
      start_ms: number
      end_ms: number
      summary: string | null
      entities_json: string
      events_json: string
      aliases_json: string
      search_phrases_json: string
      enrichment_confidence: number | null
      enrichment_version: string | null
    }>
    if (rows.length === 0 || rows.some((row) => !row.summary || !row.enrichment_version || row.enrichment_confidence === null)) {
      return null
    }
    const versions = new Set(rows.map((row) => row.enrichment_version!))
    if (versions.size !== 1) return null
    return {
      enrichmentVersion: rows[0]!.enrichment_version!,
      topics: rows.map((row) => ({
        startMs: row.start_ms,
        endMs: row.end_ms,
        summary: row.summary!,
        entities: JSON.parse(row.entities_json) as SharedTranscriptTopic["entities"],
        events: JSON.parse(row.events_json) as SharedTranscriptTopic["events"],
        aliases: JSON.parse(row.aliases_json) as string[],
        searchPhrases: JSON.parse(row.search_phrases_json) as string[],
        confidence: row.enrichment_confidence!
      }))
    }
  }

  ensureEnrichmentJobs(requiredVersion?: string): number {
    const staleCondition = requiredVersion
      ? "sc.enrichment_version IS NULL OR sc.enrichment_version <> ?"
      : "sc.enrichment_version IS NULL"
    return this.ensureDerivedJobs(
      "enrich",
      `ma.source_folder_id <> ? AND EXISTS (
         SELECT 1 FROM search_chunks sc
         WHERE sc.media_id = ma.id AND (${staleCondition})
       )`,
      requiredVersion ? [captionLibraryId, requiredVersion] : [captionLibraryId]
    )
  }

  ensureDiarizationJobs(version: string): number {
    return this.ensureDerivedJobs(
      "diarize",
      `ma.audio_codec IS NOT NULL
       AND EXISTS (SELECT 1 FROM transcript_segments ts WHERE ts.media_id = ma.id)
       AND NOT EXISTS (
         SELECT 1 FROM speaker_diarization_runs sdr
         WHERE sdr.media_id = ma.id AND sdr.version = ?
       )`,
      [version]
    )
  }

  ensureEmbeddingJobs(requiredEmbeddingVersion?: string): number {
    const staleEmbeddingCondition = requiredEmbeddingVersion
      ? "sc.embedding_version IS NULL OR sc.embedding_version <> ?"
      : "sc.embedding_version IS NULL"
    return this.ensureDerivedJobs(
      "embed",
      `EXISTS (
         SELECT 1 FROM search_chunks sc
         WHERE sc.media_id = ma.id AND (${staleEmbeddingCondition})
       )`,
      requiredEmbeddingVersion ? [requiredEmbeddingVersion] : []
    )
  }

  private ensureDerivedJobs(stage: "diarize" | "embed" | "enrich", prerequisiteSql: string, parameters: unknown[] = []): number {
    const rows = this.db.prepare(
      `SELECT ma.id AS media_id, ma.modified_at_ms
       FROM media_assets ma
       WHERE ma.availability = 'available'
         AND NOT EXISTS (
           SELECT 1 FROM jobs WHERE media_id = ma.id AND stage = ?
             AND status NOT IN ('cancelled', 'succeeded')
         )
         AND ${prerequisiteSql}`
    ).all(stage, ...parameters) as Array<{ media_id: string; modified_at_ms: number }>
    if (rows.length > 0) this.db.transaction(() => {
      for (const row of rows) this.requeueJob(row.media_id, stage, Math.round(row.modified_at_ms / 1000))
    })()
    return rows.length
  }

  cancelPendingJobsByStage(stage: "diarize" | "embed" | "enrich"): number {
    return this.db.prepare(
      `UPDATE jobs SET status = 'cancelled', progress = 0, error = NULL, updated_at_ms = ?
       WHERE stage = ? AND status = 'queued'`
    ).run(Date.now(), stage).changes
  }

  cancelTranscriptionsBlockedByFailedProbe(): number {
    return this.db.prepare(
      `UPDATE jobs AS transcription
       SET status = 'cancelled', progress = 0, error = NULL, updated_at_ms = ?
       WHERE transcription.stage = 'transcribe'
         AND transcription.status IN ('queued', 'failed')
         AND EXISTS (
           SELECT 1 FROM jobs AS probe
           WHERE probe.media_id = transcription.media_id
             AND probe.stage = 'probe'
             AND probe.status = 'failed'
         )`
    ).run(Date.now()).changes
  }

  getJob(id: string): Job {
    const job = this.findJob(id)
    if (!job) throw new Error(`Unknown job: ${id}`)
    return job
  }

  private findJob(id: string): Job | null {
    const row = this.db.prepare(
      `SELECT id, media_id, stage, status, priority, progress, attempts, error, created_at_ms, updated_at_ms
       FROM jobs WHERE id = ?`
    ).get(id) as JobRow | undefined
    return row ? mapJob(row) : null
  }

  getMediaJob(mediaId: string, stage: JobStage): Job | null {
    const row = this.db.prepare(
      `SELECT id, media_id, stage, status, priority, progress, attempts, error, created_at_ms, updated_at_ms
       FROM jobs WHERE media_id = ? AND stage = ?`
    ).get(mediaId, stage) as JobRow | undefined
    return row ? mapJob(row) : null
  }

  /** Active work first, waiting jobs in the order they will run, those of missing videos, then the most recently finished. */
  listJobs(limit = 500): Job[] {
    return (this.db.prepare(
      `SELECT id, media_id, stage, status, priority, progress, attempts, error, created_at_ms, updated_at_ms,
              status IN ('queued', 'failed') AND NOT ${fileIsPresent} AS file_missing
       FROM jobs
       ORDER BY CASE WHEN file_missing THEN 3 WHEN status = 'running' THEN 0 WHEN status = 'failed' THEN 1 WHEN status = 'queued' THEN 2 ELSE 4 END,
                CASE WHEN status = 'queued' THEN ${stageOrder} END,
                CASE WHEN status = 'queued' THEN priority END DESC,
                CASE WHEN status = 'queued' THEN created_at_ms END,
                updated_at_ms DESC
       LIMIT ?`
    ).all(limit) as JobRow[]).map(mapJob)
  }

  claimNextJob(allowedStages?: JobStage[]): Job | null {
    const stageClause = allowedStages?.length
      ? `AND stage IN (${allowedStages.map(() => "?").join(",")})`
      : ""
    const row = this.db.prepare(
      `SELECT id FROM jobs
       WHERE status = 'queued' ${stageClause} AND ${fileIsPresent}
       ORDER BY ${stageOrder}, priority DESC, created_at_ms ASC LIMIT 1`
    ).get(...(allowedStages ?? [])) as { id: string } | undefined
    if (!row) return null
    const now = Date.now()
    const changed = this.db.prepare(
      `UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at_ms = ?
       WHERE id = ? AND status = 'queued'`
    ).run(now, row.id)
    return changed.changes === 1 ? this.getJob(row.id) : null
  }

  /** Returns null when the job is gone, which happens when its source was removed while it ran. */
  updateJob(id: string, update: { status?: Job["status"]; progress?: number; error?: string | null }): Job | null {
    const current = this.findJob(id)
    if (!current) return null
    this.db.prepare(
      "UPDATE jobs SET status = ?, progress = ?, error = ?, updated_at_ms = ? WHERE id = ?"
    ).run(
      update.status ?? current.status,
      update.progress ?? current.progress,
      update.error === undefined ? current.error : update.error,
      Date.now(),
      id
    )
    return this.getJob(id)
  }

  retryJob(id: string): Job {
    const current = this.getJob(id)
    if (current.status !== "failed" && current.status !== "cancelled") return current
    this.db.prepare(
      `UPDATE jobs SET status = 'queued', progress = 0, error = NULL, updated_at_ms = ?
       WHERE id = ?`
    ).run(Date.now(), id)
    return this.getJob(id)
  }

  cancelJob(mediaId: string, stage: JobStage): void {
    this.db.prepare(
      `UPDATE jobs SET status = 'cancelled', error = NULL, updated_at_ms = ?
       WHERE media_id = ? AND stage = ? AND status IN ('queued', 'failed')`
    ).run(Date.now(), mediaId, stage)
  }

  recoverRunningJobs(): number {
    return this.db.prepare(
      `UPDATE jobs SET status = 'queued', error = 'Recovered after an interrupted application session',
                       updated_at_ms = ?
       WHERE status = 'running'`
    ).run(Date.now()).changes
  }

  /** Gives a video another try after its file turned up again. */
  retryFailedJobs(mediaId: string): void {
    this.db.prepare(
      `UPDATE jobs SET status = 'queued', progress = 0, error = NULL, updated_at_ms = ?
       WHERE media_id = ? AND status = 'failed'`
    ).run(Date.now(), mediaId)
  }

  getProcessingState(): ProcessingState {
    const saved = processingStateSchema.safeParse(this.readSetting("processing_state"))
    return saved.success ? saved.data : { paused: false, reason: null }
  }

  setProcessingState(state: ProcessingState): void {
    this.writeSetting("processing_state", processingStateSchema.parse(state))
  }

  getResourceMode(): ResourceMode {
    const saved = resourceModeSchema.safeParse(this.readSetting("resource_mode"))
    return saved.success ? saved.data : "normal"
  }

  setResourceMode(mode: ResourceMode): void {
    this.writeSetting("resource_mode", mode)
  }

  getClipOutputFolder(): string | null {
    const saved = this.readSetting("clip_output_folder")
    return typeof saved === "string" && saved.length > 0 ? saved : null
  }

  setClipOutputFolder(path: string): string {
    this.writeSetting("clip_output_folder", path)
    return path
  }

  getProcessingSchedule(): ProcessingSchedule {
    const saved = processingScheduleSchema.safeParse(this.readSetting("processing_schedule"))
    return saved.success ? saved.data : processingScheduleSchema.parse(defaultProcessingSchedule)
  }

  setProcessingSchedule(schedule: ProcessingSchedule): ProcessingSchedule {
    const parsed = processingScheduleSchema.parse(schedule)
    this.writeSetting("processing_schedule", parsed)
    return parsed
  }

  getEnrichmentSettings(): EnrichmentSettings {
    const saved = this.readSetting("enrichment")
    if (saved === undefined) {
      // Preserve existing Codex installations; new libraries start without cloud processing.
      const existing = this.db.prepare("SELECT 1 FROM jobs WHERE stage = 'enrich' LIMIT 1").get()
      return this.setEnrichmentSettings(enrichmentSettingsSchema.parse(existing ? { provider: "codex", model: "gpt-5.4-mini" } : {}))
    }
    const parsed = enrichmentSettingsSchema.safeParse(saved)
    return parsed.success ? parsed.data : enrichmentSettingsSchema.parse({})
  }

  setEnrichmentSettings(settings: EnrichmentSettings): EnrichmentSettings {
    const parsed = enrichmentSettingsSchema.parse(settings)
    this.writeSetting("enrichment", parsed)
    if (parsed.provider !== "off") this.db.prepare(
      "UPDATE jobs SET status = 'queued', error = NULL, progress = 0, updated_at_ms = ? WHERE stage = 'enrich' AND status = 'failed'"
    ).run(Date.now())
    else this.db.prepare(
      "UPDATE jobs SET status = 'cancelled', error = NULL, updated_at_ms = ? WHERE stage = 'enrich' AND status IN ('queued', 'failed')"
    ).run(Date.now())
    return parsed
  }

  /** Undefined when the setting was never saved, null when it cannot be read. */
  private readSetting(key: string): unknown {
    const row = this.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(key) as { value_json: string } | undefined
    if (!row) return undefined
    try { return JSON.parse(row.value_json) as unknown } catch { return null }
  }

  private writeSetting(key: string, value: unknown): void {
    this.db.prepare(
      `INSERT INTO settings(key, value_json, updated_at_ms) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_ms = excluded.updated_at_ms`
    ).run(key, JSON.stringify(value), Date.now())
  }

  getStats(): LibraryStats {
    const row = this.db.prepare(
      `SELECT
         (SELECT COUNT(*) FROM source_folders) AS source_folders,
         COUNT(*) AS total_media,
         COUNT(CASE WHEN availability = 'available' THEN 1 END) AS available_media,
         COUNT(CASE WHEN availability = 'missing' THEN 1 END) AS missing_media,
         COALESCE(SUM(duration_ms), 0) AS total_duration_ms,
         (SELECT COUNT(*) FROM search_chunks) AS searchable_chunks,
         (SELECT COUNT(*) FROM jobs WHERE status = 'queued' AND ${fileIsPresent}) AS queued_jobs,
         (SELECT COUNT(*) FROM jobs WHERE status = 'running') AS running_jobs,
         (SELECT COUNT(*) FROM jobs WHERE status = 'failed' AND ${fileIsPresent}) AS failed_jobs
       FROM media_assets`
    ).get() as {
      source_folders: number; total_media: number; available_media: number; missing_media: number;
      total_duration_ms: number; searchable_chunks: number; queued_jobs: number; running_jobs: number;
      failed_jobs: number
    }
    return {
      sourceFolders: row.source_folders,
      totalMedia: row.total_media,
      availableMedia: row.available_media,
      missingMedia: row.missing_media,
      totalDurationMs: row.total_duration_ms,
      searchableChunks: row.searchable_chunks,
      queuedJobs: row.queued_jobs,
      runningJobs: row.running_jobs,
      failedJobs: row.failed_jobs
    }
  }
}
