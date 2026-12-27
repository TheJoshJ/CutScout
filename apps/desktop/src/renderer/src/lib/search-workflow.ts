import type { SearchHit, SearchMode } from "@vod-search/contracts"

export interface SearchVideoGroup {
  mediaId: string
  title: string
  relativePath: string
  createdAtMs: number
  /** Best first. */
  hits: SearchHit[]
}

export interface OrganizedSearchResults {
  /**
   * "found": moments worth counting. "related": nobody says the words, and these
   * are the closest in meaning. "none": nothing is close enough to offer.
   */
  outcome: "found" | "related" | "none"
  /** Videos in order of their best hit. */
  groups: SearchVideoGroup[]
  shownCount: number
  /** Keep lower-ranked lines separate so exploring them never changes the match count. */
  weaker: SearchHit[]
}

export interface HighlightedTextPart {
  text: string
  match: boolean
}

/** Groups hits by video. Hits far below the best one, or not close enough in meaning, are only shown on request. */
export function organizeSearchHits(hits: SearchHit[], { mode, passages }: { mode: SearchMode; passages: number }): OrganizedSearchResults {
  const sorted = [...hits].sort((left, right) => right.score - left.score || left.startMs - right.startMs)
  // Similar words can be misheard ones. That only matters when nobody says the words themselves.
  const isSaid = hits.some((hit) => hit.matchReasons.includes("transcript"))
  const hasWords = (hit: SearchHit): boolean => hit.matchReasons.some((reason) => reason === "similar" ? !isSaid : reason !== "semantic")
  const isNear = (hit: SearchHit): boolean => !hasWords(hit) && hit.matchReasons.includes("semantic")
  const wordsCut = Math.max(12, (sorted[0]?.score ?? 0) * 0.45)
  // Scores for meaning lie close together: half of the 100 nearest passages reach 85% of the best.
  const meaningCut = Math.max(wordsCut, closeInMeaning(mode, passages), (sorted.find(isNear)?.score ?? 0) * 0.9)
  // A broad topic can have dozens of equally close neighbours in one video.
  // Keep room for other recordings without limiting places that say the words.
  const perVideo = new Map<string, number>()
  let related = 0
  const strong = sorted.filter((hit) => {
    if (hasWords(hit)) return hit.score >= wordsCut
    if (!isNear(hit) || hit.score < meaningCut || related >= 10) return false
    const count = perVideo.get(hit.mediaId) ?? 0
    if (count >= 4) return false
    perVideo.set(hit.mediaId, count + 1)
    related++
    return true
  })
  const selected = new Set(strong)
  return {
    // Someone who searches by meaning asked for exactly these.
    outcome: strong.length === 0 ? "none" : mode === "semantic" || strong.some(hasWords) ? "found" : "related",
    groups: groupByVideo(strong),
    shownCount: strong.length,
    weaker: sorted.filter((hit) => !selected.has(hit))
  }
}

export function groupByVideo(hits: SearchHit[]): SearchVideoGroup[] {
  const groups = new Map<string, SearchVideoGroup>()
  for (const hit of hits) {
    const group = groups.get(hit.mediaId)
    if (group) group.hits.push(hit)
    else groups.set(hit.mediaId, { mediaId: hit.mediaId, title: cleanMediaTitle(hit.title), relativePath: hit.relativePath, createdAtMs: hit.createdAtMs, hits: [hit] })
  }
  return [...groups.values()]
}

/**
 * The score a hit needs when nothing but its meaning matches. There is always a
 * nearest passage, also for words nobody said, and the more passages there are,
 * the nearer it is by chance. Measured with 30 queries about things nobody
 * mentions, 9 in 10 stayed below 16.2 in a library of 6 passages and below 20.1
 * in one of 2,000. Of the queries that rephrase a spoken line, 9 in 10 reached
 * 16.6 and 20.2.
 */
