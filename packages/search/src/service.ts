import type { SearchHit, SearchRequest, SearchResponse } from "@vod-search/contracts"
import { toFtsQuery } from "./query.js"
import { SemanticLocator, type PassageEncoder } from "./semantic-moments.js"
import { analyzeTextMatch, findTimedTexts, isCoherentTextMatch, type MatchedMoment, type TimedText } from "./relevance.js"
import { SEARCH_MODE_WEIGHTS, lexicalRankQuality, scoreSearchResult, semanticDistanceQuality, textMatchQuality } from "./scoring.js"

export interface LexicalSearchRecord {
  chunkId: number
  mediaId: string
  title: string
  relativePath: string
  createdAtMs: number
  startMs: number
  endMs: number
  transcript: string
  summary: string | null
  entitiesJson: string
  eventsJson: string
  aliasesJson: string
  searchPhrasesJson: string
  availability: "available" | "missing"
  rank: number
}

export interface SearchRepository {
  lexicalSearch(
    query: string,
    includeMissing: boolean,
    limit: number,
    createdAfterMs?: number,
    createdBeforeMs?: number,
    mediaIds?: string[]
  ): LexicalSearchRecord[]
  countSearchChunks(): number
  countSemanticChunks?(includeMissing: boolean, after?: number, before?: number, ids?: string[]): number
  getTranscriptSegmentsInRange?(mediaId: string, startMs: number, endMs: number): TimedText[]
  semanticSearch?(
    embedding: Float32Array,
    includeMissing: boolean,
    limit: number,
    createdAfterMs?: number,
    createdBeforeMs?: number,
    mediaIds?: string[]
  ): LexicalSearchRecord[]
}

/** Hits this close together are the same moment. */
const sameMomentMs = 15_000

interface ScoredHit extends Pick<SearchHit, "entities" | "events" | "matchReasons" | "score" | "scoreBreakdown"> {
  row: LexicalSearchRecord
  focused?: TimedText
  /** Whether any query word occurs in the transcript, so there is a line to look for. */
  mentioned: boolean
}

export class SearchService {
  private readonly locator = new SemanticLocator()
  constructor(private readonly repository: SearchRepository) {}

  search(request: SearchRequest, semanticEmbedding?: Float32Array): SearchResponse {
    return this.rank(request, semanticEmbedding).finish()
  }

  async searchMoments(request: SearchRequest, embedding: Float32Array, encoder: PassageEncoder): Promise<SearchResponse> {
    const { hits, finish } = this.rank(request, embedding)
    const read = this.repository.getTranscriptSegmentsInRange?.bind(this.repository)
    const passages = hits.filter((hit) => hit.matchReasons.length === 1 && hit.matchReasons[0] === "semantic")
    if (!read || !passages.length || (request.mode === "hybrid" && hits.length - passages.length >= request.limit)) return finish()
    try {
      const matches = await this.locator.locate(request.query, embedding, passages.map((hit) => hit.row),
        (row) => read(row.mediaId, row.startMs, row.endMs), encoder)
      for (const hit of passages) {
        const match = matches.get(hit.row.chunkId)
        if (!match) continue
        hit.focused = match.moment
        const scored = scoreSearchResult(request.mode, { semantic: match.quality, lexical: 0, transcript: 0, summary: 0, metadata: 0 })
        hit.score = scored.score
        hit.scoreBreakdown = scored.breakdown
      }
      hits.sort((a, b) => b.score - a.score)
    } catch (error) {
      console.warn("Using passage times because the nearest lines could not be compared.", error)
    }
    return finish()
  }

