import type { Job, MediaAsset } from "@vod-search/contracts"
import { describe, expect, it } from "vitest"
import { describeMedia, groupPipelines } from "./pipeline"

function job(mediaId: string, stage: Job["stage"], status: Job["status"], extra: Partial<Job> = {}): Job {
  return { id: `${mediaId}-${stage}`, mediaId, stage, status, priority: 0, progress: 0, attempts: 1, error: null, createdAtMs: 1, updatedAtMs: 1, ...extra }
}

const media: MediaAsset = {
  id: "a", sourceFolderId: "f", displayName: "a.mp4", relativePath: "a.mp4", durationMs: 1, sizeBytes: 1, createdAtMs: 1,
  modifiedAtMs: 1, quickFingerprint: "x", availability: "available", highestCompletedStage: "probed", hasAudio: true
}

describe("groupPipelines", () => {
  it("groups stages by video in the order they run, with active work first", () => {
    const pipelines = groupPipelines([
      job("done", "embed", "succeeded"), job("done", "probe", "succeeded"),
      job("busy", "transcribe", "running", { progress: 0.4 }), job("busy", "probe", "succeeded"),
      job("broken", "probe", "failed", { error: "bad file" })
    ])
    expect(pipelines.map((item) => [item.mediaId, item.state])).toEqual([["busy", "running"], ["broken", "failed"], ["done", "done"]])
    expect(pipelines[0]!.steps.map((step) => step.stage)).toEqual(["probe", "transcribe"])
    expect(pipelines[0]!.current?.stage).toBe("transcribe")
  })

  it("keeps entries that did not change, so their rows do not render again", () => {
    const jobs = [job("a", "probe", "succeeded"), job("b", "transcribe", "running"), job("c", "transcribe", "queued")]
    const first = groupPipelines(jobs)
    const next = groupPipelines([{ ...jobs[0]! }, { ...jobs[1]!, progress: 0.5, updatedAtMs: 2 }, { ...jobs[2]!, blockedReason: "Install" }], first)
    const kept = (mediaId: string) => next.find((item) => item.mediaId === mediaId) === first.find((item) => item.mediaId === mediaId)
    expect([kept("a"), kept("b"), kept("c")]).toEqual([true, false, false])
    expect(next[0]).toMatchObject({ mediaId: "b", current: { job: { progress: 0.5 } } })
  })
})

describe("describeMedia", () => {
  const status = (jobs: Job[], patch: Partial<MediaAsset> = {}) => describeMedia({ ...media, ...patch }, groupPipelines(jobs)[0])

  it("puts searchability ahead of optional work that is still running or failed", () => {
    expect(status([job("a", "enrich", "failed")], { highestCompletedStage: "chunked" }).state).toBe("searchable")
  })

  it("explains progress, setup, failures and silent videos", () => {
    expect(status([job("a", "transcribe", "running", { progress: 0.42 })])).toEqual({ state: "working", label: "Transcribing", progress: 42 })
    expect(status([job("a", "transcribe", "queued", { blockedReason: "Install" })]).label).toBe("Needs speech recognition")
    expect(status([job("a", "transcribe", "failed")]).state).toBe("attention")
    expect(status([job("a", "probe", "succeeded")], { hasAudio: false }).label).toBe("No audio track")
    expect(status([job("a", "transcribe", "succeeded")], { highestCompletedStage: "transcribed" }).label).toBe("No speech found")
    expect(status([], { availability: "missing" }).state).toBe("missing")
  })
})

describe("videos whose file went missing", () => {
  const state = (...jobs: Job[]) => groupPipelines(jobs)[0]!.state

  it("wait for it, whichever step is left and whether or not it failed", () => {
    expect(state(job("a", "probe", "succeeded"), job("a", "embed", "queued", { fileMissing: true }))).toBe("stranded")
    expect(state(job("a", "probe", "failed", { fileMissing: true }))).toBe("stranded")
  })

  it("are finished when nothing was left, and still at work when a step is running", () => {
    expect(state(job("a", "probe", "succeeded"), job("a", "enrich", "cancelled"))).toBe("done")
    expect(state(job("a", "transcribe", "running"), job("a", "embed", "queued", { fileMissing: true }))).toBe("running")
  })
})
