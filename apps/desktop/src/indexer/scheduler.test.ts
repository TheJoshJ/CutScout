import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { availableParallelism, tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { openDatabase, Repository, type VodDatabase } from "@vod-search/database"
import { JobScheduler, type JobRunner, type JobRunners } from "./scheduler.js"

let root: string
let database: VodDatabase
let repository: Repository
let folderId: string
const notify = { jobsChanged: vi.fn(), libraryChanged: vi.fn() }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "vod-search-scheduler-"))
  database = openDatabase(":memory:")
  repository = new Repository(database.db)
  folderId = repository.addSourceFolder(root, root).id
  vi.clearAllMocks()
})
afterEach(() => {
  database.close()
  rmSync(root, { recursive: true, force: true })
})

describe("JobScheduler", () => {
  it.each([["low", 1], ["normal", 4], ["high", 6]] as const)("bounds simultaneous %s probes and keeps transcription serial", async (mode, limit) => {
    repository.setResourceMode(mode)
    const ids = Array.from({ length: 9 }, (_, index) => addVideo(`${index}.mp4`))
    for (const id of ids) repository.enqueueJob(id, "transcribe")
    let peak = 0
    let running = 0
    let transcribing = 0
    let peakTranscribing = 0
    const queue = scheduler({
      probe: async () => {
        peak = Math.max(peak, ++running)
        await Promise.resolve()
        running--
        return "succeeded"
      },
      transcribe: async () => {
        peakTranscribing = Math.max(peakTranscribing, ++transcribing + running)
        await Promise.resolve()
        transcribing--
        return "succeeded"
      }
    })
    await queue.tick()
    expect(peak).toBe(Math.min(availableParallelism(), limit))
    expect(peakTranscribing).toBe(1)
    expect(statuses()).toEqual(Array(18).fill("succeeded"))
  })

  it("aborts all active probes at shutdown and leaves the rest queued", async () => {
    for (let index = 0; index < 6; index++) addVideo(`${index}.mp4`)
    const queue = scheduler({ probe: untilAborted })
    const ticking = queue.tick()
    await vi.waitFor(() => expect(queue.runningMediaIds).toHaveLength(Math.min(availableParallelism(), 4)))
    await queue.stop()
    await ticking
    expect(queue.runningMediaIds).toEqual([])
    expect(statuses()).toEqual(Array(6).fill("queued"))
  })

  it("starts the next job as soon as one finishes", async () => {
    addVideo("a.mp4")
    addVideo("b.mp4")
    const probe = vi.fn<JobRunner>(async () => "succeeded")
    await scheduler({ probe }).tick()
    expect(probe).toHaveBeenCalledTimes(2)
    expect(statuses()).toEqual(["succeeded", "succeeded"])
  })

  it("reports changes only when something changed", async () => {
    const idle = scheduler({ probe: async () => "succeeded" })
    await idle.tick()
    expect(notify.jobsChanged).toHaveBeenCalledTimes(1)
    await idle.tick()
    await idle.tick()
    expect(notify.jobsChanged).toHaveBeenCalledTimes(1)
  })

  it("claims nothing while paused and lets the running job finish", async () => {
    addVideo("a.mp4")
    addVideo("b.mp4")
    const queue = scheduler({ probe: async () => {
      repository.setProcessingState({ paused: true, reason: "manual" })
      return "succeeded"
    } })
    await queue.tick()
    expect(statuses().sort()).toEqual(["queued", "succeeded"])
    repository.setProcessingState({ paused: false, reason: null })
    await queue.tick()
    expect(statuses()).toEqual(["succeeded", "succeeded"])
  })

  it("limits progress updates to about one per second", async () => {
    addVideo("a.mp4")
    await scheduler({ probe: async ({ onProgress }) => {
      notify.jobsChanged.mockClear()
      for (let step = 0; step < 50; step += 1) onProgress(step / 50)
      expect(notify.jobsChanged).toHaveBeenCalledTimes(1)
      return "succeeded"
    } }).tick()
    expect(statuses()).toEqual(["succeeded"])
  })

  it("stops the running job, even when its source was removed", async () => {
    const id = addVideo("a.mp4")
    const queue = scheduler({ probe: untilAborted })
    const ticking = queue.tick()
    await vi.waitFor(() => expect(queue.runningMediaIds).toEqual([id]))
    repository.removeSourceFolder(folderId)
    await queue.stopJob(id)
    expect(queue.runningMediaIds).toEqual([])
    await ticking
    expect(repository.listJobs()).toEqual([])
  })

  it("puts an interrupted job back in the queue", async () => {
    addVideo("a.mp4")
    const queue = scheduler({ probe: untilAborted })
    const ticking = queue.tick()
    await vi.waitFor(() => expect(queue.runningMediaIds).toHaveLength(1))
    await queue.stop()
    await ticking
    expect(statuses()).toEqual(["queued"])
  })

  it("waits instead of failing when the file is gone", async () => {
    const mediaId = addVideo("a.mp4")
    rmSync(join(root, "a.mp4"))
    await scheduler({ probe: async () => { throw new Error("No such file") } }).tick()
    expect(repository.getMedia(mediaId).availability).toBe("missing")
    expect(repository.getMediaJob(mediaId, "probe")).toMatchObject({ status: "queued", error: null })
  })

  it("records a failure and carries on", async () => {
    addVideo("a.mp4")
    addVideo("b.mp4")
    await scheduler({ probe: async () => { throw new Error("Unreadable") } }).tick()
    expect(repository.listJobs()).toMatchObject([{ status: "failed", error: "Unreadable" }, { status: "failed", error: "Unreadable" }])
  })

  it("survives a queue that cannot be read and tries again", async () => {
    addVideo("a.mp4")
    const silence = vi.spyOn(console, "error").mockImplementation(() => undefined)
    let attempts = 0
    const queue = new JobScheduler(repository, async () => {
      if (attempts++ === 0) throw new Error("disk is full")
      return { probe: async () => "succeeded" }
    }, notify)
    await queue.tick()
    await queue.tick()
    silence.mockRestore()
    expect(statuses()).toEqual(["succeeded"])
  })
})

function scheduler(runners: JobRunners): JobScheduler {
  return new JobScheduler(repository, async () => runners, notify)
}

const untilAborted: JobRunner = ({ signal }) => new Promise((_resolve, reject) => {
  signal.addEventListener("abort", () => reject(signal.reason), { once: true })
})

function addVideo(name: string): string {
  const path = join(root, name)
  writeFileSync(path, name)
  const media = repository.upsertMedia({
    sourceFolderId: folderId, relativePath: name, canonicalPath: path, displayName: name,
    sizeBytes: name.length, modifiedAtMs: 1, quickFingerprint: name
  })
  repository.enqueueJob(media.id, "probe")
  return media.id
}

function statuses(): string[] {
  return repository.listJobs().map((job) => job.status)
}
