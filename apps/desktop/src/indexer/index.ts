import { dirname, join } from "node:path"
import { mkdir } from "node:fs/promises"
import { countLegacyCaptions, importLegacyCaptions, openLibraryDatabase, Repository } from "@vod-search/database"
import {
  addFolderRequestSchema,
  captionLibraryId,
  enrichmentSettingsSchema,
  type EnrichmentSettings,
  isJobStageAllowed,
  type JobStage,
  listMediaRequestSchema,
  processingScheduleSchema,
  type ProcessingState,
  processingStateSchema,
  resourceModeSchema,
  retryJobRequestSchema,
  searchRequestSchema,
  setClipOutputFolderRequestSchema,
  setFolderSharingRequestSchema,
  speakerAssignProfileRequestSchema,
  speakerCreateProfileRequestSchema,
  speakerRenameProfileRequestSchema,
  type SpeakerAnalysis
} from "@vod-search/contracts"
import { chunkTranscript, SearchService } from "@vod-search/search"
import {
  BGE_EMBEDDING_VERSION,
  BgeEmbedder,
  canOfferCuda,
  CodexEnricher,
  defaultModelPackages,
  OpenCodeConnection,
  type TranscriptEnricher,
  ModelManager,
  pathExists,
  SHERPA_ENGINE_VERSION,
  SherpaManager,
  whisperCuda
} from "@vod-search/inference"
import { describeBlockedJob } from "./job-readiness.js"
import { detectVideoSpeakers, embedVideo, probeVideo, summarizeVideo, transcribeVideo } from "./job-runners.js"
import { LibraryFolders } from "./library-folders.js"
import { canonicalizePath, isPathWithin } from "./scanner.js"
import { JobScheduler, type JobRunners } from "./scheduler.js"
import { publishSharedMetadata } from "./shared-metadata.js"
import { useTemporaryFolder } from "./temporary-files.js"
import { threadCounts } from "./thread-counts.js"

interface RpcRequest {
  type: "request"
  id: string
  method: string
  payload: unknown
}

const databasePath = process.env.VOD_SEARCH_DB_PATH
if (!databasePath) throw new Error("VOD_SEARCH_DB_PATH is required")
await mkdir(dirname(databasePath), { recursive: true })
const database = openLibraryDatabase(databasePath)
const repository = new Repository(database.db)
repository.getEnrichmentSettings()
const search = new SearchService(repository)
const modelsPathFromEnvironment = process.env.VOD_SEARCH_MODELS_PATH
if (!modelsPathFromEnvironment) throw new Error("VOD_SEARCH_MODELS_PATH is required")
const modelsPath: string = modelsPathFromEnvironment
const packages = await canOfferCuda() ? [...defaultModelPackages, whisperCuda] : defaultModelPackages
const models = new ModelManager(modelsPath, packages, notifyModelsChanged)
let cudaUnavailable = false
const resourcesPath = process.env.VOD_SEARCH_RESOURCES_PATH
if (!resourcesPath) throw new Error("VOD_SEARCH_RESOURCES_PATH is required")
const sherpa = new SherpaManager(resourcesPath)
const workPath = join(dirname(modelsPath), "work")
await useTemporaryFolder(workPath)
repository.recoverRunningJobs()
repository.repairEmbeddingCoverage()
repository.cancelTranscriptionsBlockedByFailedProbe()
// The main process pauses again right away when the computer is still on battery.
if (repository.getProcessingState().reason === "battery") repository.setProcessingState({ paused: false, reason: null })
let embedder: BgeEmbedder | null = null
let embedderStarting: Promise<BgeEmbedder | null> | null = null
const openCode = new OpenCodeConnection(join(dirname(modelsPath), "opencode-workspace"))
let enricher: TranscriptEnricher | null = null
let enricherStarting = false
let enrichmentSetupError: string | null = null
let enrichmentGeneration = 0
let nextEnricherAttemptAt = 0
const scheduler = new JobScheduler(repository, findRunners, { libraryChanged: notifyLibraryChanged, jobsChanged: notifyJobsChanged })
const folders = new LibraryFolders(repository, {
  libraryChanged: notifyLibraryChanged,
  jobsChanged() {
    notifyJobsChanged()
    void scheduler.tick()
  }
})

