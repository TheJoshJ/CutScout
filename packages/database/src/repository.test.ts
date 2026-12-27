import { sep } from "node:path"
import { describe, expect, it } from "vitest"
import { chunkTranscript, SearchService } from "@vod-search/search"
import { openDatabase } from "./database.js"
import { Repository } from "./repository.js"
import { migrate } from "./migrations.js"

describe("Repository", () => {
  it("starts new libraries with summaries off and persists the chosen provider", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      expect(repository.getEnrichmentSettings()).toMatchObject({ provider: "off", model: "" })
      repository.setEnrichmentSettings({ provider: "opencode", model: "my-provider/my-model", reasoningEffort: "low" })
      expect(new Repository(database.db).getEnrichmentSettings()).toMatchObject({ provider: "opencode", model: "my-provider/my-model" })
    } finally { database.close() }
  })

  it("preserves prior Codex configuration and prioritizes ingestion ahead of optional summaries", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const summary = repository.enqueueJob(null, "enrich", 1000)
      expect(repository.getEnrichmentSettings()).toMatchObject({ provider: "codex", model: "gpt-5.4-mini" })
      const probe = repository.enqueueJob(null, "probe", 0)
      expect(repository.claimNextJob()?.id).toBe(probe.id)
      repository.updateJob(summary.id, { status: "failed", error: "Previous connection failed" })
      repository.setEnrichmentSettings({ provider: "opencode", model: "next/model", reasoningEffort: "low" })
      expect(repository.getJob(summary.id)).toMatchObject({ status: "queued", error: null })
    } finally { database.close() }
  })

  it("upgrades existing sources with scan state without losing their index", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      repository.finishSourceFolderScan(folder.id)
      database.db.exec("ALTER TABLE source_folders DROP COLUMN scan_state; ALTER TABLE source_folders DROP COLUMN scan_error; DELETE FROM schema_migrations WHERE version = 5")
      migrate(database.db)
      expect(repository.getSourceFolder(folder.id)).toMatchObject({ path: "C:\\videos", scanState: "idle", scanError: null })
      expect(repository.getSourceFolder(folder.id).lastScanAtMs).toBeTypeOf("number")
    } finally {
      database.close()
    }
  })

  it("stores chunks and returns timestamped full-text hits", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      const media = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "boss-fight.mp4",
        canonicalPath: "C:\\videos\\boss-fight.mp4",
        displayName: "boss-fight.mp4",
        sizeBytes: 1234,
        modifiedAtMs: 100,
        quickFingerprint: "fixture-fingerprint",
        durationMs: 120_000
      })
      repository.replaceChunks(media.id, "chunk-v1", [{
        startMs: 45_000,
        endMs: 70_000,
        transcript: "I died to the Kalphite King, also called KK."
      }])

      const response = new SearchService(repository).search({
        query: "died kalphite king",
        mode: "hybrid",
        includeMissing: false,
        limit: 20
      })
      expect(response.indexedChunkCount).toBe(1)
      expect(response.hits).toHaveLength(1)
      expect(response.hits[0]).toMatchObject({
        mediaId: media.id,
        relativePath: "boss-fight.mp4",
        createdAtMs: 100,
        startMs: 45_000
      })
    } finally {
      database.close()
    }
  })

  it("removes a source and its local search index without affecting other sources", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const removedFolder = repository.addSourceFolder("C:\\removed", "C:\\removed")
      const keptFolder = repository.addSourceFolder("C:\\kept", "C:\\kept")

      for (const [folder, name] of [[removedFolder, "removed.mp4"], [keptFolder, "kept.mp4"]] as const) {
        const media = repository.upsertMedia({
          sourceFolderId: folder.id,
          relativePath: name,
          canonicalPath: `${folder.path}\\${name}`,
          displayName: name,
          sizeBytes: 100,
          modifiedAtMs: 100,
          quickFingerprint: `fixture-${name}`
        })
        repository.replaceChunks(media.id, "chunk-v1", [{
          startMs: 0,
          endMs: 10_000,
          transcript: `unique searchable phrase ${name}`
        }])
      }

      repository.removeSourceFolder(removedFolder.id)

      expect(repository.listSourceFolders().map((folder) => folder.id)).toEqual([keptFolder.id])
      expect(repository.listMedia({ offset: 0, limit: 20 }).map((media) => media.displayName)).toEqual(["kept.mp4"])
      expect(new SearchService(repository).search({
        query: "unique searchable phrase",
        mode: "keyword",
        includeMissing: false,
        limit: 20
      }).hits.map((hit) => hit.title)).toEqual(["kept.mp4"])
    } finally {
      database.close()
    }
  })

  it("filters timestamp results by the media creation date", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      for (const [name, createdAtMs] of [["old.mp4", 100], ["new.mp4", 300]] as const) {
        const media = repository.upsertMedia({
          sourceFolderId: folder.id,
          relativePath: name,
          canonicalPath: `C:\\videos\\${name}`,
          displayName: name,
          sizeBytes: createdAtMs,
          createdAtMs,
          modifiedAtMs: createdAtMs,
          quickFingerprint: `fixture-${name}`
        })
        repository.replaceChunks(media.id, "chunk-v1", [{
          startMs: 0,
          endMs: 10_000,
          transcript: "Kalphite King death review"
        }])
      }

      const service = new SearchService(repository)
      const recent = service.search({
        query: "kalphite king",
        mode: "keyword",
        createdAfterMs: 200,
        includeMissing: false,
        limit: 20
      })
      const older = service.search({
        query: "kalphite king",
        mode: "keyword",
        createdBeforeMs: 200,
        includeMissing: false,
        limit: 20
      })
      expect(recent.hits.map((hit) => hit.title)).toEqual(["new.mp4"])
      expect(older.hits.map((hit) => hit.title)).toEqual(["old.mp4"])
    } finally {
      database.close()
    }
  })

  it("returns enriched summary sections for the media drawer", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      const media = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "summary.mp4",
        canonicalPath: "C:\\videos\\summary.mp4",
        displayName: "summary.mp4",
        sizeBytes: 100,
        modifiedAtMs: 100,
        quickFingerprint: "summary-fixture"
      })
      repository.replaceChunksWithTopics(media.id, [{
        startMs: 10_000,
        endMs: 20_000,
        transcript: "The player changes strategy.",
        summary: "A defensive strategy change stabilizes the attempt.",
        entities: [{ name: "Kalphite King", type: "boss" }],
        events: [{ type: "strategy_change", subject: "player", object: null, confidence: 0.96 }],
        aliases: ["KK"],
        searchPhrases: ["defensive strategy"],
        confidence: 0.95
      }], "fixture-v1")

      expect(repository.getMediaSummaries(media.id)).toEqual([{
        startMs: 10_000,
        endMs: 20_000,
        summary: "A defensive strategy change stabilizes the attempt.",
        entities: ["Kalphite King"],
        events: ["strategy_change"]
      }])
    } finally {
      database.close()
    }
  })

  it("recovers interrupted jobs", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      const media = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "clip.mp4",
        canonicalPath: "C:\\videos\\clip.mp4",
        displayName: "clip.mp4",
        sizeBytes: 1,
        modifiedAtMs: 1,
        quickFingerprint: "job-fixture"
      })
      repository.enqueueJob(media.id, "probe")
      expect(repository.claimNextJob()?.status).toBe("running")
      expect(repository.recoverRunningJobs()).toBe(1)
      expect(repository.listJobs()[0]?.status).toBe("queued")
    } finally {
      database.close()
    }
  })

  it("learns recurring speaker patterns across clips and annotates transcript turns", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      const first = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "first.mp4",
        canonicalPath: "C:\\videos\\first.mp4",
        displayName: "first.mp4",
        sizeBytes: 10,
        modifiedAtMs: 10,
        quickFingerprint: "speakers-first"
      })
      repository.replaceTranscript(first.id, "whisper", "whisper:first", [
        { startMs: 0, endMs: 8_000, text: "Primary speaker opens the call." },
        { startMs: 8_000, endMs: 12_000, text: "The recurring guest joins." }
      ])
      repository.replaceSpeakerDiarization(first.id, "community-1:test", [
        { label: "SPEAKER_00", embedding: [1, 0, 0] },
        { label: "SPEAKER_01", embedding: [0, 1, 0] }
      ], [
        { label: "SPEAKER_00", startMs: 0, endMs: 8_000 },
        { label: "SPEAKER_01", startMs: 8_000, endMs: 12_000 }
      ])
      const firstGuest = repository.getMediaSpeakers(first.id).find((speaker) => speaker.diarizationLabel === "SPEAKER_01")!
      const guestProfile = repository.createSpeakerProfile(firstGuest.id, "Jamie")
      expect(repository.listSpeakerProfiles()).toContainEqual(expect.objectContaining({ id: guestProfile.id, sampleCount: 1 }))

      const second = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "second.mp4",
        canonicalPath: "C:\\videos\\second.mp4",
        displayName: "second.mp4",
        sizeBytes: 20,
        modifiedAtMs: 20,
        quickFingerprint: "speakers-second"
      })
      repository.replaceTranscript(second.id, "whisper", "whisper:second", [
        { startMs: 0, endMs: 10_000, text: "The primary speaker continues." },
        { startMs: 10_000, endMs: 14_000, text: "The same guest returns." },
        { startMs: 20_000, endMs: 24_000, text: "The guest joins again." },
        { startMs: 30_000, endMs: 34_000, text: "A third voice appears." }
      ])
      repository.replaceSpeakerDiarization(second.id, "community-1:test", [
        { label: "SPEAKER_00", embedding: [1, 0, 0] },
        { label: "SPEAKER_01", embedding: [0.02, 0.999, 0] },
        { label: "SPEAKER_02", embedding: [0, 0, 1] }
      ], [
        { label: "SPEAKER_00", startMs: 0, endMs: 10_000 },
        { label: "SPEAKER_01", startMs: 10_000, endMs: 14_000 },
        { label: "SPEAKER_01", startMs: 20_000, endMs: 24_000 },
        { label: "SPEAKER_02", startMs: 30_000, endMs: 34_000 }
      ])

      const secondSpeakers = repository.getMediaSpeakers(second.id)
      const recurringGuest = secondSpeakers.find((speaker) => speaker.diarizationLabel === "SPEAKER_01")!
      const thirdSpeaker = secondSpeakers.find((speaker) => speaker.diarizationLabel === "SPEAKER_02")!
      expect(recurringGuest).toMatchObject({
        suggestedProfileId: guestProfile.id,
        turnCount: 2,
        speechMs: 8_000
      })
      expect(thirdSpeaker.suggestedProfileId).toBeNull()

      const reviewQueue = repository.getSpeakerReviewQueue()
      expect(reviewQueue.profiles).toContainEqual(expect.objectContaining({ id: guestProfile.id, name: "Jamie" }))
      expect(reviewQueue.items).toContainEqual(expect.objectContaining({
        id: recurringGuest.id,
        mediaTitle: "second.mp4",
        relativePath: "second.mp4",
        sampleStartMs: 10_000,
        sampleEndMs: 14_000,
        sampleText: "The same guest returns.",
        suggestedProfileId: guestProfile.id
      }))

      repository.assignMediaSpeakerProfile(recurringGuest.id, guestProfile.id)
      expect(repository.listSpeakerProfiles()).toContainEqual(expect.objectContaining({ id: guestProfile.id, sampleCount: 2 }))
      expect(repository.getSpeakerReviewQueue().items.some((item) => item.id === recurringGuest.id)).toBe(false)
      expect(repository.getMediaSpeakers(second.id).find((speaker) => speaker.id === recurringGuest.id)).toMatchObject({
        profileId: guestProfile.id,
        displayName: "Jamie"
      })
      expect(repository.getTranscript(second.id).slice(1, 3).map((segment) => segment.mediaSpeakerId)).toEqual([
        recurringGuest.id,
        recurringGuest.id
      ])

      repository.assignMediaSpeakerProfile(recurringGuest.id, null)
      expect(repository.listSpeakerProfiles()).toContainEqual(expect.objectContaining({ id: guestProfile.id, sampleCount: 1 }))
    } finally {
      database.close()
    }
  })

  it("persists independent processing windows", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      expect(repository.getProcessingSchedule().transcription.enabled).toBe(false)

      const saved = repository.setProcessingSchedule({
        ingestion: { enabled: true, startMinute: 8 * 60, endMinute: 12 * 60 },
        transcription: { enabled: true, startMinute: 22 * 60, endMinute: 7 * 60 },
        summarization: { enabled: true, startMinute: 1 * 60, endMinute: 5 * 60 }
      })

      expect(repository.getProcessingSchedule()).toEqual(saved)
    } finally {
      database.close()
    }
  })

  it("persists the clip output folder", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      expect(repository.getClipOutputFolder()).toBeNull()
      expect(repository.setClipOutputFolder("C:\\Exports\\CutScout Clips")).toBe("C:\\Exports\\CutScout Clips")
      expect(repository.getClipOutputFolder()).toBe("C:\\Exports\\CutScout Clips")
    } finally {
      database.close()
    }
  })

  it("preserves failed jobs during routine enqueue and retries them only when requested", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      const media = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "broken.mkv",
        canonicalPath: "C:\\videos\\broken.mkv",
        displayName: "broken.mkv",
        sizeBytes: 810,
        modifiedAtMs: 1,
        quickFingerprint: "broken-fixture"
      })
      const job = repository.enqueueJob(media.id, "probe")
      repository.updateJob(job.id, { status: "failed", error: "End of file" })

      expect(repository.enqueueJob(media.id, "probe").status).toBe("failed")
      expect(repository.retryJob(job.id)).toMatchObject({ status: "queued", progress: 0, error: null })
    } finally {
      database.close()
    }
  })

  it("indexes transcript embeddings without Codex and invalidates vectors when enrichment changes", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      const media = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "clip.mp4",
        canonicalPath: "C:\\videos\\clip.mp4",
        displayName: "clip.mp4",
        sizeBytes: 10,
        modifiedAtMs: 10,
        quickFingerprint: "model-job-fixture"
      })
      repository.replaceChunks(media.id, "chunk-v1", [{
        startMs: 0,
        endMs: 10_000,
        transcript: "searchable words"
      }])

      expect(repository.ensureEnrichmentJobs()).toBe(1)
      expect(repository.listJobs().find((job) => job.stage === "enrich")?.status).toBe("queued")
      expect(repository.ensureEmbeddingJobs()).toBe(1)

      expect(repository.listJobs().find((job) => job.stage === "embed")?.status).toBe("queued")
      const baselineChunk = repository.getChunksForEmbedding(media.id)[0]!
      const baselineVector = new Float32Array(384)
      baselineVector[0] = 1
      repository.storeEmbeddings([{ chunkId: baselineChunk.id, embedding: baselineVector }], "bge-fixture-v1")
      repository.finishEmbedding(media.id)
      expect(repository.semanticSearch(baselineVector, false, 10)).toHaveLength(1)
      expect(repository.getMedia(media.id).highestCompletedStage).toBe("embedded")
      repository.updateJob(repository.getMediaJob(media.id, "embed")!.id, { status: "succeeded", progress: 1 })
      const topic = {
        startMs: 0,
        endMs: 10_000,
        transcript: "searchable words",
        summary: "The speaker says searchable words.",
        entities: [],
        events: [],
        aliases: [],
        searchPhrases: ["searchable words"],
        confidence: 0.99
      }
      repository.replaceChunksWithTopics(media.id, [topic], "codex-fixture-v1")
      expect(repository.isEnrichmentComplete(media.id)).toBe(true)
      expect(repository.isEnrichmentComplete(media.id, "codex-fixture-v1")).toBe(true)
      expect(repository.isEnrichmentComplete(media.id, "codex-fixture-v2")).toBe(false)
      expect(repository.ensureEmbeddingJobs()).toBe(1)
      expect(repository.listJobs().find((job) => job.stage === "embed")?.status).toBe("queued")

      const vector = new Float32Array(384)
      vector[0] = 1
      repository.storeEmbeddings([{ chunkId: repository.getChunksForEmbedding(media.id)[0]!.id, embedding: vector }], "bge-fixture-v1")
      const embeddingJob = repository.listJobs().find((job) => job.stage === "embed")!
      repository.updateJob(embeddingJob.id, { status: "succeeded", progress: 1 })
      expect(repository.semanticSearch(vector, false, 10)).toHaveLength(1)
      expect(repository.ensureEmbeddingJobs("bge-fixture-v1")).toBe(0)
      expect(repository.ensureEmbeddingJobs("bge-fixture-v2")).toBe(1)
      repository.updateJob(embeddingJob.id, { status: "succeeded", progress: 1 })

      repository.replaceChunksWithTopics(media.id, [{ ...topic, summary: "A revised Codex summary." }], "codex-fixture-v2")
      expect(repository.semanticSearch(vector, false, 10)).toHaveLength(0)
      expect(repository.ensureEmbeddingJobs()).toBe(1)
      expect(repository.listJobs().find((job) => job.stage === "embed")?.status).toBe("queued")

    } finally {
      database.close()
    }
  })

  it("requeues topic analysis when the Codex prompt version changes", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      const media = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "versioned.mp4",
        canonicalPath: "C:\\videos\\versioned.mp4",
        displayName: "versioned.mp4",
        sizeBytes: 10,
        modifiedAtMs: 10,
        quickFingerprint: "versioned-enrichment-fixture"
      })
      repository.replaceChunks(media.id, "chunk-v1", [{
        startMs: 0,
        endMs: 10_000,
        transcript: "A complete thought."
      }])
      expect(repository.ensureEnrichmentJobs("topic-prompt-v1")).toBe(1)
      const enrichmentJob = repository.listJobs().find((job) => job.stage === "enrich")!
      repository.replaceChunksWithTopics(media.id, [{
        startMs: 0,
        endMs: 10_000,
        transcript: "A complete thought.",
        summary: "The speaker expresses a complete thought.",
        entities: [],
        events: [],
        aliases: [],
        searchPhrases: ["complete thought"],
        confidence: 0.95
      }], "topic-prompt-v1")
      repository.updateJob(enrichmentJob.id, { status: "succeeded", progress: 1 })

      expect(repository.ensureEnrichmentJobs("topic-prompt-v1")).toBe(0)
      expect(repository.ensureEnrichmentJobs("topic-prompt-v2")).toBe(1)
      expect(repository.getJob(enrichmentJob.id).status).toBe("queued")
      expect(repository.ensureEmbeddingJobs("bge-fixture-v1")).toBe(1)
    } finally {
      database.close()
    }
  })

  it("cancels transcription when its required probe failed", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      const media = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "broken.mp4",
        canonicalPath: "C:\\videos\\broken.mp4",
        displayName: "broken.mp4",
        sizeBytes: 10,
        modifiedAtMs: 10,
        quickFingerprint: "failed-probe-fixture"
      })

      const probe = repository.enqueueJob(media.id, "probe")
      repository.updateJob(probe.id, { status: "failed", error: "corrupt input" })
      repository.enqueueJob(media.id, "transcribe")
      expect(repository.cancelTranscriptionsBlockedByFailedProbe()).toBe(1)
      expect(repository.listJobs().find((job) => job.stage === "transcribe")?.status).toBe("cancelled")
    } finally {
      database.close()
    }
  })

  it("retrieves vector-nearest chunks", () => {
    const database = openDatabase(":memory:")
    try {
      expect(database.vectorSearchAvailable).toBe(true)
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      const media = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "semantic.mp4",
        canonicalPath: "C:\\videos\\semantic.mp4",
        displayName: "semantic.mp4",
        sizeBytes: 2,
        modifiedAtMs: 2,
        quickFingerprint: "semantic-fixture"
      })
      repository.replaceChunks(media.id, "chunk-v1", [
        { startMs: 0, endMs: 10_000, transcript: "unrelated introduction" },
        { startMs: 20_000, endMs: 30_000, transcript: "the player died to the boss" }
      ])
      const chunks = repository.getChunksForEmbedding(media.id)
      const first = new Float32Array(384)
      first[0] = 1
      const second = new Float32Array(384)
      second[1] = 1
      repository.storeEmbeddings([
        { chunkId: chunks[0]!.id, embedding: first },
        { chunkId: chunks[1]!.id, embedding: second }
      ], "fixture-v1")
      const query = new Float32Array(384)
      query[1] = 1
      expect(repository.semanticSearch(query, false, 10)[0]?.chunkId).toBe(chunks[1]!.id)
    } finally {
      database.close()
    }
  })

  it("keeps completed stages monotonic and invalidates stale vectors when chunks change", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      const media = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "lifecycle.mp4",
        canonicalPath: "C:\\videos\\lifecycle.mp4",
        displayName: "lifecycle.mp4",
        sizeBytes: 3,
        modifiedAtMs: 3,
        quickFingerprint: "lifecycle-fixture"
      })
      repository.replaceChunks(media.id, "chunk-v1", [
        { startMs: 0, endMs: 10_000, transcript: "old searchable transcript" }
      ])
      const oldChunk = repository.getChunksForEmbedding(media.id)[0]!
      const embedding = new Float32Array(384)
      embedding[0] = 1
      repository.storeEmbeddings([{ chunkId: oldChunk.id, embedding }], "fixture-v1")
      repository.setMediaStage(media.id, "ready")

      repository.updateMediaProbe(media.id, {
        durationMs: 20_000,
        container: "mp4",
        videoCodec: "h264",
        audioCodec: "aac"
      })
      expect(repository.getMedia(media.id).highestCompletedStage).toBe("ready")

      repository.replaceChunks(media.id, "chunk-v2", [
        { startMs: 0, endMs: 12_000, transcript: "new searchable transcript" }
      ])
      expect(repository.getMedia(media.id).highestCompletedStage).toBe("chunked")
      expect(repository.semanticSearch(embedding, false, 10)).toHaveLength(0)
    } finally {
      database.close()
    }
  })

  it("distinguishes duplicate files while preserving the identity of a moved file", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      const first = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "copy-a.mp4",
        canonicalPath: "C:\\videos\\copy-a.mp4",
        displayName: "copy-a.mp4",
        sizeBytes: 10,
        modifiedAtMs: 10,
        quickFingerprint: "same-content"
      })
      const second = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "copy-b.mp4",
        canonicalPath: "C:\\videos\\copy-b.mp4",
        displayName: "copy-b.mp4",
        sizeBytes: 10,
        modifiedAtMs: 10,
        quickFingerprint: "same-content"
      })
      expect(second.id).not.toBe(first.id)

      repository.markMissingExcept(folder.id, ["C:\\videos\\copy-b.mp4"])
      const moved = repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: "moved-a.mp4",
        canonicalPath: "C:\\videos\\moved-a.mp4",
        displayName: "moved-a.mp4",
        sizeBytes: 10,
        modifiedAtMs: 11,
        quickFingerprint: "same-content"
      })
      expect(moved.id).toBe(first.id)
    } finally {
      database.close()
    }
  })

  it("clears derived data when a file changes in place", () => {
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder("C:\\videos", "C:\\videos")
      const input = {
        sourceFolderId: folder.id,
        relativePath: "changing.mp4",
        canonicalPath: "C:\\videos\\changing.mp4",
        displayName: "changing.mp4",
        sizeBytes: 10,
        modifiedAtMs: 10,
        quickFingerprint: "before"
      }
      const media = repository.upsertMedia(input)
      repository.replaceTranscript(media.id, "whisper", "whisper:before", [
        { startMs: 0, endMs: 1_000, text: "stale words" }
      ])
      repository.replaceChunks(media.id, "chunk-v1", [
        { startMs: 0, endMs: 1_000, transcript: "stale words" }
      ])
      repository.setMediaStage(media.id, "ready")

      repository.upsertMedia({ ...input, sizeBytes: 20, modifiedAtMs: 20, quickFingerprint: "after" })
      expect(repository.getMedia(media.id).highestCompletedStage).toBe("discovered")
      expect(repository.getTranscript(media.id)).toHaveLength(0)
      expect(repository.countSearchChunks()).toBe(0)
    } finally {
      database.close()
    }
  })
})

