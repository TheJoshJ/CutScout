import { mkdir, mkdtemp, readdir, rm, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useTemporaryFolder } from "./temporary-files.js"

let system: string
beforeEach(async () => {
  system = await mkdtemp(join(tmpdir(), "vod-search-temp-"))
  vi.stubEnv("TEMP", system)
  vi.stubEnv("TMP", system)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(system, { recursive: true, force: true })
})

it("sends temporary files to an empty folder and clears what earlier versions left behind", async () => {
  const work = join(system, "work")
  for (const name of ["vod-search-whisper-old", "vod-search-sherpa-new", "vod-search-codex-old", "work/audio"]) await mkdir(join(system, name), { recursive: true })
  const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60_000)
  for (const name of ["vod-search-whisper-old", "vod-search-codex-old"]) await utimes(join(system, name), lastWeek, lastWeek)
  await useTemporaryFolder(work)
  expect(tmpdir()).toBe(work)
  expect(await readdir(work)).toEqual([])
  expect((await readdir(system)).sort()).toEqual(["vod-search-codex-old", "vod-search-sherpa-new", "work"])
})