process.parentPort.on("message", (event) => {
  const message = event.data as RpcRequest | { type: "shutdown" }
  if (message.type === "shutdown") void shutDown()
  else if (message.type === "request") void handleRequest(message)
})

process.parentPort.postMessage({ type: "event", name: "ready", payload: {
  path: database.path, skippedPath: database.skippedPath, legacyCaptions: countLegacyCaptions(database.skippedPath)
} })
void folders.start()
setInterval(() => { void scheduler.tick() }, 750).unref()

/** The main process waits two seconds, which is enough to stop a program and delete its audio. */
async function shutDown(): Promise<void> {
  setTimeout(() => process.exit(0), 1_500)
  await scheduler.stop()
  process.exit(0)
}

async function handleRequest(request: RpcRequest): Promise<void> {
  try {
    const result = await dispatch(request.method, request.payload)
    process.parentPort.postMessage({ type: "response", id: request.id, result })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.parentPort.postMessage({ type: "response", id: request.id, error: message })
  }
}

async function dispatch(method: string, payload: unknown): Promise<unknown> {
  switch (method) {
    case "enrichment:get-settings": return repository.getEnrichmentSettings()
    case "enrichment:set-settings": {
      const settings = repository.setEnrichmentSettings(enrichmentSettingsSchema.parse(payload))
      enrichmentGeneration += 1
      enricher = null
      enrichmentSetupError = null
      nextEnricherAttemptAt = 0
      notifyJobsChanged()
      return settings
    }
    case "enrichment:models": return openCode.listModels()
    case "enrichment:status": {
      const settings = repository.getEnrichmentSettings()
      return settings.provider === "off" ? { state: "off", message: "AI summaries are off. Local search is available." }
        : enrichmentSetupError ? { state: "error", message: enrichmentSetupError }
        : enricher ? { state: "ready", message: "Provider detected. Test connection to verify model access." }
        : { state: "checking", message: "Checking the selected provider…" }
    }
    case "enrichment:test": {
      const settings = enrichmentSettingsSchema.parse(payload)
      if (settings.provider === "off") throw new Error("Choose a summary provider first")
      const client = await createEnricher(settings)
      await client.enrichTranscript([{ segmentId: 0, text: "This is a CutScout connection test. No library transcript is included." }])
      return undefined
    }
    case "library:add-folder": {
      const input = addFolderRequestSchema.parse(payload)
      return folders.add(input.path, input.publishSharedMetadata)
    }
    case "library:import-captions": {
      if (!database.skippedPath) throw new Error("No older caption library was found.")
      const count = importLegacyCaptions(database.skippedPath, database.db, chunkTranscript)
      notifyLibraryChanged()
      void scheduler.tick()
      return count
    }
    case "library:list-folders": return repository.listSourceFolders()
    case "library:get-folder": return repository.getSourceFolder(String(payload))
    case "library:set-folder-sharing": {
      const input = setFolderSharingRequestSchema.parse(payload)
      repository.setSourceFolderSharing(input.folderId, input.publishSharedMetadata)
      if (input.publishSharedMetadata) await publishSourceFolder(input.folderId)
      await folders.rescan(input.folderId)
      return repository.getSourceFolder(input.folderId)
    }
    case "library:list-media": return repository.listMedia(listMediaRequestSchema.parse(payload))
    case "library:stats": return { ...repository.getStats(), meaning: repository.meaningCoverage(BGE_EMBEDDING_VERSION) }
    case "library:rescan": await folders.rescan(String(payload)); return undefined
    case "library:remove-folder": {
      const id = String(payload)
      if (id !== captionLibraryId) await folders.close(id)
      repository.removeSourceFolder(id)
      // Another source can still cover the video, in which case its job goes on.
      await Promise.all(scheduler.runningMediaIds
        .filter((mediaId) => !repository.hasMedia(mediaId))
        .map((mediaId) => scheduler.stopJob(mediaId)))
      notifyLibraryChanged()
      notifyJobsChanged()
      return undefined
    }
    case "clips:get-output-folder": return repository.getClipOutputFolder()
    case "clips:set-output-folder": {
      const input = setClipOutputFolderRequestSchema.parse(payload)
      const canonicalPath = await canonicalizePath(input.path)
      for (const folder of repository.listSourceFolders()) {
        if (folder.id === captionLibraryId) continue
        if (isPathWithin(await canonicalizePath(folder.path), canonicalPath)) {
          throw new Error(`${input.path} contains your source ${folder.path}. Choose a folder that holds only clips.`)
        }
      }
      const savedPath = repository.setClipOutputFolder(canonicalPath)
      folders.rescanAll()
      return savedPath
    }
    case "search:query": {
      const input = searchRequestSchema.parse(payload)
      let queryEmbedding: Float32Array | undefined
      try {
        if (!database.vectorSearchAvailable && input.mode === "semantic") throw new Error("The meaning index is unavailable. Exact words still works.")
        const activeEmbedder = input.mode === "keyword" || !database.vectorSearchAvailable ? null : await getEmbedder()
        queryEmbedding = activeEmbedder ? await activeEmbedder.embedQuery(input.query) : undefined
      } catch (error) {
        if (input.mode === "semantic") throw error
        console.warn("Meaning search is unavailable; using keyword search.", error)
      }
      return queryEmbedding && embedder ? search.searchMoments(input, queryEmbedding, embedder) : search.search(input)
    }
    case "jobs:list": {
      const [installations, ffprobe, ffmpeg, whisper] = await Promise.all([
        models.list(), findRuntimeExecutable("ffprobe"), findRuntimeExecutable("ffmpeg"), findRuntimeExecutable("whisper-cli")
      ])
      // Activity counts videos from this list. A video has about four jobs, so a smaller limit hides most of a large library.
      return repository.listJobs(5_000).map((job) => describeBlockedJob(job, installations, {
        ffprobe: Boolean(ffprobe), ffmpeg: Boolean(ffmpeg), whisper: Boolean(whisper)
      }))
    }
    case "jobs:retry": {
      repository.retryJob(retryJobRequestSchema.parse({ jobId: payload }).jobId)
      notifyJobsChanged()
      void scheduler.tick()
      return undefined
    }
    case "jobs:pause-all": {
      const reason = processingStateSchema.shape.reason.parse(payload)
      // Unplugging the charger must not turn a pause someone chose into one that ends by itself.
      if (reason === "manual" || !repository.getProcessingState().paused) setProcessingState({ paused: true, reason })
      return undefined
    }
    case "jobs:resume-all": setProcessingState({ paused: false, reason: null }); return undefined
    case "jobs:get-processing-state": return repository.getProcessingState()
    case "jobs:get-resource-mode": return repository.getResourceMode()
    case "jobs:set-resource-mode": repository.setResourceMode(resourceModeSchema.parse(payload)); return undefined
    case "jobs:get-processing-schedule": return repository.getProcessingSchedule()
    case "jobs:set-processing-schedule": {
      const schedule = repository.setProcessingSchedule(processingScheduleSchema.parse(payload))
      folders.startScheduledScans()
      notifyJobsChanged()
      return schedule
    }
    case "models:list": return (await models.list()).map((model) =>
      cudaUnavailable && model.modelId === whisperCuda.id && model.status === "installed"
        ? { ...model, error: "NVIDIA acceleration couldn’t start. Using the CPU until you restart CutScout." }
        : model)
    case "models:download": await models.install(String(payload)); return undefined
    case "models:cancel-download": models.cancel(String(payload)); return undefined
    case "speakers:status": return sherpa.status()
    case "speakers:review-queue": return repository.getSpeakerReviewQueue()
    case "speakers:create-profile": {
      const input = speakerCreateProfileRequestSchema.parse(payload)
      const profile = repository.createSpeakerProfile(input.mediaSpeakerId, input.name)
      notifyLibraryChanged()
      return profile
    }
    case "speakers:assign-profile": {
      const input = speakerAssignProfileRequestSchema.parse(payload)
      repository.assignMediaSpeakerProfile(input.mediaSpeakerId, input.profileId)
      notifyLibraryChanged()
      return undefined
    }
    case "speakers:rename-profile": {
      const input = speakerRenameProfileRequestSchema.parse(payload)
      const profile = repository.renameSpeakerProfile(input.profileId, input.name)
      notifyLibraryChanged()
      return profile
    }
    case "codex:refresh": {
      enricher = null
      nextEnricherAttemptAt = 0
      notifyJobsChanged()
      return undefined
    }
    case "media:path": return repository.getMediaPath(String(payload))
    case "media:file": {
      const path = repository.getMediaPath(String(payload))
      return path === null ? null : { path, version: repository.getMedia(String(payload)).quickFingerprint }
    }
    case "media:detail": {
      const mediaId = String(payload)
      return {
        media: repository.getMedia(mediaId),
        transcript: repository.getTranscript(mediaId),
        summaries: repository.getMediaSummaries(mediaId),
        speakers: repository.getMediaSpeakers(mediaId),
        speakerProfiles: repository.listSpeakerProfiles(),
        speakerAnalysis: await getSpeakerAnalysis(mediaId)
      }
    }
    default: throw new Error(`Unknown indexer method: ${method}`)
  }
}

