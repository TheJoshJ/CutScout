import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { ShortFormCaptionCue, ShortFormProject } from "@vod-search/contracts"
import { buildAssCaptions, buildShortFormArguments, buildShortFormFilter, exportShortFormVideo } from "./short-form-export.js"

const project: ShortFormProject = {
  mediaId: "media-1",
  title: "A vertical test",
  contextStartMs: 5_000,
  contextEndMs: 45_000,
  startMs: 10_000,
  endMs: 40_000,
  layout: {
    mode: "split",
    contentRect: { x: 0, y: 0, width: 0.75, height: 1 },
    faceRect: { x: 0.7, y: 0, width: 0.3, height: 0.4 },
    contentFraction: 0.64,
    faceFirst: false
  },
  captionStyle: {
    enabled: true,
    preset: "impact",
    fontSize: 100,
    positionY: 0.58,
    textColor: "#ffffff",
    highlightColor: "#a3ff12",
    uppercase: true
  },
  captions: [{ id: "caption-1", startMs: 12_000, endMs: 14_000, text: "This is huge" }]
}

function events(captions: ShortFormCaptionCue[], style: Partial<ShortFormProject["captionStyle"]> = {}): string[] {
  const file = buildAssCaptions({ ...project, captions, captionStyle: { ...project.captionStyle, ...style } })
  return file?.split("\n").filter((line) => line.startsWith("Dialogue:")) ?? []
}

function cue(startMs: number, endMs: number, text: string, fit?: ShortFormCaptionCue["fit"]): ShortFormCaptionCue {
  return { id: `${startMs}`, startMs, endMs, text, ...(fit && { fit }) }
}

describe("short-form filter", () => {
  it("stacks two crops without stretching either", () => {
    const filter = buildShortFormFilter(project, false)
    expect(filter).toContain("scale=1080:1228:force_original_aspect_ratio=increase")
    expect(filter).toContain("scale=1080:692:force_original_aspect_ratio=increase")
    expect(filter).toContain("[panel0][panel1]vstack=inputs=2[short]")
  })

  it("puts the second picture on top when asked", () => {
    const filter = buildShortFormFilter({ ...project, layout: { ...project.layout, faceFirst: true } }, false)
    expect(filter.indexOf("1080:692")).toBeLessThan(filter.indexOf("1080:1228"))
  })

  it("fills the whole frame with a single picture", () => {
    const filter = buildShortFormFilter({ ...project, layout: { ...project.layout, mode: "single" } }, false)
    expect(filter).toContain("scale=1080:1920:force_original_aspect_ratio=increase")
    expect(filter).not.toContain("vstack")
  })

  it("converts the recording's colors to those of HD video", () => {
    expect(buildShortFormFilter(project, false)).toContain("setpts=PTS-STARTPTS,scale=iw*sar:ih:out_color_matrix=bt709")
    expect(buildShortFormFilter(project, false, "smpte170m")).toContain(",setparams=colorspace=smpte170m,scale=iw*sar:ih:out_color_matrix=bt709")
  })

  it("draws captions by bare file name", () => {
    expect(buildShortFormFilter(project, true)).toMatch(/,ass=captions\.ass\[short\]$/)
  })
})

