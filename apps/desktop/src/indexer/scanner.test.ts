import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises"
import { tmpdir, userInfo } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { openDatabase, Repository } from "@vod-search/database"
import { SearchService } from "@vod-search/search"
import { isLibraryFile, matchSubtitles, scanSourceFolder } from "./scanner.js"
import { publishSharedMetadata, sharedBundlePath } from "./shared-metadata.js"

const temporaryPaths: string[] = []

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe("scanSourceFolder", () => {
  it("preserves fingerprints from earlier libraries for small, medium and large files", async () => {
    const mib = 1024 * 1024
    const { repository, folder, root } = await library({})
    const hashes = new Map<string, string>()
    for (const size of [0, 73, mib, mib + 5, 3 * mib]) {
      const name = `${size}.mp4`
      const bytes = Buffer.alloc(size, "abcde")
      await writeFile(join(root, name), bytes)
      hashes.set(name, createHash("sha256").update(String(size)).update("\0")
        .update(bytes.subarray(0, mib)).update(bytes.subarray(Math.max(mib, size - mib))).digest("hex"))
    }
    await scanSourceFolder(repository, folder.id, root)
    const files = repository.listMedia({ offset: 0, limit: 10 })
    expect(files).toHaveLength(hashes.size)
    for (const file of files) expect(file.quickFingerprint).toBe(hashes.get(file.displayName))
  })

  it("reuses only unchanged video fingerprints and still imports newly added captions", async () => {
    const { repository, folder, root } = await library({ "clip.mp4": "first" })
    const fingerprints = new Map()
    const scan = () => scanSourceFolder(repository, folder.id, root, { fingerprints })
    await scan()
    const before = [...fingerprints.values()][0]
    const id = finishProbe(repository)
    await writeFile(join(root, "clip.srt"), "1\n00:00:01,000 --> 00:00:02,000\nNew captions\n")
    await scan()
    expect([...fingerprints.values()][0]).toBe(before)
    expect(repository.getTranscript(id)[0]?.text).toBe("New captions")
    const path = join(root, "clip.mp4")
    const { mtime } = await stat(path)
    await writeFile(join(root, "replacement"), "other")
    await rename(join(root, "replacement"), path)
    await utimes(path, mtime, mtime)
    await scan()
    expect(repository.getMedia(id).quickFingerprint).not.toBe(before.fingerprint)
    expect(jobStatus(repository, "probe")).toBe("queued")
    await rm(path)
    await scan()
    expect(fingerprints.size).toBe(0)
  })

  it("persists scan failures and clears them after a successful retry", async () => {
    const root = await mkdtemp(join(tmpdir(), "vod-search-scan-"))
    temporaryPaths.push(root)
    const source = join(root, "temporarily-unavailable")
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder(source, source)
      await expect(scanSourceFolder(repository, folder.id, source)).rejects.toThrow()
      expect(repository.getSourceFolder(folder.id)).toMatchObject({ scanState: "failed", lastScanAtMs: null })
      expect(repository.getSourceFolder(folder.id).scanError).toBeTruthy()
      await mkdir(source)
      await scanSourceFolder(repository, folder.id, source)
      expect(repository.getSourceFolder(folder.id)).toMatchObject({ scanState: "idle", scanError: null, availableMediaCount: 0 })
      expect(repository.getSourceFolder(folder.id).lastScanAtMs).toBeTypeOf("number")
    } finally {
      database.close()
    }
  })

  it("preserves existing media availability when directory discovery fails", async () => {
    const root = await mkdtemp(join(tmpdir(), "vod-search-scan-"))
    temporaryPaths.push(root)
    const source = join(root, "source")
    await mkdir(source)
    await writeFile(join(source, "clip.mp4"), "fixture")
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder(source, source)
      await scanSourceFolder(repository, folder.id, source)
      await rm(join(source, "clip.mp4"))
      await rm(source, { recursive: true })
      // A file at the source path makes realpath succeed but directory discovery fail.
      await writeFile(source, "not a directory")
      await expect(scanSourceFolder(repository, folder.id, source)).rejects.toThrow()
      expect(repository.listMedia({ sourceFolderId: folder.id, offset: 0, limit: 10 })[0]!.availability).toBe("available")
      expect(repository.getSourceFolder(folder.id).scanState).toBe("failed")
    } finally {
      database.close()
    }
  })

  it("skips hidden files, such as clips that are still being exported", async () => {
    const root = await mkdtemp(join(tmpdir(), "vod-search-scan-"))
    temporaryPaths.push(root)
    for (const name of ["Stream.mp4", "._Stream.mp4", ".cutscout-export-1a2b3c4d.mp4"]) await writeFile(join(root, name), "fixture")
    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder(root, root)
      await scanSourceFolder(repository, folder.id, root)
      expect(repository.listMedia({ sourceFolderId: folder.id, offset: 0, limit: 10 }).map((media) => media.displayName)).toEqual(["Stream.mp4"])
      expect(isLibraryFile(join(root, "Stream.mp4"))).toBe(true)
      expect(isLibraryFile(join(root, ".cutscout-export-1a2b3c4d.mp4"))).toBe(false)
    } finally {
      database.close()
    }
  })

  it("discovers media and indexes a matching sidecar progressively", async () => {
    const root = await mkdtemp(join(tmpdir(), "vod-search-scan-"))
    temporaryPaths.push(root)
    await writeFile(join(root, "Kalphite fight.mp4"), Buffer.from("fixture media bytes"))
    await writeFile(join(root, "Kalphite fight.srt"), [
      "1",
      "00:00:01,000 --> 00:00:20,000",
      "We are fighting the Kalphite King.",
      "",
      "2",
      "00:00:21,000 --> 00:00:47,000",
      "I died at KK."
    ].join("\n"))

    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder(root, root)
      await scanSourceFolder(repository, folder.id, root)

      const media = repository.listMedia({ sourceFolderId: folder.id, offset: 0, limit: 10 })
      expect(media).toHaveLength(1)
      expect(media[0]!.highestCompletedStage).toBe("chunked")
      const response = new SearchService(repository).search({
        query: "died KK",
        mode: "hybrid",
        includeMissing: false,
        limit: 20
      })
      expect(response.hits[0]).toMatchObject({ mediaId: media[0]!.id, startMs: 21_000 })

      expect(repository.listJobs().filter((job) => job.stage === "enrich")).toHaveLength(1)
      expect(repository.listJobs().filter((job) => job.stage === "embed")).toHaveLength(0)
      const enrichment = repository.listJobs().find((job) => job.stage === "enrich")!
      repository.updateJob(enrichment.id, { status: "succeeded", progress: 1 })
      await scanSourceFolder(repository, folder.id, root)
      expect(repository.listJobs().find((job) => job.stage === "enrich")?.status).toBe("succeeded")
    } finally {
      database.close()
    }
  })

  it("waits for a successful probe before queueing transcription", async () => {
    const root = await mkdtemp(join(tmpdir(), "vod-search-scan-"))
    temporaryPaths.push(root)
    await writeFile(join(root, "needs-probe.mp4"), Buffer.from("fixture media bytes"))

    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder(root, root)
      await scanSourceFolder(repository, folder.id, root)

      expect(repository.listJobs().map((job) => job.stage)).toEqual(["probe"])
    } finally {
      database.close()
    }
  })

  it("ignores a configured clip output folder and removes previously indexed clips from active results", async () => {
    const root = await mkdtemp(join(tmpdir(), "vod-search-scan-"))
    temporaryPaths.push(root)
    const clipOutputFolder = join(root, "CutScout Clips")
    await mkdir(clipOutputFolder)
    await writeFile(join(root, "source.mp4"), Buffer.from("source media bytes"))
    await writeFile(join(clipOutputFolder, "exported-clip.mp4"), Buffer.from("exported clip bytes"))

    const database = openDatabase(":memory:")
    try {
      const repository = new Repository(database.db)
      const folder = repository.addSourceFolder(root, root)
      await scanSourceFolder(repository, folder.id, root)
      expect(repository.listMedia({ sourceFolderId: folder.id, offset: 0, limit: 10 })).toHaveLength(2)

      await scanSourceFolder(repository, folder.id, root, { excludedPaths: [clipOutputFolder] })
      const media = repository.listMedia({ sourceFolderId: folder.id, offset: 0, limit: 10 })
      expect(media.find((item) => item.displayName === "source.mp4")?.availability).toBe("available")
      expect(media.find((item) => item.displayName === "exported-clip.mp4")?.availability).toBe("missing")
    } finally {
      database.close()
    }
  })

  it("keeps transcription queued when the matching subtitle file has no captions", async () => {
    const { repository, folder, root } = await library({ "clip.mp4": "video", "clip.srt": "" })
    await scanSourceFolder(repository, folder.id, root)
    finishProbe(repository)
    await scanSourceFolder(repository, folder.id, root)
    expect(jobStatus(repository, "transcribe")).toBe("queued")
  })

  it("queues transcription again for a video that an earlier version gave up on", async () => {
    const { repository, folder, root } = await library({ "clip.mp4": "video" })
    await scanSourceFolder(repository, folder.id, root)
    repository.cancelJob(finishProbe(repository), "transcribe")
    await scanSourceFolder(repository, folder.id, root)
    expect(jobStatus(repository, "transcribe")).toBe("queued")
  })

  it("never queues transcription for a video without sound", async () => {
    const { repository, folder, root } = await library({ "clip.mp4": "video" })
    await scanSourceFolder(repository, folder.id, root)
    const mediaId = repository.listMedia({ offset: 0, limit: 1 })[0]!.id
    repository.updateMediaProbe(mediaId, { durationMs: 1, container: "mp4", videoCodec: "h264", audioCodec: null })
    repository.updateJob(repository.getMediaJob(mediaId, "probe")!.id, { status: "succeeded" })
    await scanSourceFolder(repository, folder.id, root)
    expect(repository.getMediaJob(mediaId, "transcribe")).toBeNull()
  })

  it("reads UTF-16 captions", async () => {
    const captions = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("1\r\n00:00:01,000 --> 00:00:02,000\r\nSapphire\r\n", "utf16le")])
    const { repository, folder, root } = await library({ "clip.mp4": "video", "clip.srt": captions })
    await scanSourceFolder(repository, folder.id, root)
    expect(repository.getTranscript(repository.listMedia({ offset: 0, limit: 1 })[0]!.id).map((segment) => segment.text)).toEqual(["Sapphire"])
  })

  it("lets captions with a language in their name fill a gap but not replace speech recognition", async () => {
    const captions = "1\n00:00:01,000 --> 00:00:02,000\nFrom the file\n"
    const { repository, folder, root } = await library({ "clip.mp4": "video" })
    await scanSourceFolder(repository, folder.id, root)
    const mediaId = finishProbe(repository)
    repository.replaceTranscript(mediaId, "whisper", "whisper-small-en:1", [{ startMs: 0, endMs: 1, text: "Heard" }])
    await writeFile(join(root, "clip.en.srt"), captions)
    await scanSourceFolder(repository, folder.id, root)
    expect(repository.getTranscript(mediaId)[0]!.text).toBe("Heard")
    await writeFile(join(root, "clip.srt"), captions)
    await scanSourceFolder(repository, folder.id, root)
    expect(repository.getTranscript(mediaId)[0]!.text).toBe("From the file")
  })

  it("indexes the rest when one subfolder cannot be opened, and keeps the videos inside it", async () => {
    const { repository, folder, root } = await library({ "clip.mp4": "video" })
    const locked = join(root, "locked")
    await mkdir(locked)
    await writeFile(join(locked, "inside.mp4"), "other video")
    await scanSourceFolder(repository, folder.id, root)
    const user = userInfo().username
    execFileSync("icacls", [locked, "/deny", `${user}:(RX)`], { stdio: "ignore" })
    try {
      await writeFile(join(root, "new.mp4"), "new video")
      await scanSourceFolder(repository, folder.id, root)
    } finally {
      execFileSync("icacls", [locked, "/remove:d", user], { stdio: "ignore" })
    }
    expect(repository.getSourceFolder(folder.id)).toMatchObject({ scanState: "idle", availableMediaCount: 3, missingMediaCount: 0 })
  })

  it("keeps the queue of a moved video", async () => {
    const { repository, folder, root } = await library({ "clip.mp4": "video" })
    await scanSourceFolder(repository, folder.id, root)
    const [before] = repository.listMedia({ offset: 0, limit: 1 })
    repository.updateJob(repository.getMediaJob(before!.id, "probe")!.id, { status: "failed", error: "gone" })
    await rename(join(root, "clip.mp4"), join(root, "renamed.mp4"))
    await scanSourceFolder(repository, folder.id, root)
    expect(repository.listMedia({ offset: 0, limit: 5 })).toMatchObject([{ id: before!.id, displayName: "renamed.mp4", availability: "available" }])
    expect(jobStatus(repository, "probe")).toBe("queued")
  })
})

