import type { Job, ModelInstallation } from "@vod-search/contracts"

export function describeBlockedJob(job: Job, models: ModelInstallation[], runtimes: {
  ffprobe: boolean
  ffmpeg: boolean
  whisper: boolean
}): Job {
  if (job.status !== "queued") return job
  let blockedReason: string | undefined
  if (job.stage === "probe" && !runtimes.ffprobe) {
    blockedReason = "Media inspection is missing from this build. Reinstall CutScout to restore it."
  } else if (job.stage === "transcribe") {
    if (!runtimes.ffmpeg || !runtimes.whisper) {
      blockedReason = "The speech runtime is missing from this build. Reinstall CutScout to restore it."
    } else if (!models.some((model) => model.modelId === "whisper-small-en" && model.status === "installed")) {
      blockedReason = "Speech recognition needs a one-time download. Get it in Settings, or put a subtitle file next to the video."
    }
  } else if (job.stage === "embed" && !models.some((model) => model.modelId === "bge-small-en-v1.5" && model.status === "installed")) {
    blockedReason = "Search by meaning needs a one-time download. Get it in Settings. Searching for exact words works without it."
  }
  return blockedReason ? { ...job, blockedReason } : job
}
