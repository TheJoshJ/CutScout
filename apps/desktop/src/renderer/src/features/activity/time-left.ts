import { estimateRemainingMs, type ProgressSample } from "@/lib/processing"
import { useApp } from "@/state/app-store"
import type { Job } from "@vod-search/contracts"

const firstSeen = new Map<string, ProgressSample>()

// Watches from the start of the app, so an estimate is usually ready when Activity opens.
useApp.subscribe((state, previous) => {
  if (state.jobs === previous.jobs) return
  const running = state.jobs.filter((job) => job.status === "running")
  const keys = new Set(running.map(attemptKey))
  for (const key of firstSeen.keys()) if (!keys.has(key)) firstSeen.delete(key)
  for (const job of running) {
    const first = firstSeen.get(attemptKey(job))
    // Progress before the first report is a placeholder, not a measurement.
    if (job.progress > 0 && (!first || job.progress < first.progress)) firstSeen.set(attemptKey(job), { progress: job.progress, atMs: job.updatedAtMs })
  }
})

/** "About 12 minutes left", or null while there is too little to go on. */
export function describeTimeLeft(job: Job): string | null {
  const first = firstSeen.get(attemptKey(job))
  const remaining = first ? estimateRemainingMs(first, { progress: job.progress, atMs: job.updatedAtMs }) : null
  if (remaining === null) return null
  const minutes = Math.round(remaining / 60_000)
  if (minutes < 1) return "Less than a minute left"
  if (minutes < 60) return `About ${minutes} ${minutes === 1 ? "minute" : "minutes"} left`
  const hours = Math.round(minutes / 30) / 2
  return `About ${hours} ${hours === 1 ? "hour" : "hours"} left`
}

function attemptKey(job: Job): string {
  return `${job.id}:${job.attempts}`
}
