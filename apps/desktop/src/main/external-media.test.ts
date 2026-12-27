import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { buildTimestampClipArguments, exportMediaClip, openMediaAtTimestamp, timestampPlayerCandidates } from "./external-media.js"

describe("external media helpers", () => {
  let folder: string
  let source: string

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "cutscout-media-"))
    source = join(folder, "source.mp4")
    await writeFile(source, "video")
  })
  afterEach(() => rm(folder, { recursive: true, force: true }))

  it("builds a bounded clip beginning at the result timestamp", () => {
    const args = buildTimestampClipArguments("C:\\videos\\source.mp4", "C:\\temp\\clip.mp4", 50 * 60_000 + 20_500, 30_000)
    expect(args).toContain("3020.500")
    expect(args).toContain("30.000")
    expect(args).toContain("libopenh264")
    expect(args.at(-1)).toBe("C:\\temp\\clip.mp4")
  })

  it("reads .ts files from a little earlier, so the clip does not start without a picture", () => {
    const seeks = (startMs: number): string[] => {
      const args = buildTimestampClipArguments("C:\\videos\\stream.ts", "C:\\temp\\clip.mp4", startMs, 5_000)
      return args.filter((_, index) => args[index - 1] === "-ss")
    }
    expect(seeks(60_000)).toEqual(["48.000", "12.000"])
    expect(seeks(4_000)).toEqual(["0.000", "4.000"])
    expect(seeks(0)).toEqual(["0.000"])
  })

  it("creates timestamp-aware VLC and mpv launch definitions", () => {
    const candidates = timestampPlayerCandidates({
      ProgramFiles: "C:\\Program Files",
      LOCALAPPDATA: "C:\\Users\\test\\AppData\\Local"
    })
    expect(candidates.some((candidate) => candidate.name === "VLC" && candidate.args("video.mp4", 5_000).includes("5.000"))).toBe(true)
    expect(candidates.some((candidate) => candidate.name === "mpv" && candidate.args("video.mp4", 5_000)[0] === "--start=5.000")).toBe(true)
  })

  it("exports a user-selected range with the bundled encoder", async () => {
    const calls: string[][] = []
    await exportMediaClip({
      sourcePath: source,
      outputPath: join(folder, "clip.mp4"),
      startMs: 10_000,
      endMs: 55_000,
      resourcesPath: "C:\\resources",
      execute: async (_path, args) => { calls.push(args); await writeFile(args.at(-1)!, "clip") }
    })
    expect(calls[0]).toContain("45.000")
    expect((await readdir(folder)).sort()).toEqual(["clip.mp4", "source.mp4"])
  })

  it("makes one temporary clip per moment and removes the ones from earlier days", async () => {
    const clips = join(folder, "CutScout", "clips")
    await mkdir(clips, { recursive: true })
    await writeFile(join(clips, "old.mp4"), "clip")
    await utimes(join(clips, "old.mp4"), 1, 1)
    const execute = vi.fn(async (_path: string, args: string[]) => { await writeFile(args.at(-1)!, "clip") })
    const opened: string[] = []
    const open = () => openMediaAtTimestamp({
      sourcePath: source,
      mediaId: "media-1",
      startMs: 5_000,
      resourcesPath: "C:\\resources",
      temporaryPath: folder,
      environment: {},
      openPath: async (path) => { opened.push(path) },
      execute
    })
    await Promise.all([open(), open()])
    expect(await open()).toEqual({ mode: "generated-clip", playerName: null })
    expect(execute).toHaveBeenCalledTimes(1)
    expect(new Set(opened).size).toBe(1)
    expect(await readdir(clips)).toEqual([opened[0]!.slice(clips.length + 1)])
  })
})
