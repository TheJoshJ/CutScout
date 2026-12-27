import { spawn } from "node:child_process"
import { mkdirSync, rmSync } from "node:fs"
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { watch } from "chokidar"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { openDatabase, Repository, type VodDatabase } from "@vod-search/database"
import { LibraryFolders } from "./library-folders.js"

vi.mock("chokidar", async (load) => {
  const chokidar = await load<typeof import("chokidar")>()
  return { ...chokidar, watch: vi.fn(chokidar.watch) }
})

let root: string
let database: VodDatabase
let repository: Repository
let folders: LibraryFolders

beforeEach(async () => {
  vi.mocked(watch).mockClear()
  root = await mkdtemp(join(tmpdir(), "vod-search-folders-"))
  database = openDatabase(":memory:")
  repository = new Repository(database.db)
  folders = new LibraryFolders(repository, { libraryChanged: () => undefined, jobsChanged: () => undefined }, 50)
  vi.spyOn(console, "error").mockImplementation(() => undefined)
})
afterEach(async () => {
  for (const folder of repository.listSourceFolders()) await folders.close(folder.id)
  database.close()
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

describe("LibraryFolders", () => {
  it("explains why a folder cannot be added, and names it", async () => {
    const videos = join(root, "videos")
    const year = join(videos, "2024")
    const file = join(root, "clip.mp4")
    await mkdir(year, { recursive: true })
    await writeFile(file, "video")
    await folders.add(videos, false)
    await expect(folders.add(file, false)).rejects.toThrow(`${file} is a file.`)
    await expect(folders.add(videos.toUpperCase(), false)).rejects.toThrow(`${videos.toUpperCase()} is already in your library.`)
    await expect(folders.add(year, false)).rejects.toThrow(`${year} is already covered, because ${videos} is in your library.`)
    await expect(folders.add(root, false)).rejects.toThrow(`${root} contains ${videos}`)
    expect(repository.listSourceFolders()).toHaveLength(1)
  })

  it("scans a folder that appears later, and marks it when it goes away again", async () => {
    const videos = join(root, "videos")
    await mkdir(`${videos}-offline`)
    await writeFile(join(`${videos}-offline`, "clip.mp4"), "video")
    const { id } = await folders.add(videos, false)
    void folders.start()
    await vi.waitFor(() => expect(repository.getSourceFolder(id)).toMatchObject({ scanState: "failed" }))
    expect(repository.getSourceFolder(id).scanError).toMatch(`${videos} cannot be opened.`)
    await rename(`${videos}-offline`, videos)
    await vi.waitFor(() => expect(repository.getSourceFolder(id)).toMatchObject({ scanState: "idle", availableMediaCount: 1 }), 5_000)
  })

  it("adds a video that another program kept to itself, once it lets go", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const path = join(root, "recording.mp4")
    await writeFile(path, "video")
    const program = spawn("powershell", ["-NoProfile", "-Command", `$file = [IO.File]::Open('${path}', 'Open', 'Read', 'None'); 'open'; [Console]::Read()`])
    try {
      await new Promise((resolve) => program.stdout.once("data", resolve))
      const { id } = await folders.add(root, false)
      await vi.waitFor(() => expect(repository.getSourceFolder(id)).toMatchObject({ scanState: "idle", scanError: null, availableMediaCount: 0 }))
      program.stdin.end()
      await vi.waitFor(() => expect(repository.getSourceFolder(id)).toMatchObject({ scanState: "idle", availableMediaCount: 1 }), 5_000)
    } finally {
      program.kill()
    }
  }, 15_000)

  it("watches a folder anew after it was deleted and made again", async () => {
    const videos = join(root, "videos")
    await mkdir(videos)
    repository.addSourceFolder(videos, videos)
    await folders.start()
    rmSync(videos, { recursive: true })
    mkdirSync(videos)
    await vi.waitFor(() => expect(watch).toHaveBeenCalledTimes(2))
  })

  it("does not watch files that can never be in the library", async () => {
    for (const name of ["clip.mp4", "clip.srt", "photo.jpg"]) await writeFile(join(root, name), "content")
    await folders.add(root, false)
    const watcher = vi.mocked(watch).mock.results[0]!.value as ReturnType<typeof watch>
    await new Promise((resolve) => watcher.once("ready", () => resolve(undefined)))
    expect(watcher.getWatched()[root]).toEqual(["clip.mp4", "clip.srt"])
  })
})