describe("Repository jobs", () => {
  it("remembers a pause without touching the waiting work", () => withLibrary(({ database, repository, addVideo }) => {
    expect(repository.getProcessingState()).toEqual({ paused: false, reason: null })
    const job = repository.enqueueJob(addVideo("a.mp4").id, "probe")
    repository.setProcessingState({ paused: true, reason: "battery" })
    expect(new Repository(database.db).getProcessingState()).toEqual({ paused: true, reason: "battery" })
    expect(repository.getJob(job.id).status).toBe("queued")
    repository.setProcessingState({ paused: false, reason: null })
    expect(repository.getProcessingState().paused).toBe(false)
  }))

  it("releases jobs that an earlier version had paused", () => withLibrary(({ database, repository, addVideo }) => {
    const job = repository.enqueueJob(addVideo("a.mp4").id, "probe")
    database.db.exec("UPDATE jobs SET status = 'paused'; DELETE FROM schema_migrations WHERE version = 6")
    migrate(database.db)
    expect(repository.getJob(job.id).status).toBe("queued")
  }))

  it("ignores progress for a job whose source was removed", () => withLibrary(({ repository, folder, addVideo }) => {
    repository.enqueueJob(addVideo("a.mp4").id, "transcribe")
    const running = repository.claimNextJob()!
    repository.removeSourceFolder(folder.id)
    expect(repository.updateJob(running.id, { progress: 0.5 })).toBeNull()
    expect(repository.updateJob(running.id, { status: "failed", error: "Unknown media asset" })).toBeNull()
    expect(repository.listJobs()).toEqual([])
  }))

  it("holds work on a missing video and retries it once the file is found again", () => withLibrary(({ repository, folder, addVideo }) => {
    const video = addVideo("before.mp4", { quickFingerprint: "same" })
    const probe = repository.enqueueJob(video.id, "probe")
    repository.enqueueJob(video.id, "embed")
    repository.updateJob(probe.id, { status: "failed", error: "No such file or directory" })

    repository.markMissingExcept(folder.id, [])
    expect(repository.claimNextJob()).toBeNull()
    expect(repository.listJobs().map((job) => job.fileMissing)).toEqual([true, true])
    expect(repository.getStats()).toMatchObject({ queuedJobs: 0, failedJobs: 0 })

    expect(addVideo("after.mp4", { quickFingerprint: "same" }).id).toBe(video.id)
    expect(repository.getJob(probe.id)).toMatchObject({ status: "queued", error: null })
    expect(repository.listJobs().map((job) => job.fileMissing)).toEqual([undefined, undefined])
    expect(repository.claimNextJob()?.id).toBe(probe.id)
  }))

  it("lists the work of missing videos after work that can run and before finished work", () => withLibrary(({ repository, folder, addVideo }) => {
    const [gone, done, next] = ["gone.mp4", "done.mp4", "next.mp4"].map((name) => repository.enqueueJob(addVideo(name).id, "probe").id) as [string, string, string]
    repository.updateJob(done, { status: "succeeded", progress: 1 })
    repository.updateJob(gone, { status: "failed", error: "No such file or directory" })
    repository.markMissingExcept(folder.id, ["done.mp4", "next.mp4"].map((name) => `${root}${sep}${name}`))
    expect(repository.listJobs().map((job) => job.id)).toEqual([next, gone, done])
  }))

  it("does not retry a failed video that never went away", () => withLibrary(({ repository, addVideo }) => {
    const probe = repository.enqueueJob(addVideo("broken.mp4").id, "probe")
    repository.updateJob(probe.id, { status: "failed", error: "corrupt input" })
    addVideo("broken.mp4")
    expect(repository.getJob(probe.id).status).toBe("failed")
  }))

  it("remembers when a job finished, however often its video is scanned again", () => withLibrary(({ database, repository, addVideo }) => {
    const video = addVideo("a.mp4")
    const probe = repository.enqueueJob(video.id, "probe")
    repository.updateJob(probe.id, { status: "succeeded", progress: 1 })
    database.db.exec("UPDATE jobs SET updated_at_ms = 1000")
    expect(repository.enqueueJob(video.id, "probe", 5)).toMatchObject({ status: "succeeded", priority: 5, updatedAtMs: 1000 })
    repository.updateJob(probe.id, { status: "cancelled" })
    database.db.exec("UPDATE jobs SET updated_at_ms = 1000")
    const queued = repository.enqueueJob(video.id, "probe")
    expect(queued.status).toBe("queued")
    expect(queued.updatedAtMs).toBeGreaterThan(1000)
  }))

  it("lists waiting work in running order, ahead of any number of finished jobs", () => withLibrary(({ repository, addVideo }) => {
    const videos = Array.from({ length: 6 }, (_, index) => addVideo(`${index}.mp4`))
    for (const video of videos.slice(0, 5)) {
      repository.updateJob(repository.enqueueJob(video.id, "probe", 1_700_000_000).id, { status: "succeeded", progress: 1 })
    }
    const summary = repository.enqueueJob(videos[0]!.id, "enrich", 1_700_000_000)
    const transcription = repository.enqueueJob(videos[0]!.id, "transcribe")
    const probe = repository.enqueueJob(videos[5]!.id, "probe")
    expect(repository.listJobs(3).map((job) => job.id)).toEqual([probe.id, transcription.id, summary.id])
    expect([1, 2, 3].map(() => repository.claimNextJob()?.id)).toEqual([probe.id, transcription.id, summary.id])
  }))
})