describe("a video that is found in another source", () => {
  it("keeps its entry when its old folder was not scanned again yet", async () => {
    const { repository, folder, root } = await library({ "clip.mp4": "video" })
    const other = await mkdtemp(join(tmpdir(), "vod-search-scan-"))
    temporaryPaths.push(other)
    const otherFolder = repository.addSourceFolder(other, other)
    await scanSourceFolder(repository, folder.id, root)
    const [before] = repository.listMedia({ offset: 0, limit: 1 })
    await rename(join(root, "clip.mp4"), join(other, "clip.mp4"))
    await scanSourceFolder(repository, otherFolder.id, other)
    expect(repository.listMedia({ offset: 0, limit: 5 })).toMatchObject([{ id: before!.id, sourceFolderId: otherFolder.id, availability: "available" }])
  })

  it("gets an entry of its own when it is a copy", async () => {
    const { repository, folder, root } = await library({ "clip.mp4": "video" })
    await scanSourceFolder(repository, folder.id, root)
    await writeFile(join(root, "copy.mp4"), "video")
    await scanSourceFolder(repository, folder.id, root)
    expect(repository.getSourceFolder(folder.id)).toMatchObject({ availableMediaCount: 2, missingMediaCount: 0 })
  })
})

it("corrects the date of a video that is already in the library", async () => {
  const { repository, folder, root } = await library({ "20201104 - Dragon Night.mp4": "video", "clip.mp4": "other video" })
  const recorded = new Date(2021, 5, 1)
  await utimes(join(root, "clip.mp4"), recorded, recorded)
  await scanSourceFolder(repository, folder.id, root)
  const dates = (): string[] => repository.listMedia({ offset: 0, limit: 5 }).map((media) => new Date(media.createdAtMs).toDateString())
  expect(dates()).toEqual([recorded.toDateString(), new Date(2020, 10, 4).toDateString()])
  for (const media of repository.listMedia({ offset: 0, limit: 5 })) {
    repository.upsertMedia({ ...media, canonicalPath: join(root, media.relativePath), createdAtMs: Date.now() })
  }
  await scanSourceFolder(repository, folder.id, root)
  expect(dates()).toEqual([recorded.toDateString(), new Date(2020, 10, 4).toDateString()])
})

