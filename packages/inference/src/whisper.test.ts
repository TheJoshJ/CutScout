import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { runProcess } from "./process.js"
import { parseWhisperOutput, transcribeWithWhisper } from "./whisper.js"

vi.mock("./process.js", async (load) => ({
  ...await load<typeof import("./process.js")>(),
  runProcess: vi.fn()
}))

const output = (...texts: string[]): string => JSON.stringify({
  transcription: texts.map((text, index) => ({
    timestamps: { from: "00:00:00,000", to: "00:00:01,000" },
    offsets: { from: index * 1_000, to: (index + 1) * 1_000 },
    text
  }))
})

it("keeps what was said and drops the markers for silence", () => {
  expect(parseWhisperOutput(output(" [BLANK_AUDIO]", " Hello.", " (silence)", " (sighs) Fine.", " "))).toEqual([
    { startMs: 1_000, endMs: 2_000, text: "Hello.", confidence: null },
    { startMs: 3_000, endMs: 4_000, text: "(sighs) Fine.", confidence: null }
  ])
  expect(parseWhisperOutput("{}")).toEqual([])
})

describe("local speech acceleration", () => {
  const process = vi.mocked(runProcess)
  const onUnavailable = vi.fn()
  const settings = {
    ffmpegPath: "ffmpeg", whisperPath: "cpu", mediaPath: "clip.mp4", modelPath: "model.bin",
    threads: 16, acceleration: { executable: "cuda", onUnavailable }
  }
  const success = { exitCode: 0, stdout: "", stderr: "" }
  beforeEach(() => {
    onUnavailable.mockClear()
    process.mockReset().mockResolvedValueOnce(success) // FFmpeg
  })

  it("keeps standard decoding by default and recognizes GPU startup across pipe reads", async () => {
    process.mockImplementationOnce(async (_, __, options) => {
      options!.onStderr!("using CU")
      options!.onStderr!("DA0 backend\n")
      await writeFile(join(options!.cwd!, "transcript-gpu.json"), output("Hello"))
      return success
    })
    expect(await transcribeWithWhisper(settings)).toMatchObject([{ text: "Hello" }])
    expect(process.mock.calls[1]![1]).toContain("4")
    expect(process.mock.calls[1]![1]).not.toContain("--beam-size")
    expect(onUnavailable).not.toHaveBeenCalled()
  })

  it("reuses the extracted audio after a GPU failure, with the full CPU thread budget", async () => {
    process.mockRejectedValueOnce(new Error("out of video memory")).mockImplementationOnce(async (_, __, options) => {
      await writeFile(join(options!.cwd!, "transcript.json"), output("Retry"))
      return success
    })
    expect(await transcribeWithWhisper({ ...settings, fast: true })).toMatchObject([{ text: "Retry" }])
    expect(process.mock.calls.map(([program]) => program)).toEqual(["ffmpeg", "cuda", "cpu"])
    expect(process.mock.calls[1]![2]!.cwd).toBe(process.mock.calls[2]![2]!.cwd)
    expect(process.mock.calls[2]![1]).toEqual(expect.arrayContaining(["--beam-size", "1", "-t", "16"]))
    expect(onUnavailable).toHaveBeenCalledTimes(1)
  })

  it("keeps a usable transcript when the accelerated binary silently falls back to the CPU", async () => {
    process.mockImplementationOnce(async (_, __, options) => {
      await writeFile(join(options!.cwd!, "transcript-gpu.json"), output("CPU"))
      return success
    })
    expect(await transcribeWithWhisper(settings)).toMatchObject([{ text: "CPU" }])
    expect(process).toHaveBeenCalledTimes(2)
    expect(onUnavailable).toHaveBeenCalledTimes(1)
  })

  it("does not restart on the CPU when a transcription is stopped", async () => {
    const controller = new AbortController()
    process.mockImplementationOnce(async () => {
      controller.abort()
      throw controller.signal.reason
    })
    await expect(transcribeWithWhisper({ ...settings, signal: controller.signal })).rejects.toThrow("aborted")
    expect(process).toHaveBeenCalledTimes(2)
    expect(onUnavailable).not.toHaveBeenCalled()
  })

  it("prepares a private 8-bit model once and uses it on subsequent fast CPU jobs", async () => {
    const directory = await mkdtemp(join(tmpdir(), "whisper-q8-"))
    const fastCpuModel = { quantizer: "quantize", cachePath: join(directory, "small.en-q8.bin") }
    try {
      process.mockImplementation(async (program, args, options) => {
        if (program === "quantize") await writeFile(join(options!.cwd!, args[1]!), "model")
        if (program === "cpu") await writeFile(join(options!.cwd!, "transcript-q8.json"), output("Fast"))
        return success
      })
      for (let i = 0; i < 2; i++) {
        expect(await transcribeWithWhisper({ ...settings, fast: true, acceleration: undefined, fastCpuModel }))
          .toMatchObject([{ text: "Fast" }])
      }
      expect(process.mock.calls.map(([program]) => program)).toEqual(["ffmpeg", "quantize", "cpu", "ffmpeg", "cpu"])
      expect(process.mock.calls[2]![1][1]).toContain("small.en-q8.bin")
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it("continues with the original model if the conversion fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    try {
      process.mockRejectedValueOnce(new Error("No space")).mockImplementationOnce(async (_, __, options) => {
        await writeFile(join(options!.cwd!, "transcript.json"), output("Original"))
        return success
      })
      const fastCpuModel = { quantizer: "quantize", cachePath: join(tmpdir(), "missing-" + crypto.randomUUID()) }
      expect(await transcribeWithWhisper({ ...settings, fast: true, acceleration: undefined, fastCpuModel }))
        .toMatchObject([{ text: "Original" }])
      expect(process.mock.calls.map(([program]) => program)).toEqual(["ffmpeg", "quantize", "cpu"])
    } finally { warn.mockRestore() }
  })
})