describe("Repository media", () => {
  it("knows whether a video has sound once its file was read", () => withLibrary(({ repository, addVideo }) => {
    const video = addVideo("a.mp4")
    expect(video.hasAudio).toBeNull()
    const probe = { durationMs: 1_000, container: "mp4", videoCodec: "h264", audioCodec: "aac" }
    repository.updateMediaProbe(video.id, probe)
    expect(repository.getMedia(video.id).hasAudio).toBe(true)
    repository.updateMediaProbe(video.id, { ...probe, audioCodec: null })
    expect(repository.listMedia({ offset: 0, limit: 1 })[0]!.hasAudio).toBe(false)
  }))

  it.each([["the nested source", 1], ["the containing source", 0]])("keeps transcripts that another source covers when %s is removed", (_name, removed) =>
    withLibrary(({ repository, folder, addVideo }) => {
      const nested = repository.addSourceFolder(`${folder.path}${sep}2024`, `${folder.path}${sep}2024`)
      const similar = repository.addSourceFolder(`${folder.path}2`, `${folder.path}2`)
      const sources = [folder, nested]
      const owner = sources[removed]!
      const shared = addVideo(`2024${sep}b.mp4`, { sourceFolderId: owner.id, relativePath: "b.mp4" })
      const outside = addVideo("elsewhere.mp4", { sourceFolderId: owner.id, canonicalPath: `${folder.path}3${sep}c.mp4` })
      repository.replaceTranscript(shared.id, "whisper", "v1", [{ startMs: 0, endMs: 1_000, text: "hours of work" }])
      repository.replaceChunks(shared.id, "v1", [{ startMs: 0, endMs: 1_000, transcript: "hours of work" }])

      repository.removeSourceFolder(owner.id)

      const receiver = sources[1 - removed]!
      expect(repository.getMedia(shared.id)).toMatchObject({
        sourceFolderId: receiver.id,
        relativePath: removed === 1 ? `2024${sep}b.mp4` : "b.mp4"
      })
      expect(repository.getTranscript(shared.id)).toHaveLength(1)
      expect(search(repository, "hours work")).toHaveLength(1)
      expect(() => repository.getMedia(outside.id)).toThrow()
      expect(repository.getSourceFolder(similar.id).availableMediaCount).toBe(0)
    }))

  it("replaces a video's search text without leaving the old words behind", () => withLibrary(({ database, repository, addVideo }) => {
    const video = addVideo("a.mp4")
    const other = addVideo("b.mp4")
    repository.replaceChunks(video.id, "v1", [{ startMs: 0, endMs: 1_000, transcript: "obsolete words" }])
    repository.replaceChunks(other.id, "v1", [{ startMs: 0, endMs: 1_000, transcript: "obsolete words too" }])
    repository.replaceChunks(video.id, "v2", [{ startMs: 0, endMs: 1_000, transcript: "fresh words" }])
    expect(search(repository, "obsolete").map((hit) => hit.mediaId)).toEqual([other.id])
    expect(search(repository, "fresh").map((hit) => hit.mediaId)).toEqual([video.id])
    expect(database.db.prepare("SELECT COUNT(*) AS count FROM search_chunks_fts").get()).toEqual({ count: 2 })
  }))

  it("indexes and searches text when vectors are unavailable", () => withLibrary(({ database, folder, addVideo }) => {
    const video = addVideo("a.mp4")
    database.db.exec("DROP TABLE search_chunk_vectors")
    const repository = new Repository(database.db)
    repository.replaceChunks(video.id, "v1", [{ startMs: 0, endMs: 1_000, transcript: "plain words" }])
    expect(new SearchService(repository).search({ query: "plain words", mode: "hybrid", includeMissing: false, limit: 10 }, vector(0)).hits).toHaveLength(1)
    repository.removeSourceFolder(folder.id)
    expect(repository.countSearchChunks()).toBe(0)
  }))
})

