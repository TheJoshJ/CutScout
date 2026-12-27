import {
  isJobStageAllowed, nextProcessingWindowStart, scheduleGroupForJobStage,
  type Job, type JobStage, type MediaAsset, type ModelInstallation, type ProcessingSchedule, type ProcessingState
} from "@vod-search/contracts"
import { formatNextScheduleStart } from "./format"
import { stageName, type MediaPipeline, type PipelineStep } from "./pipeline"
import { cleanMediaTitle } from "./search-workflow"

export interface ProcessingSummary {
  state: "idle" | "working" | "waiting" | "paused" | "blocked"
  title: string
  detail: string | null
  /** 0-100 for the step that is running now. */
  progress: number | null
  /** Videos that still have work that can run. */
  remaining: number
  /** Videos that stopped with an error. */
  failed: number
  /** Videos that need more work, but whose file is missing. */
  stranded: number
}

/** One plain sentence about what the background work is doing right now. */
export function summarizeProcessing({ pipelines, mediaById, processing, schedule, at = new Date() }: {
  pipelines: MediaPipeline[]
  mediaById: Map<string, MediaAsset>
  processing: ProcessingState
  schedule: ProcessingSchedule
  at?: Date
}): ProcessingSummary {
  const failed = pipelines.filter((pipeline) => pipeline.state === "failed").length
  const waiting = pipelines.flatMap((pipeline) => pipeline.steps.filter((step) => step.state === "waiting").map((step) => step.job))
  const running = pipelines.find((pipeline) => pipeline.state === "running")
  const remaining = pipelines.filter((pipeline) => pipeline.steps.some((step) => step.state === "waiting" || step.state === "running")).length
  const stranded = pipelines.filter((pipeline) => pipeline.state === "stranded").length
  const base = { remaining, failed, stranded, progress: null }

  if (processing.paused) {
    return { ...base, state: "paused", title: processing.reason === "battery" ? "Paused on battery" : "Paused", detail: running ? "Finishing the current step" : remaining ? `${countVideos(remaining)} left` : null }
  }
  if (running?.current) {
    const media = running.mediaId ? mediaById.get(running.mediaId) : undefined
    return {
      ...base,
      state: "working",
      title: `${stageVerb(running.current.job)}${remaining > 1 ? `, ${(remaining - 1).toLocaleString()} more` : ""}`,
      detail: media ? cleanMediaTitle(media.displayName) : null,
      progress: Math.round(running.current.job.progress * 100)
    }
  }
  if (waiting.length > 0) {
    const allowed = waiting.some((job) => isJobStageAllowed(schedule, job.stage, at))
    return { ...base, state: "waiting", title: `${countVideos(remaining)} waiting`, detail: allowed ? "Starting soon" : capitalize(nextStart(waiting, schedule, at)) }
  }
  if (pipelines.some((pipeline) => pipeline.steps.some((step) => step.state === "blocked"))) {
    return { ...base, state: "blocked", title: "Setup needed", detail: "Videos need a download" }
  }
  return { ...base, state: "idle", title: stranded > 0 ? missingFiles(stranded) : "Up to date", detail: null }
}

function stageVerb(job: Job): string {
  const verbs: Partial<Record<Job["stage"], string>> = {
    probe: "Reading files", subtitles: "Importing subtitles", transcribe: "Transcribing", chunk: "Indexing",
    embed: "Learning meanings", diarize: "Telling voices apart", enrich: "Summarizing"
  }
  return verbs[job.stage] ?? stageName(job.stage)
}