  private rank(request: SearchRequest, semanticEmbedding?: Float32Array) {
    const startedAt = performance.now()
    const lexical = request.mode === "semantic" ? [] : this.repository.lexicalSearch(
      toFtsQuery(request.query),
      request.includeMissing,
      100,
      request.createdAfterMs,
      request.createdBeforeMs,
      request.mediaIds
    )
    const semantic = request.mode !== "keyword" && semanticEmbedding && this.repository.semanticSearch
      ? this.repository.semanticSearch(
          semanticEmbedding,
          request.includeMissing,
          100,
          request.createdAfterMs,
          request.createdBeforeMs,
          request.mediaIds
        )
      : []
    const lexicalRanks = new Map(lexical.map((row, index) => [row.chunkId, index + 1]))
    const semanticDistances = new Map(semantic.map((row) => [row.chunkId, row.rank]))
    const candidates = new Map<number, LexicalSearchRecord>()
    for (const row of lexical) candidates.set(row.chunkId, row)
    for (const row of semantic) candidates.set(row.chunkId, row)

    const exact = request.mode === "keyword"
    const found = [...candidates.values()].map((row) => ({ row, transcriptMatch: analyzeTextMatch(row.transcript, request.query, exact) }))
    // "right" can be a misheard "light". Where people do say "light", it only counts as a weaker match.
    const isSaid = found.some(({ transcriptMatch }) => transcriptMatch.said)
    const hits = found.flatMap(({ row, transcriptMatch }): ScoredHit[] => {
      const entities = parseStringValues(row.entitiesJson, "name")
      const events = parseStringValues(row.eventsJson, "type")
      const aliases = parseStringValues(row.aliasesJson)
      const searchPhrases = parseStringValues(row.searchPhrasesJson)
      const summaryMatch = analyzeTextMatch(row.summary ?? "", request.query, exact)
      const tagMatches = [...entities, ...events, ...aliases, ...searchPhrases]
        .map((value) => analyzeTextMatch(value, request.query, exact))
      const transcriptEvidence = isCoherentTextMatch(transcriptMatch)
      const summaryEvidence = isCoherentTextMatch(summaryMatch)
      const tagEvidence = tagMatches.some(isCoherentTextMatch)
      const hasFieldEvidence = transcriptEvidence || summaryEvidence || tagEvidence
      const lexicalRank = hasFieldEvidence ? lexicalRanks.get(row.chunkId) : undefined
      const semanticDistance = semanticDistances.get(row.chunkId)
      if (!hasFieldEvidence && semanticDistance === undefined) return []

      const scored = scoreSearchResult(request.mode, {
        semantic: semanticDistanceQuality(semanticDistance),
        lexical: lexicalRankQuality(lexicalRank),
        transcript: isSaid && !transcriptMatch.said ? 0 : textMatchQuality(transcriptMatch),
        summary: textMatchQuality(summaryMatch),
        metadata: Math.max(0, ...tagMatches.map(textMatchQuality))
      })
      const matchReasons: SearchHit["matchReasons"] = []
      if (transcriptMatch.exactPhrase || summaryMatch.exactPhrase || tagMatches.some((match) => match.exactPhrase)) matchReasons.push("exact")
      if (transcriptEvidence) matchReasons.push(transcriptMatch.said ? "transcript" : "similar")
      if (!transcriptMatch.said && (summaryEvidence || tagEvidence)) matchReasons.push("tag")
      if (semanticDistance !== undefined) matchReasons.push("semantic")
      return [{
        row,
        mentioned: transcriptMatch.matchedTermCount > 0,
        entities,
        events,
        matchReasons,
        score: scored.score,
        scoreBreakdown: scored.breakdown
      }]
    }).sort((a, b) => b.score - a.score)

    const indexedChunkCount = semanticEmbedding && request.mode !== "keyword" && this.repository.countSemanticChunks
      ? this.repository.countSemanticChunks(request.includeMissing, request.createdAfterMs, request.createdBeforeMs, request.mediaIds)
      : this.repository.countSearchChunks()
    const finish = (): SearchResponse => ({
      hits: this.pickMoments(hits, request, isSaid),
      elapsedMs: performance.now() - startedAt,
      indexedChunkCount
    })
    return { hits, finish }
  }