describe("Repository speakers", () => {
  it("explains that a speaker name is taken, whatever its case", () => withLibrary(({ repository, addVideo }) => {
    const video = addVideo("a.mp4")
    repository.replaceSpeakerDiarization(video.id, "v1", [
      { label: "SPEAKER_00", embedding: [1, 0] },
      { label: "SPEAKER_01", embedding: [0, 1] }
    ], [])
    const [first, second] = repository.getMediaSpeakers(video.id)
    const alex = repository.createSpeakerProfile(first!.id, "Alex")
    const message = "There’s already a speaker named Alex"
    expect(() => repository.createSpeakerProfile(second!.id, " alex ")).toThrow(message)
    const sam = repository.createSpeakerProfile(second!.id, "Sam")
    expect(() => repository.renameSpeakerProfile(sam.id, "ALEX")).toThrow(message)
    expect(repository.renameSpeakerProfile(alex.id, "ALEX").name).toBe("ALEX")
  }))

  it("gives each transcript line to the speaker who talks through most of it", () => withLibrary(({ repository, addVideo }) => {
    const video = addVideo("a.mp4")
    repository.replaceTranscript(video.id, "whisper", "v1", [
      { startMs: 0, endMs: 4_000, text: "one" },
      { startMs: 4_000, endMs: 8_000, text: "two" },
      { startMs: 8_000, endMs: 9_000, text: "silence" },
      { startMs: 20_000, endMs: 24_000, text: "three" }
    ])
    repository.replaceSpeakerDiarization(video.id, "v1", [
      { label: "HOST", embedding: [1, 0] },
      { label: "GUEST", embedding: [0, 1] }
    ], [
      { label: "HOST", startMs: 0, endMs: 5_000 },
      { label: "GUEST", startMs: 3_500, endMs: 7_500 },
      { label: "GUEST", startMs: 19_000, endMs: 20_500 },
      { label: "HOST", startMs: 20_500, endMs: 25_000 }
    ])
    const labels = new Map(repository.getMediaSpeakers(video.id).map((speaker) => [speaker.id, speaker.diarizationLabel]))
    expect(repository.getTranscript(video.id).map((line) => line.mediaSpeakerId && labels.get(line.mediaSpeakerId)))
      .toEqual(["HOST", "GUEST", null, "HOST"])
  }))
})