function closeInMeaning(mode: SearchMode, passages: number): number {
  const score = 15.4 + 1.3 * Math.log10(Math.max(1, passages))
  // Meaning earns up to 65 points in this mode, and 35 next to exact words.
  return mode === "semantic" ? score * 65 / 35 : score
}

export function cleanMediaTitle(value: string): string {
  return value
    .replace(/\.(mp4|mkv|webm|mov|avi|m4v|ts)$/i, "")
    .replace(/^\d{8}\s*[-–—]\s*/, "")
    .replace(/\s*\[[A-Za-z0-9_-]{8,16}\]\s*$/, "")
    .trim()
}

export function splitQueryMatches(text: string, query: string): HighlightedTextPart[] {
  const terms = queryTerms(query)
  if (terms.length === 0 || !text) return [{ text, match: false }]
  const tokens = text.match(/[\p{L}\p{N}'’-]+|[^\p{L}\p{N}'’-]+/gu) ?? [text]
  const parts: HighlightedTextPart[] = []
  for (const token of tokens) {
    const match = /[\p{L}\p{N}]/u.test(token) && terms.some((term) => wordMatchesQueryTerm(token, term))
    const previous = parts.at(-1)
    if (previous?.match === match) previous.text += token
    else parts.push({ text: token, match })
  }
  // One stroke across a phrase: join matches that only a space separates.
  return parts.reduce<HighlightedTextPart[]>((joined, part, index) => {
    const previous = joined.at(-1)
    const bridgesMatches = !part.match && part.text.trim() === "" && previous?.match && parts[index + 1]?.match
    if (previous?.match && (part.match || bridgesMatches)) previous.text += part.text
    else joined.push({ ...part })
    return joined
  }, [])
}

/** Finds lines that have every word of the query. Stricter than highlights: only endings may differ. */
export function sayEveryWord(query: string): (text: string) => boolean {
  const terms = queryTerms(query)
  return (text) => {
    const words = (text.match(/[\p{L}\p{N}'’-]+/gu) ?? []).map(normalizeWord)
    return terms.length > 0 && terms.every((term) => words.some((word) => startsWithTerm(word, term)))
  }
}

function queryTerms(query: string): string[] {
  return [...new Set((query.match(/[\p{L}\p{N}'’-]+/gu) ?? [])
    .map(normalizeWord)
    .filter((term) => term.length >= 2))]
}

function startsWithTerm(word: string, term: string): boolean {
  return word === term || (term.length >= 3 && word.startsWith(term)) || (word.length >= 3 && term === `${word}s`)
}

function wordMatchesQueryTerm(word: string, term: string): boolean {
  const candidate = normalizeWord(word)
  if (!candidate) return false
  if (candidate === term) return true
  // "dog" for "dogs" and "box" for "boxes", but not "Tim" for "times".
  if (candidate.length >= 3 && (term === `${candidate}s` || (term === `${candidate}es` && /(?:[sxzo]|[cs]h)$/.test(candidate)))) return true
  if (term.length >= 3 && candidate.startsWith(term)) return true
  // "king" is also how "speaking" ends, so words like it only match from the start.
  if (/^.?(?:ing|ed|er|est|ly)$/.test(term)) return false
  if (term.length >= 3 && candidate.includes(term)) return true
  // "dragon" for "dragons", but not "some" for "something".
  if (candidate.length >= 4 && candidate.length >= term.length * 0.6 && term.includes(candidate)) return true
  if (term.length < 4 || candidate.length < term.length) return false
  for (const suffixLength of [term.length, term.length + 1]) {
    const suffix = candidate.slice(-suffixLength)
    if (candidate.length >= suffixLength && suffix[0] === term[0] && editDistance(suffix, term) <= 1) return true
  }
  return false
}

function normalizeWord(value: string): string {
  return value.toLocaleLowerCase("en-US").replace(/[^\p{L}\p{N}]/gu, "")
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex]
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1]! + 1,
        previous[rightIndex]! + 1,
        previous[rightIndex - 1]! + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1)
      )
    }
    previous.splice(0, previous.length, ...current)
  }
  return previous[right.length]!
}
