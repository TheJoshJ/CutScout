import { availableParallelism } from "node:os"
import { youtubeId, type JobStage } from "@vod-search/contracts"
import type { Repository } from "@vod-search/database"
import { pathExists } from "@vod-search/inference"

export interface JobContext {
  mediaId: string
  signal: AbortSignal
  onProgress: (progress: number) => void
}

/** "queued" runs the job again, for a video that changed while it was being processed. */
export type JobOutcome = "succeeded" | "cancelled" | "queued"
export type JobRunner = (context: JobContext) => Promise<JobOutcome>
export type JobRunners = Partial<Record<JobStage, JobRunner>>

const progressIntervalMs = 1_000

/** File probes can overlap. The heavier jobs still have the machine to themselves. */
export class JobScheduler {
  private readonly current = new Map<string, { controller: AbortController; finished: Promise<void> }>()
  private ticking = false
  private stopped = false
  private runnableStages = ""

  constructor(
    private readonly repository: Repository,
    /** Brings the queue up to date and returns what can run right now. */
    private readonly findRunners: () => Promise<JobRunners>,
    private readonly notify: { jobsChanged: () => void; libraryChanged: () => void }
  ) {}

  get runningMediaIds(): string[] {
    return [...this.current.keys()]
  }

  /** Runs jobs until none can start. Does nothing while an earlier call is still busy. */
  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      while (await this.runNextBatch()) { /* The next batch starts at once. */ }
    } catch (error) {
      console.error("The job queue stopped and will be tried again:", error)
    } finally {
      this.ticking = false
    }
  }

  /** A removed folder can own several probes. Let work on other folders finish. */
  async stopJob(mediaId: string): Promise<void> {
    const job = this.current.get(mediaId)
    job?.controller.abort()
    await job?.finished
  }

  async stop(): Promise<void> {
    this.stopped = true
    await Promise.all(this.runningMediaIds.map((id) => this.stopJob(id)))
  }

  private async runNextBatch(): Promise<boolean> {
    const runners = await this.findRunners()
    const stages = Object.keys(runners) as JobStage[]
    // A finished download or an opened schedule window changes what waiting jobs are waiting for.
    if (stages.join() !== this.runnableStages) {
      this.runnableStages = stages.join()
      this.notify.jobsChanged()
    }
    if (this.stopped || stages.length === 0 || this.repository.getProcessingState().paused) return false
    const job = this.repository.claimNextJob(stages)
    if (!job?.mediaId) return false
    const running = [this.run(job.id, job.mediaId, runners[job.stage]!)]
    try {
      if (job.stage === "probe") {
        const mode = this.repository.getResourceMode()
        const limit = Math.min(availableParallelism(), mode === "low" ? 1 : mode === "normal" ? 4 : 6)
        while (running.length < limit && !this.stopped && !this.repository.getProcessingState().paused) {
          const next = this.repository.claimNextJob(["probe"])
          if (!next?.mediaId) break
          running.push(this.run(next.id, next.mediaId, runners.probe!))
        }
      }
      this.notify.jobsChanged()
    } finally {
      // Even if claiming or recording a job fails, finish all active probes before the next tick.
      const results = await Promise.allSettled(running)
      this.notify.jobsChanged()
      const failed = results.find((result) => result.status === "rejected")
      if (failed) throw failed.reason
    }
    return true
  }

  private async run(jobId: string, mediaId: string, runner: JobRunner): Promise<void> {
    const controller = new AbortController()
    let finish!: () => void
    this.current.set(mediaId, { controller, finished: new Promise((resolve) => { finish = resolve }) })
    try {
      const status = await runner({ mediaId, signal: controller.signal, onProgress: this.progressReporter(jobId, controller.signal) })
      this.repository.updateJob(jobId, { status, progress: status === "succeeded" ? 1 : 0, error: null })
      this.notify.libraryChanged()
    } catch (error) {
      if (controller.signal.aborted) {
        this.repository.updateJob(jobId, { status: "queued", progress: 0 })
      } else if (await this.isFileGone(mediaId)) {
        // A renamed file or an unplugged drive is not a failure: the job waits until a scan finds the video.
        this.repository.markMediaMissing(mediaId)
        this.repository.updateJob(jobId, { status: "queued", progress: 0 })
        this.notify.libraryChanged()
      } else {
        this.repository.updateJob(jobId, { status: "failed", error: error instanceof Error ? error.message : String(error) })
      }
    } finally {
      this.current.delete(mediaId)
      finish()
    }
  }

  private progressReporter(jobId: string, signal: AbortSignal): (progress: number) => void {
    let reportedAt = 0
    return (progress) => {
      if (signal.aborted || Date.now() - reportedAt < progressIntervalMs) return
      reportedAt = Date.now()
      try {
        this.repository.updateJob(jobId, { progress: Math.max(0.02, Math.min(0.95, progress)) })
        this.notify.jobsChanged()
      } catch (error) {
        // Called from process output handlers, where a full disk would otherwise end the indexer.
        console.warn("Progress could not be saved:", error)
      }
    }
  }

  private async isFileGone(mediaId: string): Promise<boolean> {
    if (youtubeId(mediaId)) return false
    const path = this.repository.getMediaPath(mediaId)
    return path === null || !await pathExists(path)
  }
}
