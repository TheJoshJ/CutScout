import { defaultProcessingSchedule, type Job, type MediaAsset, type ModelInstallation } from "@vod-search/contracts"
import { describe, expect, it } from "vitest"
import { groupPipelines } from "./pipeline"
import { describeStep, estimateRemainingMs, explainFailure, findSetupNeeds, sortWaiting, summarizeProcessing } from "./processing"

function job(mediaId: string, stage: Job["stage"], status: Job["status"], extra: Partial<Job> = {}): Job {
  return { id: `${mediaId}-${stage}`, mediaId, stage, status, priority: 0, progress: 0, attempts: 1, error: null, createdAtMs: 1, updatedAtMs: 1, ...extra }
}

function summarize(jobs: Job[], overrides: Partial<Parameters<typeof summarizeProcessing>[0]> = {}) {
  return summarizeProcessing({
    pipelines: groupPipelines(jobs), mediaById: new Map(), processing: { paused: false, reason: null }, schedule: defaultProcessingSchedule, ...overrides
  })
}

describe("summarizeProcessing", () => {
  it("reports the running step and how many videos follow it", () => {
    const summary = summarize([job("a", "transcribe", "running", { progress: 0.5 }), job("b", "probe", "queued")])
    expect(summary).toMatchObject({ state: "working", title: "Transcribing, 1 more", progress: 50, remaining: 2 })
  })

  it("explains a pause before anything else", () => {
    expect(summarize([job("b", "probe", "queued")], { processing: { paused: true, reason: "battery" } })).toMatchObject({ state: "paused", title: "Paused on battery", detail: "1 video left" })
  })

  it("says that a pause lets the running step finish", () => {
    expect(summarize([job("a", "transcribe", "running")], { processing: { paused: true, reason: "manual" } })).toMatchObject({ state: "paused", title: "Paused", detail: "Finishing the current step" })
  })

  it("says when scheduled work starts", () => {
    const schedule = { ...defaultProcessingSchedule, transcription: { enabled: true, startMinute: 22 * 60, endMinute: 7 * 60 } }
    const summary = summarize([job("a", "transcribe", "queued")], { schedule, at: new Date(2026, 0, 5, 12) })
    expect(summary.state).toBe("waiting")
    expect(summary.detail).toMatch(/^Starts/)
  })

  it("separates blocked work from finished work", () => {
    expect(summarize([job("a", "transcribe", "queued", { blockedReason: "Install" })]).state).toBe("blocked")
    expect(summarize([job("a", "transcribe", "succeeded")]).state).toBe("idle")
  })

  it("does not call a video finished when its file went missing on the way", () => {
    expect(summarize([job("a", "probe", "succeeded")])).toMatchObject({ state: "idle", title: "Up to date", stranded: 0 })
    expect(summarize([job("a", "probe", "succeeded"), job("a", "embed", "queued", { fileMissing: true, blockedReason: "Install" })]))
      .toMatchObject({ state: "idle", title: "1 video is missing its file", stranded: 1, remaining: 0 })
  })
})

const nightOnly = { ...defaultProcessingSchedule, transcription: { enabled: true, startMinute: 22 * 60, endMinute: 7 * 60 } }
const noon = new Date(2026, 0, 5, 12)

describe("describeStep", () => {
  const describeJob = (item: Job, paused = false, schedule = defaultProcessingSchedule) =>
    describeStep(groupPipelines([item])[0]!.current, { processing: { paused, reason: paused ? "manual" : null }, schedule, at: noon })

  it("says what is happening, what is next, or what went wrong", () => {
    expect(describeJob(job("a", "transcribe", "running"))).toBe("Transcribing")
    expect(describeJob(job("a", "transcribe", "queued"))).toBe("Waiting to transcribe")
    expect(describeJob(job("a", "probe", "failed"))).toBe("Couldn’t read the file")
    expect(describeJob(job("a", "transcribe", "queued", { blockedReason: "Install" }))).toBe("Needs speech recognition")
    expect(describeJob(job("a", "transcribe", "succeeded"))).toBeNull()
  })

  it("explains a pause and a schedule", () => {
    expect(describeJob(job("a", "transcribe", "queued"), true)).toBe("Paused")
    expect(describeJob(job("a", "transcribe", "queued"), false, nightOnly)).toMatch(/^Transcribing starts .*10:00/)
    expect(describeJob(job("a", "embed", "queued"), false, nightOnly)).toBe("Waiting to prepare meaning search")
  })
})

