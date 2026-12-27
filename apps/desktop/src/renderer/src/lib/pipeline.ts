import type { Job, JobStage, MediaAsset } from "@vod-search/contracts"

/** "stranded" waits for a missing file to come back. */
export type StepState = "done" | "running" | "waiting" | "blocked" | "stranded" | "failed" | "skipped"

export interface PipelineStep {
  stage: JobStage
  label: string
  state: StepState
  job: Job
}

export interface MediaPipeline {
  mediaId: string | null
  steps: PipelineStep[]
  state: "running" | "waiting" | "stranded" | "failed" | "done"
  /** The step worth describing: the failed, running or next one. */
  current: PipelineStep | null
  updatedAtMs: number
}

const stageOrder: JobStage[] = ["probe", "subtitles", "transcribe", "chunk", "embed", "diarize", "enrich", "preview"]
const stageLabels: Record<JobStage, string> = {
  probe: "Read file",
  subtitles: "Subtitles",
  transcribe: "Transcribe",
  chunk: "Index",
  embed: "Meaning search",
  diarize: "Speakers",
  enrich: "Summaries",
  preview: "Preview"
}

export function stageName(stage: JobStage): string {
  return stageLabels[stage]
}

/**
 * One entry per video, because people think about videos rather than job rows.
 * Jobs are fetched again about once a second. Entries that did not change are
 * taken from `previous`, so only the rows that show new work render again.
 */
export function groupPipelines(jobs: Job[], previous: MediaPipeline[] = []): MediaPipeline[] {
  const known = new Map(previous.map((pipeline) => [pipeline.mediaId, pipeline]))
  const byMedia = new Map<string | null, Job[]>()
  for (const job of jobs) {
    const group = byMedia.get(job.mediaId)
    if (group) group.push(job)
    else byMedia.set(job.mediaId, [job])
  }
  return [...byMedia].map(([mediaId, group]) => {
    group.sort((left, right) => stageOrder.indexOf(left.stage) - stageOrder.indexOf(right.stage))
    const before = known.get(mediaId)
    if (before && before.steps.length === group.length && before.steps.every((step, index) => sameJob(step.job, group[index]!))) return before
    const steps = group.map((job): PipelineStep => ({ stage: job.stage, label: stageLabels[job.stage], state: stepState(job), job }))
    const failed = steps.find((step) => step.state === "failed")
    const running = steps.find((step) => step.state === "running")
    const pending = steps.find((step) => step.state === "waiting" || step.state === "blocked")
    const stranded = steps.find((step) => step.state === "stranded")
    return {
      mediaId,
      steps,
      state: running ? "running" as const : failed ? "failed" as const : pending ? "waiting" as const : stranded ? "stranded" as const : "done" as const,
      current: running ?? failed ?? pending ?? stranded ?? null,
      updatedAtMs: Math.max(...group.map((job) => job.updatedAtMs))
    }
  }).sort((left, right) => pipelineOrder[left.state] - pipelineOrder[right.state] || right.updatedAtMs - left.updatedAtMs)
}

const pipelineOrder: Record<MediaPipeline["state"], number> = { running: 0, failed: 1, waiting: 2, stranded: 3, done: 4 }

/** Every change to a job moves updatedAtMs, except what holds it back, which is worked out on each read. */
function sameJob(left: Job, right: Job): boolean {
  return left.id === right.id && left.updatedAtMs === right.updatedAtMs && left.status === right.status && left.blockedReason === right.blockedReason && left.fileMissing === right.fileMissing
}

function stepState(job: Job): StepState {
  if (job.fileMissing) return "stranded"
  if (job.status === "succeeded") return "done"
  if (job.status === "running") return "running"
  if (job.status === "failed") return "failed"
  if (job.status === "cancelled") return "skipped"
  return job.blockedReason ? "blocked" : "waiting"
}

export interface MediaStatus {
  state: "searchable" | "working" | "waiting" | "attention" | "silent" | "missing"
  label: string
  /** 0-100 while a step reports progress. */
  progress: number | null
}

const searchableStages = new Set<MediaAsset["highestCompletedStage"]>(["chunked", "embedded", "enriched", "ready"])

/** What a person wants to know about a video in the library: can I search it yet? */
export function describeMedia(media: MediaAsset, pipeline: MediaPipeline | undefined): MediaStatus {
  if (media.availability === "missing") return { state: "missing", label: "File missing", progress: null }
  if (searchableStages.has(media.highestCompletedStage)) return { state: "searchable", label: "Searchable", progress: null }
  if (media.hasAudio === false) return { state: "silent", label: "No audio track", progress: null }
  const current = pipeline?.current
  if (current?.state === "failed") {
    return { state: "attention", label: current.stage === "probe" ? "Couldn’t read file" : `${current.label} failed`, progress: null }
  }
  if (current?.state === "running") {
    return { state: "working", label: current.stage === "transcribe" ? "Transcribing" : current.stage === "probe" ? "Reading file" : current.label, progress: Math.round(current.job.progress * 100) }
  }
  if (current?.state === "blocked") return { state: "waiting", label: current.stage === "transcribe" ? "Needs speech recognition" : "Setup needed", progress: null }
  if (current) return { state: "waiting", label: "Waiting", progress: null }
  if (pipeline?.steps.some((step) => step.stage === "transcribe" && step.state === "done")) {
    return { state: "silent", label: "No speech found", progress: null }
  }
  return { state: "waiting", label: "Waiting", progress: null }
}