/** "starts at 10:00 PM", for work the schedule holds back. */
function nextStart(jobs: Job[], schedule: ProcessingSchedule, at: Date): string {
  const starts = jobs.flatMap((job) => {
    const group = scheduleGroupForJobStage(job.stage)
    const next = group ? nextProcessingWindowStart(schedule[group], at) : null
    return next ? [next.getTime()] : []
  })
  return starts.length === 0 ? "starts later" : formatNextScheduleStart(new Date(Math.min(...starts)))
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** What each stage does, to follow "Waiting to" and "Couldn’t". */
const stageTasks: Record<JobStage, string> = {
  probe: "read the file", subtitles: "import its subtitles", transcribe: "transcribe", chunk: "index the transcript",
  embed: "prepare meaning search", diarize: "tell voices apart", enrich: "summarize", preview: "make a preview"
}

/** One sentence about the step a video is at. Null once nothing is left to do. */
export function describeStep(step: PipelineStep | null, { processing, schedule, at = new Date() }: {
  processing: ProcessingState
  schedule: ProcessingSchedule
  at?: Date
}): string | null {
  if (!step || step.state === "done" || step.state === "skipped") return null
  if (step.state === "running") return stageVerb(step.job)
  if (step.state === "failed") return `Couldn’t ${stageTasks[step.stage]}`
  if (step.state === "stranded") return "Continues when the file is back"
  if (step.state === "blocked") return step.stage === "transcribe" ? "Needs speech recognition" : step.stage === "embed" ? "Needs the meaning search download" : "Needs setup"
  if (processing.paused) return "Paused"
  if (isHeldBySchedule(step, schedule, at)) return `${stageVerb(step.job)} ${nextStart([step.job], schedule, at)}`
  return `Waiting to ${stageTasks[step.stage]}`
}

/** True for work that could run now if its daily window were open. */
export function isHeldBySchedule(step: PipelineStep, schedule: ProcessingSchedule, at = new Date()): boolean {
  return step.state === "waiting" && !isJobStageAllowed(schedule, step.stage, at)
}

const failureReasons: Array<[RegExp, string]> = [
  [/no longer available|currently unavailable|no such file|cannot find the (?:file|path)/i, "The file isn’t there. Connect its drive or put it back, then try again."],
  [/no space left|ENOSPC|not enough space/i, "The disk is full. Free some space, then try again."],
  [/permission denied|EACCES|EPERM|EBUSY|used by another process/i, "Another program is using the file, or Windows won’t allow it to be read."],
  [/moov atom not found|invalid data found|EBML header|end of file/i, "The file is damaged, or it is still being recorded."],
  [/does not contain any stream|matches no streams|no audio/i, "The video has no sound."],
  [/empty transcript/i, "No speech was found in it."],
  [/not enough speech/i, "There is too little speech to tell voices apart."],
  [/transcript (?:cannot exceed|is too large|is too long|is longer than)/i, "The transcript is too long to summarize."],
  [/usage limit|rate.?limit|\b429\b|quota/i, "The AI service has reached its limit. Try again later."]
]

/** A failure in plain words. The indexer starts most errors with a sentence for people; the rest is technical detail. */
export function explainFailure(error: string | null): string {
  const known = failureReasons.find(([pattern]) => pattern.test(error ?? ""))?.[1]
  const sentence = error?.match(/^[A-Z].*\.(?=\r?\n|$)/)?.[0]
  return known ?? sentence ?? "It stopped with an unexpected error."
}

/** Something to install before a group of videos can continue. */
export interface SetupNeed {
  stage: JobStage
  videos: number
  reason: string
  /** The download that fixes it, when there is one. */
  model: ModelInstallation | undefined
}

export function findSetupNeeds(pipelines: MediaPipeline[], models: ModelInstallation[]): SetupNeed[] {
  const needs = new Map<JobStage, SetupNeed>()
  for (const { steps } of pipelines) {
    for (const { stage, state, job } of steps) {
      if (state !== "blocked") continue
      const need = needs.get(stage)
      if (need) { need.videos += 1; continue }
      const role = stage === "transcribe" ? "transcription" : stage === "embed" ? "embedding" : null
      needs.set(stage, {
        stage, videos: 1, reason: job.blockedReason ?? "",
        model: models.find((model) => model.role === role && model.status !== "installed")
      })
    }
  }
  return [...needs.values()]
}

const claimOrder: JobStage[] = ["probe", "transcribe", "embed", "diarize", "enrich"]

/** Waiting videos in the order they will be worked on. Those that cannot start yet come last. */
export function sortWaiting(pipelines: MediaPipeline[], schedule: ProcessingSchedule, at = new Date()): MediaPipeline[] {
  const rank = ({ current }: MediaPipeline): number => {
    if (!current || current.state === "blocked") return 200
    return claimOrder.indexOf(current.stage) + (isJobStageAllowed(schedule, current.stage, at) ? 0 : 100)
  }
  return pipelines.map((pipeline) => ({ pipeline, rank: rank(pipeline), job: pipeline.current?.job }))
    .sort((left, right) => left.rank - right.rank || (right.job?.priority ?? 0) - (left.job?.priority ?? 0) || (left.job?.createdAtMs ?? 0) - (right.job?.createdAtMs ?? 0))
    .map(({ pipeline }) => pipeline)
}

export interface ProgressSample {
  progress: number
  atMs: number
}

/** Time left for a running step, from how fast it has moved. Null until there is enough to go on. */
export function estimateRemainingMs(first: ProgressSample, latest: ProgressSample): number | null {
  const elapsed = latest.atMs - first.atMs
  const moved = latest.progress - first.progress
  return elapsed < 20_000 || moved < 0.02 ? null : elapsed / moved * (1 - latest.progress)
}

export function missingFiles(count: number): string {
  return `${countVideos(count)} ${count === 1 ? "is missing its file" : "are missing their files"}`
}

export function countVideos(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? "video" : "videos"}`
}
