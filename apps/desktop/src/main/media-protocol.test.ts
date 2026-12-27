import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { parseByteRange, serveMediaFile } from "./media-protocol.js"

describe("serveMediaFile", () => {
  let folder: string
  beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), "cutscout-protocol-")) })
  afterEach(() => rm(folder, { recursive: true, force: true }))

  const get = (path: string, range?: string): Promise<Response> =>
    serveMediaFile(path, new Request("vod-media://asset/1", range ? { headers: { range } } : {}))

  it("answers whole files, ranges, and ranges past the end", async () => {
    const path = join(folder, "video.mp4")
    await writeFile(path, "0123456789")
    const whole = await get(path)
    expect([whole.status, await whole.text()]).toEqual([200, "0123456789"])
    const part = await get(path, "bytes=2-4")
    expect([part.status, part.headers.get("content-range"), await part.text()]).toEqual([206, "bytes 2-4/10", "234"])
    expect((await get(path, "bytes=10-")).status).toBe(416)
  })

  it("reports a video that was moved or unplugged as missing", async () => {
    expect((await get(join(folder, "gone.mp4"))).status).toBe(404)
  })
})

describe("parseByteRange", () => {
  it("parses open, bounded, and suffix byte ranges", () => {
    expect(parseByteRange("bytes=100-199", 1_000)).toEqual({ start: 100, end: 199 })
    expect(parseByteRange("bytes=900-", 1_000)).toEqual({ start: 900, end: 999 })
    expect(parseByteRange("bytes=-100", 1_000)).toEqual({ start: 900, end: 999 })
  })

  it("clamps valid ends and rejects unsatisfiable ranges", () => {
    expect(parseByteRange("bytes=900-1200", 1_000)).toEqual({ start: 900, end: 999 })
    expect(parseByteRange("bytes=1000-", 1_000)).toBeNull()
    expect(parseByteRange("bytes=200-100", 1_000)).toBeNull()
    expect(parseByteRange("items=0-10", 1_000)).toBeNull()
  })
})