describe("Searching a library", () => {
  it("finds spoken words even when a long video has the word in its title", () => withLibrary(({ repository, addVideo }) => {
    const titled = addVideo("Zulrah guide.mp4")
    repository.replaceChunks(titled.id, "v1", Array.from({ length: 150 }, (_, index) => ({
      startMs: index * 30_000, endMs: index * 30_000 + 36_000, transcript: "talking about something else"
    })))
    const spoken = addVideo("stream.mp4")
    repository.replaceChunks(spoken.id, "v1", [{ startMs: 0, endMs: 30_000, transcript: "now we fight zulrah" }])
    for (const mode of ["keyword", "hybrid"] as const) {
      expect(search(repository, "zulrah", { mode }).map((hit) => hit.mediaId)).toEqual([spoken.id])
    }
  }))

  it("finds the closest matches inside a date range, however many closer ones lie outside", () => withLibrary(({ repository, addVideo }) => {
    const june = addVideo("june.mp4", { createdAtMs: 600 })
    const march = addVideo("march.mp4", { createdAtMs: 300 })
    const lost = addVideo("lost.mp4", { createdAtMs: 300 })
    const chunks = (count: number) => Array.from({ length: count }, (_, index) => ({ startMs: index * 30_000, endMs: index * 30_000 + 30_000, transcript: "words" }))
    for (const [video, count, angle] of [[june, 120, 0.1], [lost, 120, 0.2], [march, 5, 0.5]] as const) {
      repository.replaceChunks(video.id, "v1", chunks(count))
      repository.storeEmbeddings(repository.getChunksForEmbedding(video.id).map((chunk) => ({ chunkId: chunk.id, embedding: vector(angle) })), "v1")
    }
    repository.markMissingExcept(june.sourceFolderId, [`${root}${sep}june.mp4`, `${root}${sep}march.mp4`])

    const ids = (after?: number, before?: number, mediaIds?: string[]) =>
      [...new Set(repository.semanticSearch(vector(0), false, 100, after, before, mediaIds).map((hit) => hit.mediaId))]
    expect(ids()).toEqual([june.id])
    expect(ids(300, 301)).toEqual([march.id])
    expect(ids(undefined, undefined, [march.id])).toEqual([march.id])
  }))

  it("opens at the line where the words are said and lists an overlapping moment once", () => withLibrary(({ repository, addVideo }) => {
    const video = addVideo("a.mp4")
    const lines = Array.from({ length: 40 }, (_, index) => ({ startMs: index * 4_000, endMs: (index + 1) * 4_000, text: `filler line number ${index}` }))
    lines[10]!.text = "look at that vorkath pet"
    lines[25]!.text = "that was my death to"
    lines[26]!.text = "Kalphite King again"
    repository.replaceTranscript(video.id, "whisper", "v1", lines)
    const chunks = chunkTranscript(lines)
    expect(chunks.filter((chunk) => chunk.transcript.includes("vorkath pet"))).toHaveLength(2)
    repository.replaceChunks(video.id, "v1", chunks)

    expect(search(repository, "vorkath pet")).toMatchObject([{ startMs: 40_000, endMs: 44_000, transcriptExcerpt: "look at that vorkath pet" }])
    const phrase = { startMs: 100_000, endMs: 108_000, transcriptExcerpt: "that was my death to Kalphite King again" }
    expect(search(repository, "death to Kalphite King")).toMatchObject([phrase])

    repository.replaceChunks(video.id, "v1", [{ startMs: 0, endMs: 160_000, transcript: lines.map((line) => line.text).join(" ") }])
    expect(search(repository, "death to Kalphite King")).toMatchObject([phrase])
  }))
})

