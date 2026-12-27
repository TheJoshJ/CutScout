import { youtubeId, type MediaAsset } from "@vod-search/contracts"
import type { DateRange } from "./format"
import { describeMedia, type MediaPipeline } from "./pipeline"
import { cleanMediaTitle } from "./search-workflow"

export type LibrarySort = "newest" | "oldest" | "title" | "longest"
export type LibraryFilter = "all" | "searchable" | "working" | "attention"

/** Put a series number first so it survives even in a narrow video picker. */
export function videoTitle(value: string): { title: string; episode: string | null; name: string } {
  const title = cleanMediaTitle(value) || value
  const match = /[([]\s*((?:day|part|episode|ep\.?)\s*#?\d+)\s*[)\]]/i.exec(title)
  if (!match || (match[0].startsWith("(") !== match[0].endsWith(")"))) return { title, episode: null, name: title }
  const episode = match[1]!.replace(/\s+/g, " ")
  const prefix = title.slice(0, match.index).replace(/[\s|–—-]+$/, "")
  const suffix = title.slice(match.index + match[0].length).replace(/^[\s.|:–—-]+|[\s|]+$/g, "")
  const name = [prefix, suffix].filter(Boolean).join(" · ")
  return name ? { title, episode, name } : { title, episode: null, name: title }
}

export function libraryLayout(media: MediaAsset[], preference: string | null): "list" | "grid" {
  if (preference === "grid" || preference === "list") return preference
  return media.length > 0 && media.every((item) => youtubeId(item.id)) ? "list" : "grid"
}

export function canOfferClip(media: MediaAsset): boolean {
  return !youtubeId(media.id) && media.availability === "available" && (media.durationMs ?? 0) > 1
}

export interface LibraryView {
  sort: LibrarySort
  filter: LibraryFilter
  folderId: string | null
}

export function arrangeLibrary(media: MediaAsset[], pipelines: Map<string, MediaPipeline>, view: LibraryView): MediaAsset[] {
  return media
    .filter((item) => view.folderId === null || item.sourceFolderId === view.folderId)
    .filter((item) => view.filter === "all" || filterFor(item, pipelines.get(item.id)) === view.filter)
    .sort(comparators[view.sort])
}

export function countByFilter(media: MediaAsset[], pipelines: Map<string, MediaPipeline>): Record<LibraryFilter, number> {
  const counts: Record<LibraryFilter, number> = { all: media.length, searchable: 0, working: 0, attention: 0 }
  for (const item of media) {
    const filter = filterFor(item, pipelines.get(item.id))
    if (filter) counts[filter] += 1
  }
  return counts
}

/** Videos from the chosen dates whose name or folder contains every searched word. File extensions are not part of a name. */
export function matchTitles(media: MediaAsset[], query: string, { createdAfterMs = -Infinity, createdBeforeMs = Infinity }: DateRange = {}): MediaAsset[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return media.filter((item) => {
    if (item.createdAtMs < createdAfterMs || item.createdAtMs > createdBeforeMs) return false
    const name = `${cleanMediaTitle(item.displayName)} ${item.relativePath.replace(/\.[^.\\/]+$/, "")}`.toLocaleLowerCase()
    return words.every((word) => name.includes(word))
  })
}

function filterFor(item: MediaAsset, pipeline: MediaPipeline | undefined): Exclude<LibraryFilter, "all"> | null {
  const { state } = describeMedia(item, pipeline)
  if (state === "searchable") return "searchable"
  if (state === "attention" || state === "missing") return "attention"
  return state === "silent" ? null : "working"
}

const byTitle = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })
const comparators: Record<LibrarySort, (left: MediaAsset, right: MediaAsset) => number> = {
  newest: (left, right) => right.createdAtMs - left.createdAtMs,
  oldest: (left, right) => left.createdAtMs - right.createdAtMs,
  title: (left, right) => byTitle.compare(cleanMediaTitle(left.displayName), cleanMediaTitle(right.displayName)),
  longest: (left, right) => (right.durationMs ?? 0) - (left.durationMs ?? 0)
}
