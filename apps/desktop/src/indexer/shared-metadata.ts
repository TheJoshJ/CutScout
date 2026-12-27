import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { Repository } from "@vod-search/database"
import {
  sharedTranscriptBundleSchema,
  type SharedTranscriptBundle,
  type SharedTranscriptTopic
} from "@vod-search/contracts"

interface Line {
  startMs: number
  endMs: number
  text: string
}

/** The captions next to the video. */
interface OwnCaptions {
  /** "talk.en.srt" only counts where the transcript is made from captions. It never replaces one made from the sound. */
  hasVideoName: boolean
  changedAtMs: number
  read(): Promise<Line[]>
}

const sharedDirectoryName = ".vod-search"
const maximumBundleBytes = 64 * 1024 * 1024

export async function importSharedMetadata(
  repository: Repository,
  mediaId: string,
  sourceRoot: string,
  captions?: OwnCaptions
): Promise<"used" | "unused" | "outdated"> {
  const media = repository.getMedia(mediaId)
  const path = sharedBundlePath(sourceRoot, media.quickFingerprint)
  let content: string
  try {
    const file = await stat(path)
    if (file.size > maximumBundleBytes) throw new Error(`Shared metadata exceeds ${maximumBundleBytes} bytes`)
    content = await readFile(path, "utf8")
  } catch (error) {
    if (isMissingFile(error)) return "unused"
    throw error
  }

  const bundle = sharedTranscriptBundleSchema.parse(JSON.parse(content))
  if (bundle.fingerprint !== media.quickFingerprint || bundle.mediaSizeBytes !== media.sizeBytes) {
    throw new Error("Shared metadata does not match the video fingerprint")
  }
  assertTimeline(bundle)
  const currentVersion = repository.getTranscriptVersion(mediaId)
  // 0.2.0 garbled some captions. Shared files that were shared again do not say where they came from.
  const mayBeGarbled = /^(?:sidecar-v1|shared-v1):/.test(bundle.transcriptVersion)
  if (captions && (captions.hasVideoName || bundle.transcriptVersion.startsWith("sidecar-") || currentVersion?.startsWith("sidecar-"))) {
    // An older shared file holds what the captions said before they were changed.
    if (captions.changedAtMs > bundle.generatedAtMs) return "outdated"
    // A file named after the video replaces a transcript that was made from its sound, however old it is.
    const isFromSound = captions.hasVideoName && !bundle.transcriptVersion.startsWith("sidecar-")
    if (mayBeGarbled || isFromSound) {
      const lines = await captions.read().catch(() => [])
      if (lines.length > 0 && !hasSameLines(bundle.segments, lines)) return "outdated"
    }
  }

  const sharedVersion = `shared-v1:${createHash("sha256").update(content).digest("hex")}`
  if (currentVersion === sharedVersion) return "used"
  // This index has read the captions again since, and now they are gone.
  if (!captions && mayBeGarbled && currentVersion?.startsWith("sidecar-v2:")) return "unused"
  if (currentVersion && !currentVersion.startsWith("shared-v1:") && repository.isEnrichmentComplete(mediaId)) {
    return "unused"
  }

  repository.replaceTranscript(mediaId, "sidecar", sharedVersion, bundle.segments)
  repository.replaceChunksWithTopics(
    mediaId,
    materializeTopics(bundle.segments, bundle.topics),
    bundle.enrichmentVersion
  )
  repository.cancelJob(mediaId, "transcribe")
  repository.cancelJob(mediaId, "enrich")
  return "used"
}

export async function publishSharedMetadata(repository: Repository, mediaId: string): Promise<boolean> {
  const media = repository.getMedia(mediaId)
  const source = repository.getSourceFolder(media.sourceFolderId)
  if (!source.publishSharedMetadata || media.availability !== "available") return false
  const transcript = repository.getTranscript(mediaId)
  const topics = repository.getTopicsForSharing(mediaId)
  if (transcript.length === 0 || !topics) return false

  const directory = join(source.path, sharedDirectoryName)
  const destination = sharedBundlePath(source.path, media.quickFingerprint)
  const version = repository.getTranscriptVersion(mediaId)!
  const origin = version.startsWith("shared-v1:") ? await readOrigin(destination, transcript) : null
  const bundle = sharedTranscriptBundleSchema.parse({
    schemaVersion: 1,
    fingerprint: media.quickFingerprint,
    mediaRelativePath: media.relativePath,
    mediaSizeBytes: media.sizeBytes,
    mediaDurationMs: media.durationMs,
    transcriptSource: transcript[0]!.source,
    transcriptVersion: origin?.transcriptVersion ?? version,
    enrichmentVersion: topics.enrichmentVersion,
    generatedAtMs: origin?.generatedAtMs ?? Date.now(),
    segments: transcript.map((segment) => ({
      startMs: segment.startMs,
      endMs: segment.endMs,
      text: segment.text,
      confidence: segment.confidence
    })),
    topics: topics.topics
  }) satisfies SharedTranscriptBundle

  const temporary = join(directory, `${media.quickFingerprint}.${randomUUID()}.tmp`)
  await mkdir(directory, { recursive: true })
  await writeFile(temporary, `${JSON.stringify(bundle, null, 2)}\n`, "utf8")
  await rename(temporary, destination)
  return true
}

/**
 * What a transcript that came from the shared file was first made from, and
 * when. Both have to stay in there, because captions that were changed since
 * then win over it.
 */
async function readOrigin(path: string, transcript: Line[]): Promise<Pick<SharedTranscriptBundle, "transcriptVersion" | "generatedAtMs"> | null> {
  try {
    const bundle = sharedTranscriptBundleSchema.parse(JSON.parse(await readFile(path, "utf8")))
    return hasSameLines(bundle.segments, transcript) ? bundle : null
  } catch {
    return null
  }
}

export function sharedBundlePath(sourceRoot: string, fingerprint: string): string {
  return join(sourceRoot, sharedDirectoryName, `${fingerprint.toLowerCase()}.json`)
}

export function hasSameLines(left: Line[], right: Line[]): boolean {
  return left.length === right.length && left.every(({ startMs, endMs, text }, index) => {
    const other = right[index]!
    return startMs === other.startMs && endMs === other.endMs && text === other.text
  })
}

function materializeTopics(
  segments: SharedTranscriptBundle["segments"],
  topics: SharedTranscriptTopic[]
) {
  return topics.map((topic) => {
    const transcript = segments
      .filter((segment) => segment.startMs < topic.endMs && segment.endMs > topic.startMs)
      .map((segment) => segment.text.trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
    if (!transcript) throw new Error(`Shared topic at ${topic.startMs}ms has no transcript text`)
    return { ...topic, transcript }
  })
}

function assertTimeline(bundle: SharedTranscriptBundle): void {
  for (const [index, segment] of bundle.segments.entries()) {
    if (segment.endMs <= segment.startMs) throw new Error(`Invalid shared transcript segment ${index}`)
    if (index > 0 && segment.startMs < bundle.segments[index - 1]!.startMs) {
      throw new Error("Shared transcript segments are not ordered")
    }
  }
  for (const [index, topic] of bundle.topics.entries()) {
    if (topic.endMs <= topic.startMs) throw new Error(`Invalid shared topic ${index}`)
    // They can overlap a little, because captions of two people talking do.
    if (index > 0 && topic.startMs < bundle.topics[index - 1]!.startMs) throw new Error("Shared topics are not ordered")
  }
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT"
}