describe("captions that 0.2.0 read", () => {
  const rolling = [
    "WEBVTT", "", "00:00:00.000 --> 00:00:02.000", "hello everyone", "",
    "00:00:02.000 --> 00:00:04.000", "hello everyone", "welcome back", ""
  ].join("\n")
  const topic = { startMs: 0, endMs: 4_000, summary: "A greeting", transcript: "hello", entities: [], events: [], aliases: [], searchPhrases: [], confidence: 1 }

  async function oldLibrary(lines: Array<{ startMs: number; endMs: number; text: string }>, share = false) {
    const { repository, root, folder } = await library({ "clip.mp4": "video", "clip.vtt": rolling })
    repository.setSourceFolderSharing(folder.id, share)
    await scanSourceFolder(repository, folder.id, root)
    const mediaId = repository.listMedia({ offset: 0, limit: 1 })[0]!.id
    const file = await stat(join(root, "clip.vtt"))
    repository.replaceTranscript(mediaId, "sidecar", `sidecar-v1:${Math.round(file.mtimeMs)}:${file.size}`, lines)
    repository.replaceChunksWithTopics(mediaId, [topic], "topics-v1")
    if (share) await publishSharedMetadata(repository, mediaId)
    return { mediaId, repository, root, scan: () => scanSourceFolder(repository, folder.id, root) }
  }

  it("are read again when it repeated their lines, also from a shared file", async () => {
    const { mediaId, repository, scan } = await oldLibrary([
      { startMs: 0, endMs: 2_000, text: "hello everyone" },
      { startMs: 2_000, endMs: 4_000, text: "hello everyone welcome back" }
    ], true)
    for (let index = 0; index < 2; index += 1) {
      await scan()
      expect(repository.getTranscript(mediaId).map((segment) => segment.text)).toEqual(["hello everyone", "welcome back"])
    }
  })

  it("are read again by another computer that got them from the shared file", async () => {
    const garbled = await oldLibrary([{ startMs: 0, endMs: 2_000, text: "hello everyone" }, { startMs: 2_000, endMs: 4_000, text: "hello everyone welcome back" }], true)
    const right = await oldLibrary([{ startMs: 0, endMs: 2_000, text: "hello everyone" }, { startMs: 2_000, endMs: 4_000, text: "welcome back" }], true)
    for (const [{ root }, version] of [[garbled, /^sidecar-v2:/], [right, /^shared-v1:/]] as const) {
      const database = openDatabase(":memory:")
      try {
        const repository = new Repository(database.db)
        await scanSourceFolder(repository, repository.addSourceFolder(root, root).id, root)
        const { id } = repository.listMedia({ offset: 0, limit: 1 })[0]!
        expect(repository.getTranscriptVersion(id)).toMatch(version)
        expect(repository.getTranscript(id).map((segment) => segment.text)).toEqual(["hello everyone", "welcome back"])
      } finally {
        database.close()
      }
    }
  })

  it("stay repaired after a second computer shared them again, or the captions are gone", async () => {
    const garbled = [{ startMs: 0, endMs: 2_000, text: "hello everyone" }, { startMs: 2_000, endMs: 4_000, text: "hello everyone welcome back" }]
    const { mediaId, repository, root, scan } = await oldLibrary(garbled, true)
    await scan()
    const { quickFingerprint } = repository.getMedia(mediaId)
    const path = sharedBundlePath(root, quickFingerprint)
    const bundle = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>
    await writeFile(path, JSON.stringify({ ...bundle, transcriptVersion: "shared-v1:of-the-other-computer" }))
    const texts = () => repository.getTranscript(mediaId).map((segment) => segment.text)
    await scan()
    expect(texts()).toEqual(["hello everyone", "welcome back"])
    await rm(join(root, "clip.vtt"))
    await scan()
    expect(texts()).toEqual(["hello everyone", "welcome back"])
  })

  it("keep their summaries when their text was right", async () => {
    const { mediaId, repository, scan } = await oldLibrary([
      { startMs: 0, endMs: 2_000, text: "hello everyone" },
      { startMs: 2_000, endMs: 4_000, text: "welcome back" }
    ])
    await scan()
    expect(repository.getTranscriptVersion(mediaId)).toMatch(/^sidecar-v2:/)
    expect(repository.getMediaSummaries(mediaId)).toHaveLength(1)
  })
})

