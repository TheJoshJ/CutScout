import { join } from "node:path"
import type { TranscriptSegment, TranscriptTopic } from "@vod-search/contracts"
import type { Repository } from "@vod-search/database"
import {
  BGE_EMBEDDING_VERSION,
  buildSemanticPassage,
  explainError,
  extractEmbeddedSubtitle,
  probeMedia,
  SHERPA_ENGINE_VERSION,
  transcribeWithWhisper,
  withSpeechAudio,
  type WhisperOptions,
  type BgeEmbedder,
  type SherpaRuntime,
  type TranscriptEnricher
} from "@vod-search/inference"
import { chunkTranscript, parseSubtitle } from "@vod-search/search"
import type { JobContext, JobOutcome } from "./scheduler.js"
import { publishSharedMetadata } from "./shared-metadata.js"
import { detectSpeakers } from "./speaker-process.js"
import { threadCounts } from "./thread-counts.js"

export async function probeVideo(
  repository: Repository,
  runtime: { ffprobePath: string; ffmpegPath: string | null },
  { mediaId, signal }: JobContext
): Promise<JobOutcome> {
  const mediaPath = requireMediaPath(repository, mediaId)
  const fingerprint = repository.getMedia(mediaId).quickFingerprint
  const metadata = await probeMedia(runtime.ffprobePath, mediaPath, signal)
  signal.throwIfAborted()
  if (repository.getMedia(mediaId).quickFingerprint !== fingerprint) return "queued"
  repository.updateMediaProbe(mediaId, metadata)

  if (runtime.ffmpegPath && metadata.subtitles.length > 0 && repository.getTranscriptVersion(mediaId) === null) {
    const { streamIndex } = preferredSubtitle(metadata.subtitles)
    try {
      const content = await extractEmbeddedSubtitle(runtime.ffmpegPath, mediaPath, streamIndex, signal)
      signal.throwIfAborted()
      if (repository.getMedia(mediaId).quickFingerprint !== fingerprint) return "queued"
      if (repository.getTranscriptVersion(mediaId) === null) importEmbeddedSubtitle(repository, mediaId, streamIndex, content)
    } catch (error) {
      signal.throwIfAborted()
      console.warn(`Embedded subtitles could not be extracted for ${mediaPath}; Whisper will be used instead.`, error)
    }
  }

  if (metadata.audioCodec !== null && repository.getTranscriptVersion(mediaId) === null) repository.enqueueJob(mediaId, "transcribe")
  else repository.cancelJob(mediaId, "transcribe")
  return "succeeded"
}

function importEmbeddedSubtitle(repository: Repository, mediaId: string, streamIndex: number, content: string): void {
  const segments = parseSubtitle(content, ".srt")
  if (segments.length === 0) return
  const version = `embedded-v1:${repository.getMedia(mediaId).quickFingerprint}:${streamIndex}`
  repository.replaceTranscript(mediaId, "embedded", version, segments)
  repository.replaceChunks(mediaId, "chunk-v1", chunkTranscript(segments))
  repository.requeueJob(mediaId, "enrich")
}

function preferredSubtitle(
  subtitles: Array<{ streamIndex: number; language: string | null; title: string | null }>
): { streamIndex: number } {
  return subtitles.find((subtitle) => /^(en|eng|english)$/i.test(subtitle.language ?? "")) ?? subtitles[0]!
}

export interface TranscriptionRuntime {
  ffmpegPath: string
  whisperPath: string
  modelPath: string
  modelVersion: string
  acceleration?: WhisperOptions["acceleration"]
  fastCpuModel?: WhisperOptions["fastCpuModel"]
}

const whisperVersionPrefix = "whisper-small-en:"

export async function transcribeVideo(
  repository: Repository,
  runtime: TranscriptionRuntime,
  { mediaId, signal, onProgress }: JobContext
): Promise<JobOutcome> {
  const mediaPath = requireMediaPath(repository, mediaId)
  const { hasAudio, quickFingerprint, durationMs } = repository.getMedia(mediaId)
  if (hasAudio === false) return "cancelled"
  const version = `${whisperVersionPrefix}${runtime.modelVersion}:${quickFingerprint}`
  const hasCaptions = (current: string | null): boolean => current !== null && !current.startsWith(whisperVersionPrefix)
  const existingVersion = repository.getTranscriptVersion(mediaId)
  if (existingVersion === version || hasCaptions(existingVersion)) return "succeeded"

  const mode = repository.getResourceMode()
  const segments = await transcribeWithWhisper({
    ...runtime,
    mediaPath,
    acceleration: mode === "low" ? undefined : runtime.acceleration,
    // On a short clip converting the model can take longer than it saves.
    fastCpuModel: (durationMs ?? 0) >= 60_000 ? runtime.fastCpuModel : undefined,
    threads: threadCounts(mode).transcribe,
    fast: mode === "high",
    signal,
    onProgress
  })

  if (repository.getMedia(mediaId).quickFingerprint !== quickFingerprint) return "queued"
  if (hasCaptions(repository.getTranscriptVersion(mediaId))) return "succeeded"
  repository.replaceTranscript(mediaId, "whisper", version, segments)
  repository.setMediaStage(mediaId, "transcribed")
  // Nobody speaks in this video, so there is nothing to search, summarize or attribute.
  if (segments.length === 0) return "succeeded"
  repository.replaceChunks(mediaId, "chunk-v1", chunkTranscript(segments))
  repository.requeueJob(mediaId, "enrich")
  return "succeeded"
}

