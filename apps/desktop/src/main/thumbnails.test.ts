import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ThumbnailCache } from "./thumbnails.js"

describe("ThumbnailCache", () => {
  let folder: string
  let source: string

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "cutscout-thumbs-"))
    source = join(folder, "video.mkv")
    await writeFile(source, "video")
  })
  afterEach(() => rm(folder, { recursive: true, force: true }))

  it("extracts a frame once, then serves it from disk", async () => {
    const extract = vi.fn(async (_source: string, output: string) => { await writeFile(output, "jpeg") })
    const cache = new ThumbnailCache(join(folder, "cache"), extract)

    const [first, second] = await Promise.all([cache.get(source, 4), cache.get(source, 4)])
    expect(first).toBe(second)
    expect(await cache.get(source, 4)).toBe(first)
    expect(extract).toHaveBeenCalledTimes(1)
    expect(await readdir(join(folder, "cache"))).toHaveLength(1)
  })

  it("falls back to the first frame when the time is past the end", async () => {
    const extract = vi.fn(async (_source: string, output: string, seconds: number) => {
      if (seconds === 0) await writeFile(output, "jpeg")
    })
    expect(await new ThumbnailCache(join(folder, "cache"), extract).get(source, 900)).toMatch(/\.jpg$/)
    expect(extract.mock.calls.map((call) => call[2])).toEqual([900, 0])
  })

  it("returns nothing for unreadable media and missing files", async () => {
    const cache = new ThumbnailCache(join(folder, "cache"), async () => { throw new Error("no video stream") })
    expect(await cache.get(source, 0)).toBeNull()
    expect(await cache.get(join(folder, "gone.mp4"), 0)).toBeNull()
  })

  it("decodes a broken video once, not for every frame asked of it", async () => {
    const extract = vi.fn(async () => { throw new Error("moov atom not found") })
    const cache = new ThumbnailCache(join(folder, "cache"), extract)
    await cache.get(source, 0)
    expect(await Promise.all([10, 20, 30].map((second) => cache.get(source, second)))).toEqual([null, null, null])
    expect(extract).toHaveBeenCalledTimes(1)

    await writeFile(source, "replaced with a working copy")
    await cache.get(source, 0)
    expect(extract).toHaveBeenCalledTimes(2)
  })

  it("never runs more than three extractions at once", async () => {
    let active = 0
    let peak = 0
    const cache = new ThumbnailCache(join(folder, "cache"), async (_source, output) => {
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => setTimeout(resolve, 5))
      await writeFile(output, "jpeg")
      active -= 1
    })
    await Promise.all(Array.from({ length: 12 }, (_, second) => cache.get(source, second)))
    expect(peak).toBe(3)
  })

  it("prunes the oldest frames", async () => {
    const cache = new ThumbnailCache(folder, async () => undefined)
    for (const [index, name] of ["a.jpg", "b.jpg", "c.jpg"].entries()) {
      await writeFile(join(folder, name), "jpeg")
      await utimes(join(folder, name), index + 1, index + 1)
    }
    await cache.prune(2)
    expect((await readdir(folder)).sort()).toEqual(["c.jpg", "video.mkv"])
  })
})