it.each(["clip.srt", "clip.en.srt"])("keeps corrected captions in %s while the shared file still holds the old ones", async (name) => {
  const captions = (text: string): string => `1\n00:00:01,000 --> 00:00:02,000\n${text}\n`
  const { repository, folder, root } = await library({ "clip.mp4": "video", [name]: captions("The nite") })
  repository.setSourceFolderSharing(folder.id, true)
  await scanSourceFolder(repository, folder.id, root)
  const mediaId = repository.listMedia({ offset: 0, limit: 1 })[0]!.id
  repository.replaceChunksWithTopics(mediaId, [
    { startMs: 1_000, endMs: 2_000, summary: "A knight", transcript: "The nite", entities: [], events: [], aliases: [], searchPhrases: [], confidence: 1 }
  ], "topics-v1")
  await publishSharedMetadata(repository, mediaId)
  await writeFile(join(root, name), captions("The knight"))
  const later = new Date(Date.now() + 5_000)
  await utimes(join(root, name), later, later)
  for (let index = 0; index < 2; index += 1) {
    await scanSourceFolder(repository, folder.id, root)
    expect(repository.getTranscript(mediaId)[0]!.text).toBe("The knight")
  }
})

it.each([["clip.srt", "The knight"], ["clip.en.srt", "The night"]])("treats an old %s that is added to a transcript from the sound the same on every computer", async (name, expected) => {
  const { repository, folder, root } = await library({ "clip.mp4": "video" })
  repository.setSourceFolderSharing(folder.id, true)
  await scanSourceFolder(repository, folder.id, root)
  const mediaId = finishProbe(repository)
  repository.replaceTranscript(mediaId, "whisper", "whisper-small-en:1", [{ startMs: 1_000, endMs: 2_000, text: "The night" }])
  repository.replaceChunksWithTopics(mediaId, [
    { startMs: 1_000, endMs: 2_000, summary: "A knight", transcript: "The night", entities: [], events: [], aliases: [], searchPhrases: [], confidence: 1 }
  ], "topics-v1")
  await publishSharedMetadata(repository, mediaId)
  const second = await library({})
  const other = second.repository.addSourceFolder(root, root)
  await scanSourceFolder(second.repository, other.id, root)

  await writeFile(join(root, name), "1\n00:00:01,000 --> 00:00:02,000\nThe knight\n")
  await utimes(join(root, name), new Date(2020, 0, 1), new Date(2020, 0, 1))
  const third = await library({})
  for (const [each, id] of [[repository, folder.id], [second.repository, other.id], [third.repository, third.repository.addSourceFolder(root, root).id]] as const) {
    await scanSourceFolder(each, id, root)
    expect(each.getTranscript(each.listMedia({ offset: 0, limit: 1 })[0]!.id)[0]!.text).toBe(expected)
  }
})