export async function detectVideoSpeakers(
  repository: Repository,
  runtime: SherpaRuntime & { ffmpegPath: string },
  { mediaId, signal, onProgress }: JobContext
): Promise<JobOutcome> {
  const mediaPath = requireMediaPath(repository, mediaId)
  const { hasAudio, quickFingerprint } = repository.getMedia(mediaId)
  if (hasAudio === false) return "cancelled"
  const { ffmpegPath, segmentationModelPath, embeddingModelPath } = runtime
  const result = await withSpeechAudio({ ffmpegPath, mediaPath, signal }, (wavPath) => {
    onProgress(0.08)
    return detectSpeakers(join(__dirname, "sherpa-worker.js"), {
      segmentationModelPath,
      embeddingModelPath,
      wavPath,
      threads: threadCounts(repository.getResourceMode()).diarize
    }, signal, onProgress)
  })
  if (repository.getMedia(mediaId).quickFingerprint !== quickFingerprint) return "queued"
  repository.replaceSpeakerDiarization(mediaId, SHERPA_ENGINE_VERSION, result.speakers, result.turns)
  return "succeeded"
}

export async function embedVideo(
  repository: Repository,
  embedder: BgeEmbedder,
  { mediaId, signal, onProgress }: JobContext
): Promise<JobOutcome> {
  const chunks = repository.getChunksForEmbedding(mediaId, BGE_EMBEDDING_VERSION)
  if (chunks.length === 0 && !repository.getChunksForEmbedding(mediaId).length) return "cancelled"
  // The model blocks this process while it works, so searches wait for one chunk at most.
  // Larger batches are not faster: they pad every chunk to the length of the longest.
  for (const [index, chunk] of chunks.entries()) {
    signal.throwIfAborted()
    const [embedding] = await embedder.embedPassages([embeddingText(chunk)]).catch((error: unknown) => {
      throw explainError("This video could not be prepared for meaning search. Keyword search still works.", error)
    })
    signal.throwIfAborted()
    if (!repository.isCurrentChunk(mediaId, chunk.id)) return "queued"
    repository.storeEmbeddings([{ chunkId: chunk.id, embedding: embedding! }], BGE_EMBEDDING_VERSION)
    onProgress((index + 1) / chunks.length)
  }
  repository.finishEmbedding(mediaId)
  return "succeeded"
}

export async function summarizeVideo(
  repository: Repository,
  enricher: TranscriptEnricher,
  /** Null when summaries were turned off. */
  selectedVersion: () => string | null,
  { mediaId, signal }: JobContext
): Promise<JobOutcome> {
  const transcriptVersion = repository.getTranscriptVersion(mediaId)
  const transcript = repository.getTranscript(mediaId).filter((segment) => segment.text.trim())
  if (transcript.length === 0) return "cancelled"
  const topics = await enricher.enrichTranscript(transcript.map((segment) => ({
    segmentId: segment.id,
    text: segment.text.trim().replace(/\s+/g, " ")
  })), signal)
  if (selectedVersion() === null) return "cancelled"
  if (selectedVersion() !== enricher.version || repository.getTranscriptVersion(mediaId) !== transcriptVersion) return "queued"
  repository.replaceChunksWithTopics(mediaId, materializeTopicChunks(transcript, topics), enricher.version)
  try {
    await publishSharedMetadata(repository, mediaId)
  } catch (error) {
    console.warn(`Shared CutScout metadata could not be published for ${mediaId}:`, error)
  }
  repository.requeueJob(mediaId, "embed")
  return "succeeded"
}

function requireMediaPath(repository: Repository, mediaId: string): string {
  const path = repository.getMediaPath(mediaId)
  if (!path) throw new Error("The video file is no longer available.")
  return path
}

function materializeTopicChunks(transcript: TranscriptSegment[], topics: TranscriptTopic[]) {
  const positions = new Map(transcript.map((segment, index) => [segment.id, index]))
  return topics.map((topic, index) => {
    const startIndex = positions.get(topic.startSegmentId)
    if (startIndex === undefined) throw new Error(`AI topic referenced an unknown transcript segment: ${topic.startSegmentId}`)
    const nextStartIndex = index + 1 < topics.length ? positions.get(topics[index + 1]!.startSegmentId) : transcript.length
    if (nextStartIndex === undefined || nextStartIndex <= startIndex) throw new Error("AI topic boundaries are not ordered")
    const segments = transcript.slice(startIndex, nextStartIndex)
    const last = segments.at(-1)!
    return {
      startMs: segments[0]!.startMs,
      endMs: last.endMs,
      transcript: segments.map((segment) => segment.text.trim()).join(" ").replace(/\s+/g, " "),
      summary: topic.summary,
      entities: topic.entities,
      events: topic.events,
      aliases: topic.aliases,
      searchPhrases: topic.searchPhrases,
      confidence: topic.confidence
    }
  })
}

function embeddingText(chunk: ReturnType<Repository["getChunksForEmbedding"]>[number]): string {
  return buildSemanticPassage({
    summary: chunk.summary,
    transcript: chunk.transcript,
    metadata: [
      safeJsonText(chunk.searchPhrasesJson),
      safeJsonText(chunk.aliasesJson),
      safeJsonText(chunk.entitiesJson),
      safeJsonText(chunk.eventsJson)
    ]
  })
}

function safeJsonText(value: string): string {
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return ""
    return parsed.map((item) => typeof item === "string" ? item : Object.values(item as object).join(" ")).join(" ")
  } catch {
    return ""
  }
}