  /**
   * Gives the best hits their exact time. Neighbouring chunks overlap, so only
   * then does it show that two of them are the same moment.
   */
  private pickMoments(scored: ScoredHit[], request: SearchRequest, isSaid: boolean): SearchHit[] {
    const hits: SearchHit[] = []
    const add = ({ row, entities, events, matchReasons, score, scoreBreakdown }: ScoredHit, moment: MatchedMoment | null): void => {
      if (hits.length === request.limit) return
      const startMs = moment?.startMs ?? row.startMs
      if (hits.some((hit) => hit.mediaId === row.mediaId && Math.abs(hit.startMs - startMs) <= sameMomentMs)) return
      hits.push({
        entities,
        events,
        matchReasons,
        score,
        scoreBreakdown,
        mediaId: row.mediaId,
        title: row.title,
        relativePath: row.relativePath,
        createdAtMs: row.createdAtMs,
        startMs,
        endMs: moment?.endMs ?? row.endMs,
        transcriptExcerpt: moment?.complete ? moment.text : excerpt(row.transcript, moment?.text ?? request.query),
        summary: row.summary,
        availability: row.availability
      })
    }

    // An AI topic can last an hour and say the words many times. The best moment
    // of every chunk goes first, so that one long video cannot use up the limit.
    const addAll = (group: ScoredHit[]): void => {
      const further: Array<{ hit: ScoredHit; moment: MatchedMoment }> = []
      const similar: typeof further = []
      for (const hit of group) {
        if (hits.length === request.limit) return
        if (hit.focused) {
          add(hit, { ...hit.focused, complete: true, said: false })
          continue
        }
        const [best, ...others] = hit.mentioned ? this.findMoments(hit.row, request) : []
        add(hit, best ?? null)
        for (const moment of others) {
          const score = hit.score - lostScore(best!, moment, request, isSaid)
          if (moment.said || !isSaid) further.push({ hit: { ...hit, score }, moment })
          else similar.push({ hit: { ...hit, score, matchReasons: ["similar"] }, moment })
        }
      }
      for (const { hit, moment } of [...further, ...similar]) add(hit, moment)
    }
    // Some chunks are always the nearest in meaning, however far away. In a best
    // match they wait until every place that says the words is listed.
    const waits = (hit: ScoredHit): boolean => request.mode === "hybrid"
      && hit.matchReasons.every((reason) => reason === "semantic" || (reason === "similar" && isSaid))
    addAll(scored.filter((hit) => !waits(hit)))
    addAll(scored.filter(waits))
    return hits
  }

  private findMoments(row: LexicalSearchRecord, { mode, query }: SearchRequest): MatchedMoment[] {
    const lines = this.repository.getTranscriptSegmentsInRange?.(row.mediaId, row.startMs, row.endMs)
    return lines ? findTimedTexts(lines, query, sameMomentMs, mode === "keyword") : []
  }
}

/** A chunk's score belongs to its best line. The others say the query less well, and results are sorted by score. */
function lostScore(best: MatchedMoment, moment: MatchedMoment, { mode, query }: SearchRequest, isSaid: boolean): number {
  const quality = ({ text, said }: MatchedMoment): number => said || !isSaid ? textMatchQuality(analyzeTextMatch(text, query, mode === "keyword")) : 0
  return Math.max(0, quality(best) - quality(moment)) * SEARCH_MODE_WEIGHTS[mode].transcript * 100
}

function parseStringValues(json: string, objectKey?: string): string[] {
  try {
    const value: unknown = JSON.parse(json)
    if (!Array.isArray(value)) return []
    return value.flatMap((item): string[] => {
      if (typeof item === "string") return [item]
      if (objectKey && item && typeof item === "object" && objectKey in item) {
        const candidate = (item as Record<string, unknown>)[objectKey]
        return typeof candidate === "string" ? [candidate] : []
      }
      return []
    })
  } catch {
    return []
  }
}

function excerpt(transcript: string, query: string): string {
  if (transcript.length <= 280) return transcript
  const matchAt = transcript.toLocaleLowerCase("en-US").indexOf(query.toLocaleLowerCase("en-US"))
  const start = Math.max(0, (matchAt >= 0 ? matchAt : 0) - 100)
  const end = Math.min(transcript.length, start + 280)
  return `${start > 0 ? "…" : ""}${transcript.slice(start, end).trim()}${end < transcript.length ? "…" : ""}`
}