function notifyLibraryChanged(): void {
  process.parentPort.postMessage({ type: "event", name: "library-changed" })
}

function notifyJobsChanged(): void {
  process.parentPort.postMessage({ type: "event", name: "jobs-changed" })
}

function notifyModelsChanged(): void {
  process.parentPort.postMessage({ type: "event", name: "models-changed" })
}

function setProcessingState(state: ProcessingState): void {
  repository.setProcessingState(state)
  notifyJobsChanged()
  void scheduler.tick()
}

process.on("exit", () => {
  openCode.close()
  database.close()
})

/** Brings the queue in line with what is installed, and returns the stages that can run now. */
async function findRunners(): Promise<JobRunners> {
  const [installations, ffprobePath, ffmpegPath, whisperPath] = await Promise.all([
    models.list(), findRuntimeExecutable("ffprobe"), findRuntimeExecutable("ffmpeg"), findRuntimeExecutable("whisper-cli")
  ])
  const isInstalled = (modelId: string): boolean =>
    installations.some((model) => model.modelId === modelId && model.status === "installed")
  const speakerRuntime = ffmpegPath ? await sherpa.runtime() : null
  // Account/CLI discovery must never hold up local ingestion or search.
  void refreshEnricher()
  const activeEnricher = enricher

  const canEmbed = database.vectorSearchAvailable && isInstalled("bge-small-en-v1.5")

  let reconciledJobs = repository.cancelTranscriptionsBlockedByFailedProbe()
  reconciledJobs += speakerRuntime ? repository.ensureDiarizationJobs(SHERPA_ENGINE_VERSION) : repository.cancelPendingJobsByStage("diarize")
  reconciledJobs += activeEnricher ? repository.ensureEnrichmentJobs(activeEnricher.version) : repository.cancelPendingJobsByStage("enrich")
  reconciledJobs += canEmbed ? repository.ensureEmbeddingJobs(BGE_EMBEDDING_VERSION) : repository.cancelPendingJobsByStage("embed")
  if (reconciledJobs > 0) notifyJobsChanged()

  const runners: JobRunners = {}
  if (ffprobePath) runners.probe = (job) => probeVideo(repository, { ffprobePath, ffmpegPath }, job)
  const whisper = installations.find((model) => model.modelId === "whisper-small-en" && model.status === "installed")
  const modelPath = models.getInstalledFile("whisper-small-en", "ggml-small.en.bin")
  if (whisper && modelPath && ffmpegPath && whisperPath) {
    const cuda = installations.find((model) => model.modelId === whisperCuda.id && model.status === "installed")
    const acceleration = !cudaUnavailable && cuda?.path ? {
      executable: join(cuda.path, "Release", "whisper-cli.exe"),
      onUnavailable(error: unknown) {
        console.warn("NVIDIA acceleration is unavailable. Using CPU transcription.", error)
        cudaUnavailable = true
        notifyModelsChanged()
      }
    } : undefined
    const fastCpuModel = !process.env.VOD_SEARCH_WHISPER_PATH && process.platform === "win32" ? {
      quantizer: join(dirname(whisperPath), "whisper-quantize.exe"),
      cachePath: join(workPath, "small.en-q8.bin")
    } : undefined
    runners.transcribe = (job) => transcribeVideo(repository, {
      ffmpegPath, whisperPath, modelPath, modelVersion: whisper.version, acceleration, fastCpuModel
    }, job)
  }
  if (speakerRuntime && ffmpegPath) runners.diarize = (job) => detectVideoSpeakers(repository, { ...speakerRuntime, ffmpegPath }, job)
  if (activeEnricher) {
    runners.enrich = (job) => summarizeVideo(repository, activeEnricher, () => configuredEnrichmentVersion(repository.getEnrichmentSettings()), job)
  }
  if (canEmbed) {
    runners.embed = async (job) => {
      const activeEmbedder = await getEmbedder()
      if (!activeEmbedder) throw new Error("Meaning search is not installed.")
      return embedVideo(repository, activeEmbedder, job)
    }
  }
  const schedule = repository.getProcessingSchedule()
  for (const stage of Object.keys(runners) as JobStage[]) {
    if (!isJobStageAllowed(schedule, stage)) delete runners[stage]
  }
  return runners
}