it.each(["clip.srt", "clip.en.srt"])("takes corrections in %s where the transcript came from the shared file", async (name) => {
  const captions = (text: string): string => `1\n00:00:01,000 --> 00:00:02,000\n${text}\n`
  const { repository, folder, root } = await library({ "clip.mp4": "video", [name]: captions("The nite") })
  repository.setSourceFolderSharing(folder.id, true)
  await scanSourceFolder(repository, folder.id, root)
  const mediaId = repository.listMedia({ offset: 0, limit: 1 })[0]!.id
  repository.replaceChunksWithTopics(mediaId, [
    { startMs: 1_000, endMs: 2_000, summary: "A knight", transcript: "The nite", entities: [], events: [], aliases: [], searchPhrases: [], confidence: 1 }
  ], "topics-v1")
  await publishSharedMetadata(repository, mediaId)

  const second = await library({})
  const other = second.repository.addSourceFolder(root, root)
  const scan = async (): Promise<string> => {
    await scanSourceFolder(second.repository, other.id, root)
    return second.repository.getTranscript(second.repository.listMedia({ offset: 0, limit: 1 })[0]!.id)[0]!.text
  }
  expect(await scan()).toBe("The nite")
  // The other library shares it again, as it does when sharing is turned on there.
  second.repository.setSourceFolderSharing(other.id, true)
  await publishSharedMetadata(second.repository, second.repository.listMedia({ offset: 0, limit: 1 })[0]!.id)
  expect(await scan()).toBe("The nite")
  // Even when it does so after the correction, but before it has noticed that.
  await new Promise((resolve) => setTimeout(resolve, 20))
  await writeFile(join(root, name), captions("The knight"))
  await new Promise((resolve) => setTimeout(resolve, 20))
  await publishSharedMetadata(second.repository, second.repository.listMedia({ offset: 0, limit: 1 })[0]!.id)
  expect(await scan()).toBe("The knight")
  expect(await scan()).toBe("The knight")
})