const root = `C:${sep}videos`

interface Library {
  database: ReturnType<typeof openDatabase>
  repository: Repository
  folder: ReturnType<Repository["addSourceFolder"]>
  addVideo(name: string, overrides?: Partial<Parameters<Repository["upsertMedia"]>[0]>): ReturnType<Repository["upsertMedia"]>
}

function withLibrary(run: (library: Library) => void): void {
  const database = openDatabase(":memory:")
  try {
    const repository = new Repository(database.db)
    const folder = repository.addSourceFolder(root, root)
    run({
      database,
      repository,
      folder,
      addVideo: (name, overrides) => repository.upsertMedia({
        sourceFolderId: folder.id,
        relativePath: name,
        canonicalPath: `${root}${sep}${name}`,
        displayName: name,
        sizeBytes: 10,
        modifiedAtMs: 10,
        quickFingerprint: name,
        ...overrides
      })
    })
  } finally {
    database.close()
  }
}

function search(repository: Repository, query: string, options: { mode?: "keyword" | "hybrid" } = {}) {
  return new SearchService(repository).search({ query, mode: "keyword", includeMissing: false, limit: 100, ...options }).hits
}

/** A unit vector that is further from vector(0) the larger the angle. */
function vector(angle: number): Float32Array {
  const values = new Float32Array(384)
  values[0] = Math.cos(angle)
  values[1] = Math.sin(angle)
  return values
}
