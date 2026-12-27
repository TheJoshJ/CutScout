import { extractSearchTerms, type TimedText } from "./relevance.js"
import { semanticDistanceQuality } from "./scoring.js"
import type { LexicalSearchRecord } from "./service.js"

export interface PassageEncoder {
  embedPassages(texts: string[]): Promise<Float32Array[]>
}

/** Keep the cue's real start time. Short cues often split a single thought. */
export function spokenMoments(lines: TimedText[]): TimedText[] {
  const windows: TimedText[] = []
  for (const line of lines) {
    const last = windows.at(-1)
    if (last && line.startMs - last.endMs < 1_500 && line.endMs - last.startMs <= 12_000
      && last.text.length < 155 && !/[.!?]["'”)]?$/.test(last.text)) {
      last.text += " " + line.text
      last.endMs = line.endMs
    } else windows.push({ ...line })
  }
  return windows
}

const common = new Set("this that with from they theirs have what where when into still would which much make more some about should there these those could really were your will just like longer".split(" "))

/** A matching noun can distinguish two otherwise similar topics. Common words
 * in the shortlist should have very little influence on their order. */
function anchorScore(query: string, rows: LexicalSearchRecord[]): (text: string) => number {
  const words = (value: string): Set<string> => new Set(extractSearchTerms(value)
    .filter((term) => term.length >= 4 && !common.has(term))
    .map((word) => word.replace(/([^s])s$/, "$1").replace(/(.{4,})(?:ed|ing)$/, "$1").replace(/(.{4,})e$/, "$1")))
  const terms = [...words(query)]
  if (!terms.length) return () => 0
  const passages = rows.map((row) => words(row.transcript))
  const weights = terms.map((term) => Math.log((1 + rows.length) / (1 + passages.filter((set) => set.has(term)).length)))
  return (text) => {
    const found = words(text)
    const evidence = terms.reduce((total, term, i) => total + (found.has(term) ? weights[i]! : 0), 0)
    return Math.min(1, evidence / (2 * Math.log(1 + rows.length)))
  }
}

/** The same L2 distance used in the SQLite index, on normalized vectors. */
function quality(query: Float32Array, candidate: Float32Array): number {
  let squared = 0
  for (let i = 0; i < query.length; i++) squared += (query[i]! - candidate[i]!) ** 2
  return semanticDistanceQuality(Math.sqrt(squared))
}

export interface LocatedPassage {
  moment: TimedText
  quality: number
}

/** Zoom in only on the best candidates. The model and the saved passage
 * vectors stay the same, even for a library indexed by an older release. */
export class SemanticLocator {
  private readonly cache = new Map<string, Float32Array>()

  async locate(
    query: string, embedding: Float32Array, candidates: LexicalSearchRecord[],
    read: (row: LexicalSearchRecord) => TimedText[], encoder: PassageEncoder
  ): Promise<Map<number, LocatedPassage>> {
    const matches = new Map<number, LocatedPassage>()
    if (!candidates.length || semanticDistanceQuality(candidates[0]!.rank) < 0.43) return matches
    const anchor = anchorScore(query, candidates)
    const shortlist = candidates.map((row) => ({ row, context: semanticDistanceQuality(row.rank), overlap: anchor(row.transcript) }))
      .sort((a, b) => (b.context + b.overlap * 0.1) - (a.context + a.overlap * 0.1)).slice(0, 7)
    const groups = shortlist.map(({ row, context, overlap }) => {
      const windows = spokenMoments(read(row)).map((moment) => ({ moment, weight: anchor(moment.text) }))
      // A summarized topic may last an hour. Bound inference even for those topics.
      if (windows.length > 8) {
        // Sample the whole topic when no distinguishing word occurs.
        const stride = Math.ceil(windows.length / 8)
        const sampled = new Set(windows.filter((_, i) => i % stride === 0))
        windows.sort((a, b) => b.weight - a.weight || Number(sampled.has(b)) - Number(sampled.has(a)))
      }
      return { row, context, overlap, windows: windows.slice(0, 8) }
    })
    const vectors = new Map<string, Float32Array>()
    const texts = new Set(groups.flatMap(({ windows }) => windows.map(({ moment }) => moment.text)))
    const missing: string[] = []
    for (const text of texts) {
      const vector = this.cache.get(text)
      if (vector) vectors.set(text, vector)
      else missing.push(text)
    }
    // Small, similarly sized batches limit padding and let the indexer handle other requests.
    missing.sort((a, b) => a.length - b.length)
    for (let i = 0; i < missing.length; i += 6) {
      const batch = missing.slice(i, i + 6)
      const results = await encoder.embedPassages(batch.map((text) => "Transcript: " + text))
      batch.forEach((text, index) => {
        const vector = results[index]!
        vectors.set(text, vector)
        this.cache.set(text, vector)
        if (this.cache.size > 1024) this.cache.delete(this.cache.keys().next().value!)
      })
    }
    for (const { row, context, overlap, windows } of groups) {
      for (const { moment, weight } of windows) {
        const local = quality(embedding, vectors.get(moment.text)!)
        const score = 0.6 * context + 0.4 * local + 0.12 * overlap + 0.1 * weight
        if (score > (matches.get(row.chunkId)?.quality ?? 0)) matches.set(row.chunkId, { moment, quality: score })
      }
    }
    // Several independent passages about a topic are stronger evidence than
    // one incidental mention. Don't count overlapping copies of the same line.
    const best = Math.max(0, ...Array.from(matches.values(), (hit) => hit.quality))
    const peaks = Array.from(matches, ([id, hit]) => ({
      id, mediaId: candidates.find((row) => row.chunkId === id)!.mediaId,
      start: hit.moment.startMs, strength: Math.max(0, hit.quality - Math.max(0.58, best * 0.8))
    }))
    for (const peak of peaks) {
      const nearby = peaks.filter((other) => {
        const distance = Math.abs(other.start - peak.start)
        return other.mediaId === peak.mediaId && distance > 15_000 && distance <= 90_000
      })
      const support = nearby.reduce((sum, other) => sum + other.strength, 0)
      matches.get(peak.id)!.quality += Math.min(0.07, support * 0.35)
    }
    return matches
  }
}