describe("matchSubtitles", () => {
  const pick = (names: string[]): string | undefined => matchSubtitles(names.map((name) => `C:\\v\\${name}`)).get("c:\\v\\talk [abc]")?.path.slice(5)

  it("prefers the video's own name, then English, then any other language", () => {
    expect(pick(["Talk [abc].en.srt", "Talk [abc].vtt", "Talk [abc].es.srt"])).toBe("Talk [abc].vtt")
    expect(pick(["Talk [abc].es.srt", "Talk [abc].en-orig.vtt", "Talk [abc].en.vtt"])).toBe("Talk [abc].en.vtt")
    expect(pick(["Talk [abc].pt-BR.cc.srt"])).toBe("Talk [abc].pt-BR.cc.srt")
  })

  it("ignores forced tracks and suffixes that are not a language", () => {
    expect(pick(["Talk [abc].en.forced.srt", "Talk [abc].cut.srt", "Talk [abc] 2.srt"])).toBeUndefined()
  })
})

const databases: Array<{ close(): void }> = []
afterEach(() => { for (const database of databases.splice(0)) database.close() })

async function library(files: Record<string, string | Buffer>) {
  const root = await mkdtemp(join(tmpdir(), "vod-search-scan-"))
  temporaryPaths.push(root)
  for (const [name, content] of Object.entries(files)) await writeFile(join(root, name), content)
  const database = openDatabase(":memory:")
  databases.push(database)
  const repository = new Repository(database.db)
  return { repository, root, folder: repository.addSourceFolder(root, root) }
}

/** Does what a successful probe of a video with sound does. */
function finishProbe(repository: Repository): string {
  const mediaId = repository.listMedia({ offset: 0, limit: 1 })[0]!.id
  repository.updateMediaProbe(mediaId, { durationMs: 1, container: "mp4", videoCodec: "h264", audioCodec: "aac" })
  repository.updateJob(repository.getMediaJob(mediaId, "probe")!.id, { status: "succeeded" })
  repository.enqueueJob(mediaId, "transcribe")
  return mediaId
}

function jobStatus(repository: Repository, stage: "probe" | "transcribe"): string | undefined {
  return repository.listJobs().find((job) => job.stage === stage)?.status
}