describe("explainFailure", () => {
  it("turns tool output into something to act on", () => {
    expect(explainFailure("ffprobe.exe exited with code 1: [mov] moov atom not found")).toMatch(/damaged, or it is still being recorded/)
    expect(explainFailure("The media file is no longer available")).toMatch(/^The file isn’t there/)
    expect(explainFailure("This transcript is too long to summarize. The limit is 9 characters.")).toBe("The transcript is too long to summarize.")
    expect(explainFailure("Whisper produced an empty transcript")).toBe("No speech was found in it.")
  })

  it("uses the indexer's own sentence, without its technical cause", () => {
    expect(explainFailure("Speech recognition stopped before it finished.\nwhisper-cli.exe exited with code 3: C:\\ggml.dll\r\nerror: failed to initialize whisper context")).toBe("Speech recognition stopped before it finished.")
    expect(explainFailure("Install and sign in to Codex, choose OpenCode, or turn AI summaries off.")).toBe("Install and sign in to Codex, choose OpenCode, or turn AI summaries off.")
  })

  it("never shows raw output it does not recognize", () => {
    expect(explainFailure("AI topic boundaries are not ordered")).toBe("It stopped with an unexpected error.")
    expect(explainFailure("whisper-cli.exe exited with code 3221225477: ")).toBe("It stopped with an unexpected error.")
    expect(explainFailure(null)).toBe("It stopped with an unexpected error.")
  })
})

describe("findSetupNeeds", () => {
  it("asks once for a download that many videos wait for", () => {
    const whisper: ModelInstallation = { modelId: "whisper-small-en", version: "1", role: "transcription", status: "missing", bytesDownloaded: 0, sizeBytes: 1, path: null, error: null }
    const pipelines = groupPipelines([job("a", "transcribe", "queued", { blockedReason: "Install" }), job("b", "transcribe", "queued", { blockedReason: "Install" }), job("c", "transcribe", "queued")])
    expect(findSetupNeeds(pipelines, [whisper])).toEqual([{ stage: "transcribe", videos: 2, reason: "Install", model: whisper }])
    expect(findSetupNeeds(pipelines, [{ ...whisper, status: "installed" }])[0]!.model).toBeUndefined()
  })
})

describe("sortWaiting", () => {
  it("lists videos in the order they will be worked on", () => {
    const pipelines = groupPipelines([
      job("held", "transcribe", "queued"), job("blocked", "probe", "queued", { blockedReason: "Install" }), job("later", "embed", "queued", { createdAtMs: 9 }),
      job("sooner", "embed", "queued", { createdAtMs: 2 }), job("first", "embed", "queued", { priority: 5, createdAtMs: 10 })
    ])
    expect(sortWaiting(pipelines, nightOnly, noon).map((pipeline) => pipeline.mediaId)).toEqual(["first", "sooner", "later", "held", "blocked"])
  })
})

describe("estimateRemainingMs", () => {
  it("stays silent until progress has been watched for a while", () => {
    expect(estimateRemainingMs({ progress: 0.1, atMs: 0 }, { progress: 0.5, atMs: 5_000 })).toBeNull()
    expect(estimateRemainingMs({ progress: 0.1, atMs: 0 }, { progress: 0.11, atMs: 60_000 })).toBeNull()
  })

  it("projects the observed speed", () => {
    expect(estimateRemainingMs({ progress: 0.1, atMs: 0 }, { progress: 0.3, atMs: 60_000 })).toBeCloseTo(210_000)
  })
})
