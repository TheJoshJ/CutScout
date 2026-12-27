import type { SearchHit } from "@vod-search/contracts"
import type { OrganizedSearchResults } from "./search-workflow"

export function momentHeading({ outcome, shownCount }: OrganizedSearchResults): string {
  if (outcome === "none") return "No close matches"
  return `${shownCount} ${outcome === "related" ? "related " : ""}${shownCount === 1 ? "moment" : "moments"}`
}

/** A highlighted word can overlap by chance even when only meaning produced the hit. */
export function matchLabel(reasons: SearchHit["matchReasons"]): string | null {
  if (reasons.includes("transcript")) return null
  if (reasons.includes("tag")) return "Summary or tags"
  if (reasons.includes("similar")) return "Similar word"
  return reasons.includes("semantic") ? "Similar meaning" : null
}

export interface SearchResultCopy {
  transcript: string
  summary: string | null
}

export function getSearchResultCopy(transcriptExcerpt: string, summary: string | null): SearchResultCopy {
  const transcript = transcriptExcerpt.trim()
  const cleanSummary = summary?.trim() || null

  if (!transcript) return { transcript: cleanSummary ?? "No transcript context available.", summary: null }
  if (!cleanSummary || areDisplayTextsEquivalent(transcript, cleanSummary)) {
    return { transcript, summary: null }
  }

  return { transcript, summary: cleanSummary }
}

export function areDisplayTextsEquivalent(left: string, right: string): boolean {
  const normalizedLeft = normalizeDisplayText(left)
  const normalizedRight = normalizeDisplayText(right)
  return normalizedLeft.length > 0 && normalizedLeft === normalizedRight
}

function normalizeDisplayText(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}