async function getSpeakerAnalysis(mediaId: string): Promise<SpeakerAnalysis> {
  if (repository.getDiarizationVersion(mediaId) === SHERPA_ENGINE_VERSION) {
    return { state: "ready", error: null }
  }
  // Without speech there are no voices to tell apart.
  const hasNoSpeech = repository.getMedia(mediaId).hasAudio === false ||
    (repository.getMediaJob(mediaId, "transcribe")?.status === "succeeded" && repository.getTranscriptVersion(mediaId) === null)
  if (hasNoSpeech) return { state: "ready", error: null }
  const job = repository.getMediaJob(mediaId, "diarize")
  if (job?.status === "running") return { state: "running", error: null }
  if (job?.status === "failed") return { state: "failed", error: job.error }
  if (job?.status === "queued") return { state: "queued", error: null }
  const engine = await sherpa.status()
  if (engine.state === "ready") return { state: "queued", error: null }
  return { state: "setup-required", error: engine.error }
}

async function getEmbedder(): Promise<BgeEmbedder | null> {
  if (embedder) return embedder
  if (embedderStarting) return embedderStarting
  embedderStarting = (async () => {
    const installation = (await models.list()).find((model) => model.modelId === "bge-small-en-v1.5")
    if (installation?.status !== "installed" || !installation.path) return null
    const instance = new BgeEmbedder(installation.path, () => threadCounts(repository.getResourceMode()).embed)
    await instance.start()
    embedder = instance
    return instance
  })().finally(() => { embedderStarting = null })
  return embedderStarting
}

