import type { MediaAsset, MediaDetail } from "@vod-search/contracts"
import { describe, expect, it } from "vitest"
import type { ShortDraft } from "@/app-types"
import { createShortFormProject } from "@/features/shorts/short-form-project"
import { deleteUnreadableDrafts, loadDrafts, relinkDrafts, saveDrafts, unreadableDrafts } from "./drafts"

function draft(id: string, updatedAtMs: number): ShortDraft {
  const detail = { media: { id: "a", displayName: "Raid.mp4", durationMs: 60_000, quickFingerprint: "raid" }, transcript: [] } as unknown as MediaDetail
  return { id, project: createShortFormProject(detail, 1_000, 5_000), updatedAtMs, exportedPath: null }
}

function memoryStorage(initial?: unknown) {
  let value = initial === undefined ? null : typeof initial === "string" ? initial : JSON.stringify(initial)
  return { getItem: () => value, setItem: (_key: string, next: string) => { value = next } }
}

describe("saved drafts", () => {
  it("come back the way they were saved, newest first", () => {
    const storage = memoryStorage()
    expect(saveDrafts([draft("old", 1), draft("new", 2)], storage)).toBe(true)
    expect(loadDrafts(storage)).toEqual([draft("new", 2), draft("old", 1)])
  })

  it("keeps every draft, and says so when there is no room", () => {
    const storage = memoryStorage()
    saveDrafts(Array.from({ length: 120 }, (_, index) => draft(String(index), index)), storage)
    expect(loadDrafts(storage)).toHaveLength(120)
    expect(saveDrafts([draft("new", 1)], { setItem: () => { throw new DOMException("Full", "QuotaExceededError") } })).toBe(false)
  })

  it("moves values that are out of range to the nearest limit", () => {
    const { project, ...rest } = draft("bent", 1)
    const saved = {
      ...rest,
      project: {
        ...project,
        layout: { ...project.layout, contentFraction: 0.8200000000000001, contentRect: { x: -0.0001, y: 0, width: 1, height: 1 } },
        captionStyle: { ...project.captionStyle, fontSize: 20 },
        captions: [{ id: "1", startMs: 1_000.4, endMs: 2_000, text: "字".repeat(260) }]
      }
    }
    const [loaded] = loadDrafts(memoryStorage([saved]))
    expect(unreadableDrafts()).toEqual([])
    expect(loaded!.project.layout).toEqual({ ...project.layout, contentFraction: 0.82 })
    expect(loaded!.project.captionStyle.fontSize).toBe(36)
    expect(loaded!.project.captions).toEqual([{ id: "1", startMs: 1_000, endMs: 2_000, text: "字".repeat(240) }])
  })

  it("reads drafts from before recordings had a fingerprint in them", () => {
    const { mediaFingerprint: _, ...project } = draft("old", 1).project
    expect(loadDrafts(memoryStorage([{ ...draft("old", 1), project }]))[0]!.project).toEqual(project)
  })
})

describe("drafts that cannot be read", () => {
  const good = draft("good", 1)
  const later = { ...draft("later", 2), project: { ...good.project, title: "From a later version", layout: { mode: "circle" } } }

  it("stay in storage through every save, beside the ones that can", () => {
    const storage = memoryStorage([later, null, { id: "bad" }, good])
    expect(loadDrafts(storage)).toEqual([good])
    expect(unreadableDrafts()).toEqual(["From a later version", null, null])
    saveDrafts([], storage)
    saveDrafts([good], storage)
    expect(JSON.parse(storage.getItem()!)).toEqual(JSON.parse(JSON.stringify([good, later, null, { id: "bad" }])))
    expect(loadDrafts(storage)).toEqual([good])
    expect(unreadableDrafts()).toHaveLength(3)
  })

  it.each(["not json", "{}"])("keep the whole text when it is %s", (text) => {
    const storage = memoryStorage(text)
    expect(loadDrafts(storage)).toEqual([])
    saveDrafts([good], storage)
    expect(loadDrafts(storage)).toEqual([good])
    expect(JSON.parse(storage.getItem()!)).toContain(text)
  })

  it("go away only when asked to", () => {
    const storage = memoryStorage([later, good])
    deleteUnreadableDrafts(loadDrafts(storage), storage)
    expect(unreadableDrafts()).toEqual([])
    expect(JSON.parse(storage.getItem()!)).toHaveLength(1)
  })
})

describe("relinkDrafts", () => {
  const library = (recordings: Record<string, string>) =>
    new Map(Object.entries(recordings).map(([id, quickFingerprint]) => [id, { id, quickFingerprint, availability: "missing" } as MediaAsset]))
  const drafts = [draft("one", 1)]

  it("follows a recording that came back under a new id", () => {
    const [linked] = relinkDrafts(drafts, library({ b: "raid", c: "other" }))
    expect(linked).toEqual({ ...drafts[0], project: { ...drafts[0]!.project, mediaId: "b" } })
  })

  it("takes a copy whose file is there when the recording came back twice", () => {
    const copies = library({ b: "raid", c: "raid" })
    copies.get("c")!.availability = "available"
    expect(relinkDrafts(drafts, copies)[0]!.project.mediaId).toBe("c")
  })

  it("goes to the other copy while the file it used is gone", () => {
    const copies = library({ a: "raid", b: "raid" })
    copies.get("b")!.availability = "available"
    expect(relinkDrafts(drafts, copies)[0]!.project.mediaId).toBe("b")
    copies.get("a")!.availability = "available"
    expect(relinkDrafts(drafts, copies)).toBe(drafts)
  })

  it("leaves a draft alone while its recording is known or away", () => {
    expect(relinkDrafts(drafts, library({ a: "raid", b: "raid" }))).toBe(drafts)
    expect(relinkDrafts(drafts, library({ c: "other" }))).toBe(drafts)
  })

  it("notes the fingerprint of a known recording that has a new one", () => {
    const { mediaFingerprint: _, ...project } = drafts[0]!.project
    for (const saved of [{ ...drafts[0]!, project }, { ...drafts[0]!, project: { ...project, mediaFingerprint: "while it was recording" } }]) {
      expect(relinkDrafts([saved], library({ a: "raid" }))).toEqual(drafts)
    }
  })
})
