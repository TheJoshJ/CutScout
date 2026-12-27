import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { openDatabase, Repository, type VodDatabase } from "@vod-search/database"
import type { BgeEmbedder } from "@vod-search/inference"
import { detectVideoSpeakers, embedVideo, probeVideo, transcribeVideo } from "./job-runners.js"
import type { JobContext } from "./scheduler.js"

vi.mock("@vod-search/inference", async (load) => ({
  ...await load<typeof import("@vod-search/inference")>(),
  probeMedia: async () => ({ durationMs: 1_000, container: "mp4", videoCodec: "h264", audioCodec, subtitles: [] }),
  transcribeWithWhisper: async () => segments
}))

let audioCodec: string | null
let segments: Array<{ startMs: number; endMs: number; text: string; confidence: null }>
let root: string
let database: VodDatabase
let repository: Repository
let job: JobContext

beforeEach(() => {
  audioCodec = "aac"
  segments = []
  root = mkdtempSync(join(tmpdir(), "vod-search-runners-"))
  const path = join(root, "clip.mp4")
  writeFileSync(path, "video")
  database = openDatabase(":memory:")
  repository = new Repository(database.db)
  const media = repository.upsertMedia({
    sourceFolderId: repository.addSourceFolder(root, root).id, relativePath: "clip.mp4", canonicalPath: path,
    displayName: "clip.mp4", sizeBytes: 5, modifiedAtMs: 1, quickFingerprint: "clip"
  })
  repository.enqueueJob(media.id, "probe")
  job = { mediaId: media.id, signal: new AbortController().signal, onProgress: () => undefined }
})
afterEach(() => {
  database.close()
  rmSync(root, { recursive: true, force: true })
})

const probeRuntime = { ffprobePath: "ffprobe", ffmpegPath: null }
const whisperRuntime = { ffmpegPath: "ffmpeg", whisperPath: "whisper", modelPath: resolve("model"), modelVersion: "1" }

it("discards a file inspection if a scan replaced the recording while it ran", async () => {
  const media = repository.getMedia(job.mediaId)
  vi.spyOn(repository, "getMedia").mockReturnValueOnce(media).mockReturnValueOnce({ ...media, quickFingerprint: "replacement" })
  expect(await probeVideo(repository, probeRuntime, job)).toBe("queued")
  expect(repository.getMedia(job.mediaId).highestCompletedStage).toBe("discovered")
  expect(repository.getMediaJob(job.mediaId, "transcribe")).toBeNull()
})

describe("a video without sound", () => {
  beforeEach(() => { audioCodec = null })

  it("is only read, never transcribed", async () => {
    await probeVideo(repository, probeRuntime, job)
    expect(repository.getMediaJob(job.mediaId, "transcribe")).toBeNull()
    expect(repository.getMedia(job.mediaId).hasAudio).toBe(false)
  })

  it("gets no speaker detection for its captions", async () => {
    await probeVideo(repository, probeRuntime, job)
    repository.replaceTranscript(job.mediaId, "sidecar", "sidecar-v1:1:1", [{ startMs: 0, endMs: 1, text: "Caption" }])
    expect(repository.ensureDiarizationJobs("v1")).toBe(0)
  })

  it("drops jobs that an earlier version queued for it", async () => {
    await probeVideo(repository, probeRuntime, job)
    expect(await transcribeVideo(repository, whisperRuntime, job)).toBe("cancelled")
    const speakers = { ffmpegPath: "ffmpeg", segmentationModelPath: "", embeddingModelPath: "" }
    expect(await detectVideoSpeakers(repository, speakers, job)).toBe("cancelled")
  })
})

describe("a video in which nobody speaks", () => {
  it("is finished after one transcription", async () => {
    await probeVideo(repository, probeRuntime, job)
    expect(repository.getMediaJob(job.mediaId, "transcribe")?.status).toBe("queued")
    expect(await transcribeVideo(repository, whisperRuntime, job)).toBe("succeeded")
    expect(repository.getMedia(job.mediaId).highestCompletedStage).toBe("transcribed")
    expect(repository.getTranscript(job.mediaId)).toEqual([])
    expect(repository.ensureEmbeddingJobs() + repository.ensureEnrichmentJobs() + repository.ensureDiarizationJobs("v1")).toBe(0)
  })
})

it("prepares meaning search chunk by chunk, and starts over when the chunks change", async () => {
  const chunks = [0, 1, 2].map((index) => ({ startMs: index * 1_000, endMs: index * 1_000 + 1_000, transcript: `chunk ${index}` }))
  repository.replaceChunks(job.mediaId, "chunk-v1", chunks)
  const embedPassages = vi.fn(async (texts: string[]) => texts.map(() => new Float32Array(384).fill(0.05)))
  const embedder = { embedPassages } as unknown as BgeEmbedder
  expect(await embedVideo(repository, embedder, job)).toBe("succeeded")
  expect(embedPassages.mock.calls.map(([texts]) => texts)).toEqual(chunks.map((chunk) => [`Transcript: ${chunk.transcript}`]))
  expect(repository.semanticSearch(new Float32Array(384).fill(0.05), false, 10)).toHaveLength(3)

  // Already stored chunks survive a restart. A lost vector needs just one new pass.
  embedPassages.mockClear()
  expect(await embedVideo(repository, embedder, job)).toBe("succeeded")
  expect(embedPassages).not.toHaveBeenCalled()
  database.db.exec("DELETE FROM search_chunk_vectors WHERE chunk_id = 2")
  expect(repository.repairEmbeddingCoverage()).toBe(1)
  expect(await embedVideo(repository, embedder, job)).toBe("succeeded")
  expect(embedPassages.mock.calls).toEqual([[["Transcript: chunk 1"]]])

  repository.replaceChunks(job.mediaId, "chunk-v2", chunks)
  embedPassages.mockImplementationOnce(async () => { repository.replaceChunks(job.mediaId, "chunk-v1", chunks); return [new Float32Array(384)] })
  expect(await embedVideo(repository, embedder, job)).toBe("queued")
})

it("queues a video again when its file changed during transcription", async () => {
  segments = [{ startMs: 0, endMs: 1_000, text: "Old words", confidence: null }]
  await probeVideo(repository, probeRuntime, job)
  const media = repository.getMedia(job.mediaId)
  vi.spyOn(repository, "getMedia").mockReturnValueOnce(media).mockReturnValueOnce({ ...media, quickFingerprint: "new" })
  expect(await transcribeVideo(repository, whisperRuntime, job)).toBe("queued")
  expect(repository.getTranscript(job.mediaId)).toEqual([])
})
