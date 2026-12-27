import { shortFormProjectSchema, type MediaAsset } from "@vod-search/contracts"
import type { z } from "zod"
import type { ShortDraft } from "@/app-types"

const storageKey = "cutscout-short-drafts"

/**
 * Saved shorts this version cannot read, exactly as they were stored. Every save
 * writes them back, so none is lost and a later version can try again.
 */
let unreadable: unknown[] = []

export function loadDrafts(storage: Pick<Storage, "getItem"> = localStorage): ShortDraft[] {
  unreadable = []
  return savedEntries(storage.getItem(storageKey)).flatMap((entry) => {
    const draft = readDraft(entry)
    if (draft) return [draft]
    unreadable.push(entry)
    return []
  })
}

/** Returns false when there is no room left. What was saved before then stays. */
export function saveDrafts(drafts: ShortDraft[], storage: Pick<Storage, "setItem"> = localStorage): boolean {
  const newestFirst = [...drafts].sort((left, right) => right.updatedAtMs - left.updatedAtMs)
  try {
    storage.setItem(storageKey, JSON.stringify([...newestFirst, ...unreadable]))
    return true
  } catch {
    return false
  }
}

/** Titles of the saved shorts that could not be read. Null for those whose title is lost too. */
export function unreadableDrafts(): Array<string | null> {
  return unreadable.map((entry) => {
    const title = (entry as { project?: { title?: unknown } | null } | null)?.project?.title
    return typeof title === "string" && title ? title : null
  })
}

export function deleteUnreadableDrafts(drafts: ShortDraft[], storage: Pick<Storage, "setItem"> = localStorage): void {
  unreadable = []
  saveDrafts(drafts, storage)
}

/**
 * Ties each draft to its recording. A recording gets a new id when its folder is
 * removed and added again, but its fingerprint stays the same. Returns the same
 * array when there is nothing to change.
 */
export function relinkDrafts(drafts: ShortDraft[], mediaById: ReadonlyMap<string, MediaAsset>): ShortDraft[] {
  let changed = false
  const linked = drafts.map((draft) => {
    const { mediaId, mediaFingerprint } = draft.project
    const known = mediaById.get(mediaId)
    const copies = known?.availability === "available" || !mediaFingerprint ? [] : [...mediaById.values()].filter((item) => item.quickFingerprint === mediaFingerprint)
    // Copies of one file are the same recording, so any of them will do.
    const recording = copies.find((item) => item.availability === "available") ?? known ?? copies[0]
    if (!recording || (recording.id === mediaId && recording.quickFingerprint === mediaFingerprint)) return draft
    changed = true
    return { ...draft, project: { ...draft.project, mediaId: recording.id, mediaFingerprint: recording.quickFingerprint } }
  })
  return changed ? linked : drafts
}

function savedEntries(saved: string | null): unknown[] {
  if (saved === null) return []
  try {
    const entries: unknown = JSON.parse(saved)
    if (Array.isArray(entries)) return entries
  } catch { /* Kept as it is, below. */ }
  return [saved]
}

function readDraft(entry: unknown): ShortDraft | null {
  const item = entry as Partial<ShortDraft> | null
  if (typeof item?.id !== "string") return null
  const saved = shortFormProjectSchema.safeParse(item.project)
  const { data: project } = saved.success ? saved : shortFormProjectSchema.safeParse(moveIntoRange(item.project, saved.error.issues))
  return project ? { id: item.id, project, updatedAtMs: Number(item.updatedAtMs) || 0, exportedPath: item.exportedPath ?? null } : null
}

/** Moves numbers that are out of range to the nearest limit, and cuts text and lists that are too long. */
function moveIntoRange(project: unknown, issues: z.core.$ZodIssue[]): unknown {
  const moved = structuredClone(project)
  for (const issue of issues) {
    const key = issue.path.at(-1)
    if (key === undefined) continue
    const parent = issue.path.slice(0, -1).reduce((value, step) => value[step] as Values, moved as Values)
    const value = parent[key]
    if (issue.code === "too_big") parent[key] = typeof value === "number" ? issue.maximum : (value as string | unknown[]).slice(0, Number(issue.maximum))
    else if (issue.code === "too_small" && typeof value === "number") parent[key] = issue.minimum
    else if (issue.code === "invalid_type" && typeof value === "number") parent[key] = Math.round(value)
  }
  return moved
}

type Values = Record<PropertyKey, unknown>