function configuredEnrichmentVersion(settings: EnrichmentSettings): string | null {
  if (settings.provider === "off") return null
  return settings.provider === "codex"
    ? `codex-cli:${settings.model}:${settings.reasoningEffort}:vod-transcript-topics-v3`
    : `opencode:${settings.model}:vod-transcript-topics-v3`
}

async function createEnricher(settings: EnrichmentSettings): Promise<TranscriptEnricher> {
  if (settings.provider === "opencode") {
    const available = await openCode.listModels()
    if (!available.some((model) => model.id === settings.model)) throw new Error("Connect this provider in OpenCode, then choose one of its available models.")
    return openCode.createEnricher(settings.model)
  }
  const command = await findCodexCommand()
  const instance = new CodexEnricher()
  await instance.start({
    workspacePath: join(dirname(modelsPath), "codex-workspace"),
    executablePath: command.executablePath,
    executablePrefixArgs: command.prefixArgs,
    model: settings.model,
    reasoningEffort: settings.reasoningEffort
  })
  const status = await instance.probe()
  if (!status.installed || !status.authenticated) throw new Error("Install and sign in to Codex, choose OpenCode, or turn AI summaries off.")
  return instance
}

async function refreshEnricher(): Promise<void> {
  if (enricher || enricherStarting || Date.now() < nextEnricherAttemptAt) return
  const settings = repository.getEnrichmentSettings()
  if (settings.provider === "off") return
  const generation = enrichmentGeneration
  enricherStarting = true
  try {
    const instance = await createEnricher(settings)
    if (generation !== enrichmentGeneration) return
    enricher = instance
    enrichmentSetupError = null
  } catch (error) {
    if (generation !== enrichmentGeneration) return
    nextEnricherAttemptAt = Date.now() + 30_000
    const message = error instanceof Error ? error.message : String(error)
    if (message !== enrichmentSetupError) {
      enrichmentSetupError = message
      notifyJobsChanged()
    }
  } finally {
    enricherStarting = false
  }
}

