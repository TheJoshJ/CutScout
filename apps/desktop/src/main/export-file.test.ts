import { mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { exportSafely, exportsRunning, mp4OutputPath } from "./export-file.js"

describe("exportSafely", () => {
  let folder: string
  let source: string

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "cutscout-export-"))
    source = join(folder, "Stream.mp4")
    await writeFile(source, "original")
  })
  afterEach(() => rm(folder, { recursive: true, force: true }))

  it("writes to a hidden sibling and moves it into place when it is complete", async () => {
    const output = join(folder, "clip.mp4")
    await exportSafely(source, output, async (temporaryPath) => {
      expect(temporaryPath).toMatch(/[\\/]\.cutscout-export-\w+\.mp4$/)
      expect(exportsRunning()).toBe(true)
      await writeFile(temporaryPath, "clip")
      expect(await readdir(folder)).not.toContain("clip.mp4")
    })
    expect(exportsRunning()).toBe(false)
    expect((await readdir(folder)).sort()).toEqual(["Stream.mp4", "clip.mp4"])
    expect(await readFile(output, "utf8")).toBe("clip")
  })

  it("replaces an existing export only after the encode succeeds", async () => {
    const output = join(folder, "clip.mp4")
    await writeFile(output, "earlier clip")
    await expect(exportSafely(source, output, async (temporaryPath) => {
      await writeFile(temporaryPath, "half")
      throw new Error("no space left")
    })).rejects.toThrow("no space left")
    expect(await readFile(output, "utf8")).toBe("earlier clip")
    expect((await readdir(folder)).sort()).toEqual(["Stream.mp4", "clip.mp4"])

    await exportSafely(source, output, (temporaryPath) => writeFile(temporaryPath, "new clip"))
    expect(await readFile(output, "utf8")).toBe("new clip")
  })

  it("removes the unfinished file of an export that was cut off days ago", async () => {
    const stale = join(folder, ".cutscout-export-1a2b3c4d.mp4")
    const recent = join(folder, ".cutscout-export-5e6f7a8b.mp4")
    await writeFile(stale, "half")
    await writeFile(recent, "half")
    await utimes(stale, 1, 1)
    await exportSafely(source, join(folder, "clip.mp4"), (temporaryPath) => writeFile(temporaryPath, "clip"))
    expect((await readdir(folder)).sort()).toEqual([".cutscout-export-5e6f7a8b.mp4", "Stream.mp4", "clip.mp4"])
  })

  it("refuses to replace the source, however its path is spelled", async () => {
    const encode = vi.fn(async () => undefined)
    const linked = join(folder, "linked")
    await symlink(folder, linked, "junction")
    const spellings = [source, join(linked, "Stream.mp4")]
    if (process.platform === "win32") spellings.push(join(folder, "STREAM.MP4"))
    for (const spelling of spellings) {
      await expect(exportSafely(source, spelling, encode)).rejects.toThrow("original video")
    }
    expect(encode).not.toHaveBeenCalled()
    expect(await readFile(source, "utf8")).toBe("original")
  })
})

describe("mp4OutputPath", () => {
  it("completes a missing extension without landing on a file nobody agreed to replace", async () => {
    const folder = await mkdtemp(join(tmpdir(), "cutscout-export-"))
    try {
      expect(await mp4OutputPath(join(folder, "clip.MP4"))).toBe(join(folder, "clip.MP4"))
      expect(await mp4OutputPath(join(folder, "take v1.5"))).toBe(join(folder, "take v1.5.mp4"))
      await writeFile(join(folder, "clip.mp4"), "existing")
      expect(await mp4OutputPath(join(folder, "clip"))).toBe(join(folder, "clip (2).mp4"))
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })
})
