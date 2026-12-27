import { describe, expect, it, vi } from "vitest"
import { describeFfmpegFailure, runFfmpeg, stopFfmpeg } from "./ffmpeg.js"

const node = (script: string): Promise<void> => runFfmpeg(process.execPath, ["-e", script])

describe("FFmpeg failures", () => {
  it("keeps the last useful line and drops FFmpeg's own prefixes", () => {
    expect(describeFfmpegFailure([
      "[mov,mp4,m4a,3gp,3g2,mj2 @ 000001bba1a2f680] moov atom not found",
      "[in#0 @ 000001bba1a31a00] Error opening input: Invalid data found when processing input",
      "Error opening input file C:\\videos\\broken.mp4.",
      "Error opening input files: Invalid data found when processing input",
      ""
    ].join("\r\n"))).toBe("The video could not be encoded: Invalid data found when processing input.")
    expect(describeFfmpegFailure("av_interleaved_write_frame(): No space left on device\nConversion failed!\n"))
      .toBe("The video could not be encoded: av_interleaved_write_frame(): No space left on device.")
    expect(describeFfmpegFailure("[out#0/mp4 @ 0001] Output file is empty, nothing was encoded(check -ss / -t / -frames parameters if used)"))
      .toBe("The selected range contains no video.")
    expect(describeFfmpegFailure("")).toBe("The video encoder stopped before it finished.")
  })

  it("rejects with that sentence instead of the command line", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    await expect(node("console.error('Error opening output files: Permission denied'); process.exit(1)"))
      .rejects.toThrow(/^The video could not be encoded: Permission denied\.$/)
    await expect(runFfmpeg("C:\\missing\\ffmpeg.exe", [])).rejects.toThrow("The video encoder could not be started")
    await expect(node("")).resolves.toBeUndefined()
  })

  it("can stop encodes that are still running", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const encode = node("setInterval(() => undefined, 1000)")
    setTimeout(stopFfmpeg, 50)
    await expect(encode).rejects.toThrow("stopped before it finished")
  })
})