describe("short-form captions", () => {
  it("times events from the start of the clip and highlights each word in turn", () => {
    const lines = events(project.captions)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toContain("0:00:02.00,0:00:02.80")
    expect(lines[0]).toMatch(/\{\\c&H0012FFA3\}THIS\{\\c&H00FFFFFF\} IS HUGE$/)
    expect(lines[2]).toMatch(/THIS IS \{\\c&H0012FFA3\}HUGE\{\\c&H00FFFFFF\}$/)
    expect(lines[0]).toContain("\\pos(540,1114)")
  })

  it("sizes text by the height of the font's line", () => {
    expect(events(project.captions)[0]).toContain("\\fs141.015625")
    expect(events(project.captions, { preset: "clean" })[0]).toContain("\\fs133.007813")
  })

  it("breaks lines and shrinks where the preview did, and lets libass add no breaks of its own", () => {
    const [line] = events([cue(12_000, 14_000, "one two three", { scale: 0.5, lineStarts: [0, 2] })], { preset: "minimal", uppercase: false })
    expect(line).toMatch(/\\q2.*one two\\Nthree$/)
    expect(line).toContain("\\fs66.503906")
  })

  it("draws right-to-left captions in one color, with every line starting from the right", () => {
    const arabic = [cue(12_000, 14_000, "نحن نلعب Minecraft اليوم", { scale: 1, lineStarts: [0, 2] })]
    const lines = events(arabic)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/\\fnSegoe UI\\b700\\fe-1\}\u200Fنحن نلعب\\N\u200FMINECRAFT اليوم$/)
    expect(events(arabic, { preset: "minimal" })[0]).not.toContain("\\fn")
  })

  it("draws a translucent box behind boxed captions", () => {
    const file = buildAssCaptions({ ...project, captionStyle: { ...project.captionStyle, preset: "clean" } })!
    const style = file.split("\n").find((line) => line.startsWith("Style:"))!.split(",")
    expect(style[6]).toBe("&H61000000")
    expect(style[15]).toBe("4")
  })

  it("never shows two captions at once and skips blank ones", () => {
    const lines = events([cue(12_000, 16_000, "first"), cue(13_000, 13_500, "  "), cue(14_000, 18_000, "second")], { preset: "minimal" })
    expect(lines.map((line) => line.split(",").slice(1, 3))).toEqual([["0:00:02.00", "0:00:04.00"], ["0:00:04.00", "0:00:08.00"]])
  })

  it("cuts captions at the ends of the clip", () => {
    const lines = events([cue(8_000, 9_000, "before"), cue(9_000, 11_000, "start"), cue(39_000, 42_000, "end")], { preset: "minimal" })
    expect(lines.map((line) => line.split(",").slice(1, 3))).toEqual([["0:00:00.00", "0:00:01.00"], ["0:00:29.00", "0:00:30.00"]])
  })

  it("keeps braces and backslashes in the text from acting as commands", () => {
    expect(events([cue(12_000, 14_000, "a\\Nb {x}")], { preset: "minimal", uppercase: false })[0]).toMatch(/a\\\u2060Nb \\\{x\\\}$/)
  })

  it("has nothing to draw when captions are off, blank or outside the clip", () => {
    expect(buildAssCaptions({ ...project, captionStyle: { ...project.captionStyle, enabled: false } })).toBeNull()
    expect(buildAssCaptions({ ...project, captions: [cue(12_000, 14_000, "")] })).toBeNull()
    expect(buildAssCaptions({ ...project, captions: [cue(1_000, 2_000, "early")] })).toBeNull()
  })
})

describe("short-form export", () => {
  let folder: string
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "short-form-test-"))
    await writeFile(join(folder, "source.mp4"), "source")
  })
  afterEach(() => rm(folder, { recursive: true, force: true }))

  it.each([
    [400, "0.400", 0],
    [10_250, "0.250", 10],
    [90_250, "78.250", 12]
  ])("reads a little before a clip that starts at %i ms, then cuts to it", (startMs, seekTo, lead) => {
    const args = buildShortFormArguments("source.ts", "short.mp4", { ...project, startMs }, false)
    expect(args[args.indexOf("-ss") + 1]).toBe(seekTo)
    expect(args.join(" ")).toContain(`[0:v]fps=30:start_time=0,trim=start=${lead},`)
    expect(args.join(" ")).toContain(`-af atrim=start=${lead},asetpts=PTS-${lead}/TB,`)
  })

  it("encodes the length of the clip with the bundled encoder", () => {
    const args = buildShortFormArguments("source.mp4", "short.mp4", project, false)
    expect(args[args.indexOf("-t") + 1]).toBe("30.000")
    expect(args).toContain("libopenh264")
    expect(args.at(-1)).toBe("short.mp4")
  })

  it("runs FFmpeg beside the captions file and removes it afterwards", async () => {
    let workingDirectory = ""
    let captions = ""
    await exportShortFormVideo({
      project,
      sourcePath: join(folder, "source.mp4"),
      outputPath: join(folder, "short.mp4"),
      resourcesPath: "C:\\resources",
      execute: async (_path, args, cwd) => {
        workingDirectory = cwd
        captions = await readFile(join(cwd, "captions.ass"), "utf8")
        await writeFile(args.at(-1)!, "encoded")
      }
    })
    expect(captions).toBe(buildAssCaptions(project))
    expect(existsSync(workingDirectory)).toBe(false)
    expect(await readFile(join(folder, "short.mp4"), "utf8")).toBe("encoded")
  })

  it("leaves an existing file alone when the encode fails", async () => {
    await writeFile(join(folder, "short.mp4"), "earlier export")
    await expect(exportShortFormVideo({
      project,
      sourcePath: join(folder, "source.mp4"),
      outputPath: join(folder, "short.mp4"),
      resourcesPath: "C:\\resources",
      execute: async () => { throw new Error("The video could not be encoded.") }
    })).rejects.toThrow("could not be encoded")
    expect((await readdir(folder)).sort()).toEqual(["short.mp4", "source.mp4"])
    expect(await readFile(join(folder, "short.mp4"), "utf8")).toBe("earlier export")
  })
})