type RuntimeExecutable = "ffmpeg" | "ffprobe" | "whisper-cli"

async function findRuntimeExecutable(name: RuntimeExecutable): Promise<string | null> {
  const override = {
    ffmpeg: process.env.VOD_SEARCH_FFMPEG_PATH,
    ffprobe: process.env.VOD_SEARCH_FFPROBE_PATH,
    "whisper-cli": process.env.VOD_SEARCH_WHISPER_PATH
  }[name]
  const resourcesPath = process.env.VOD_SEARCH_RESOURCES_PATH
  const packagedRelativePath = name === "whisper-cli"
    ? join("runtime", "windows", "whisper", "Release", "whisper-cli.exe")
    : join("runtime", "windows", "ffmpeg", "bin", `${name}.exe`)
  const candidates = [
    override,
    resourcesPath ? join(resourcesPath, packagedRelativePath) : undefined,
    resourcesPath ? join(resourcesPath, "runtime", process.platform, name) : undefined
  ].filter((value): value is string => Boolean(value))
  for (const candidate of candidates) {
    if (await pathExists(candidate)) return candidate
  }
  return null
}

async function findCodexCommand(): Promise<{ executablePath: string; prefixArgs: string[] }> {
  const prefixArgs = parseCodexPrefixArgs(process.env.VOD_SEARCH_CODEX_PREFIX_ARGS)
  const candidates = [process.env.VOD_SEARCH_CODEX_PATH, process.env.VOD_SEARCH_CODEX_MANAGED_PATH]
  for (const candidate of candidates) {
    if (!candidate || !await pathExists(candidate)) continue
    return {
      executablePath: candidate,
      prefixArgs: candidate === process.env.VOD_SEARCH_CODEX_PATH ? prefixArgs : []
    }
  }
  return { executablePath: process.platform === "win32" ? "codex.exe" : "codex", prefixArgs: [] }
}

function parseCodexPrefixArgs(value: string | undefined): string[] {
  if (!value) return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) && parsed.every((item) => typeof item === "string") ? parsed : []
  } catch {
    return []
  }
}

async function publishSourceFolder(folderId: string): Promise<void> {
  for (let offset = 0; ; offset += 500) {
    const batch = repository.listMedia({ sourceFolderId: folderId, offset, limit: 500 })
    for (const media of batch) {
      try {
        await publishSharedMetadata(repository, media.id)
      } catch (error) {
        console.warn(`Shared CutScout metadata could not be published for ${media.id}:`, error)
      }
    }
    if (batch.length < 500) return
  }
}
