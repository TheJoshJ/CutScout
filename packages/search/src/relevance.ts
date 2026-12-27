const stopWords = new Set(["a", "an", "the", "to", "of", "in", "on", "at", "for", "and", "or"])

export interface TextMatch {
  queryTermCount: number
  matchedTermCount: number
  coverage: number
  full: boolean
  /** The words themselves are said together, not just similar ones such as "right" for "light". */
  said: boolean
  exactPhrase: boolean
  minimumWindow: number | null
}

export interface TimedText {
  startMs: number
  endMs: number
  text: string
}

/** Where in a transcript a query was found. */
export interface MatchedMoment extends TimedText {
  /** False when the lines hold only part of the query. */
  complete: boolean
  /** False when some of the words are only similar, and may be misheard. */
  said: boolean
}

export function extractSearchTerms(value: string): string[] {
  const tokens = Array.from(new Set(tokenizeSearchText(value)))
  const terms = tokens.filter((term) => !stopWords.has(term))
  return terms.length > 0 ? terms : tokens
}

/** With `exact`, other forms of a word, such as "dragon" for "dragons", are only similar. */
export function analyzeTextMatch(text: string, query: string, exact = false): TextMatch {
  return matchTokens(tokenizeSearchText(text), query, exact).match
}

/**
 * Finds the lines that results should open at, best first: every run of lines
 * that says the whole query, then those that say something similar, or else the
 * one line that says most of it. Runs that start within gapMs of a better one
 * belong to the same moment.
 */
export function findTimedTexts(lines: TimedText[], query: string, gapMs: number, exact = false): MatchedMoment[] {
  const tokensByLine = normalizeSearchText(lines.map((line) => line.text.replaceAll("\n", " ")).join("\n")).split("\n").map(splitWords)
  const lineOfToken = tokensByLine.flatMap((tokens, index) => tokens.map(() => index))
  const { match, matchesAt, spans, similarSpans } = matchTokens(tokensByLine.flat(), query, exact)
  const moments: MatchedMoment[] = []
  for (const [index, span] of [...spans, ...similarSpans].entries()) {
    const run = lines.slice(lineOfToken[span.first]!, lineOfToken[span.last]! + 1)
    const startMs = run[0]!.startMs
    if (moments.some((moment) => Math.abs(moment.startMs - startMs) <= gapMs)) continue
    moments.push({
      startMs,
      endMs: Math.max(...run.map((line) => line.endMs)),
      text: run.map((line) => line.text.trim()).join(" "),
      complete: true,
      said: index < spans.length
    })
  }
  if (moments.length > 0) return moments

  const termsByLine = lines.map(() => new Set<number>())
  matchesAt.forEach((terms, position) => terms.forEach((term) => termsByLine[lineOfToken[position]!]!.add(term)))
  const mostTerms = Math.max(0, ...termsByLine.map((terms) => terms.size))
  if (mostTerms === 0 || mostTerms < match.queryTermCount / 2) return []
  const best = lines[termsByLine.findIndex((terms) => terms.size === mostTerms)]!
  return [{ startMs: best.startMs, endMs: best.endMs, text: best.text.trim(), complete: false, said: false }]
}

/** Token positions, first and last inclusive. */
interface TokenSpan {
  first: number
  last: number
}

interface TokenMatches {
  match: TextMatch
  /** The query terms that each token matches. */
  matchesAt: number[][]
  /** Every place that says the whole query: the exact phrase first, then the words closest together. */
  spans: TokenSpan[]
  /** Every place where some of the words are only similar. They include those in spans. */
  similarSpans: TokenSpan[]
}

function matchTokens(textTerms: string[], query: string, exact: boolean): TokenMatches {
  const queryTerms = extractSearchTerms(query)
  if (queryTerms.length === 0 || textTerms.length === 0) return { match: emptyMatch(queryTerms.length), matchesAt: [], spans: [], similarSpans: [] }

  const find = (matches: (term: string, candidate: string) => boolean) => {
    const matchesAt = textTerms.map((candidate) => queryTerms.flatMap((term, index) => matches(term, candidate) ? [index] : []))
    const windows = findWindows(matchesAt, queryTerms.length)
    return { matchesAt, windows, together: windows.filter((window) => isCoherentWindow(tokenCount(window), queryTerms.length)) }
  }
  const same = find(exact ? isSameSpelling : isSameWord)
  const similar = find(tokenMatches)
  const said = same.together.length > 0
  const { matchesAt, windows } = said ? same : similar
  const phrases = findPhrases(textTerms, tokenizeSearchText(query))
  const matched = new Set(matchesAt.flat())

  return {
    match: {
      queryTermCount: queryTerms.length,
      matchedTermCount: matched.size,
      coverage: matched.size / queryTerms.length,
      full: matched.size === queryTerms.length,
      said,
      exactPhrase: phrases.length > 0,
      minimumWindow: windows[0] ? tokenCount(windows[0]) : null
    },
    matchesAt,
    spans: [...phrases, ...same.together],
    similarSpans: similar.together
  }
}

function tokenCount(span: TokenSpan): number {
  return span.last - span.first + 1
}

function findPhrases(textTerms: string[], phrase: string[]): TokenSpan[] {
  return textTerms.flatMap((_term, first) =>
    phrase.every((term, offset) => textTerms[first + offset] === term) ? [{ first, last: first + phrase.length - 1 }] : [])
}

/** The stretches of tokens in which every query term occurs, shortest first. */
function findWindows(matchesAt: number[][], termCount: number): TokenSpan[] {
  const counts = Array.from({ length: termCount }, () => 0)
  let covered = 0
  let first = 0
  const windows: TokenSpan[] = []
  for (let last = 0; last < matchesAt.length; last += 1) {
    for (const index of matchesAt[last]!) {
      if (counts[index] === 0) covered += 1
      counts[index]! += 1
    }
    const previousFirst = first
    while (covered === termCount) {
      for (const index of matchesAt[first]!) {
        counts[index]! -= 1
        if (counts[index] === 0) covered -= 1
      }
      first += 1
    }
    if (first > previousFirst) windows.push({ first: first - 1, last })
  }
  return windows.sort((left, right) => tokenCount(left) - tokenCount(right))
}

export function fieldMatchBoost(match: TextMatch, base: number): number {
  if (!isCoherentTextMatch(match)) return 0
  const extraTerms = Math.max(0, (match.minimumWindow ?? match.queryTermCount) - match.queryTermCount)
  const proximity = 0.012 / (1 + extraTerms)
  return base + proximity + (match.exactPhrase ? 0.01 : 0)
}

export function isCoherentTextMatch(match: TextMatch): boolean {
  return match.full && match.minimumWindow !== null && isCoherentWindow(match.minimumWindow, match.queryTermCount)
}

function isCoherentWindow(length: number, termCount: number): boolean {
  return length <= Math.max(termCount * 3, termCount + 8)
}

function tokenizeSearchText(value: string): string[] {
  return splitWords(normalizeSearchText(value))
}

function normalizeSearchText(value: string): string {
  return value
    .normalize("NFKD")
    // Accents go because the full-text index ignores them, apostrophes so that "Bando's" is one word.
    .replace(/[\u0300-\u036f'’]/g, "")
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
}

function splitWords(normalized: string): string[] {
  return normalized.match(/[\p{L}\p{N}]+/gu) ?? []
}

/** Words of their own, and not "hi", "she", "new" or "even" with an ending. */
const otherWords = new Set(["his", "has", "was", "news", "shed", "seed", "feed", "weed", "evening"])

/** "Mike" is said in "Mike's house", which has lost its apostrophe here. */
function isSameSpelling(query: string, candidate: string): boolean {
  return query === candidate || (query.length >= 2 && candidate === `${query}s` && !otherWords.has(candidate))
}

/** "drop" is said in "dropped", and "dragons" in "a dragon". "Tim" is not said in "times". */
function isSameWord(query: string, candidate: string): boolean {
  if (isSameSpelling(query, candidate)) return true
  if (candidate.length < query.length) return isPlural(query, candidate)
  if (query.length < 3 || !candidate.startsWith(query) || otherWords.has(candidate)) return false
  if (isPlural(candidate, query)) return true
  const ending = candidate.slice(query.length)
  // "used", and "broken" or German "Drachen". Any other single letter makes another word: "officer", "planet".
  if (query.endsWith("e") && (ending === "d" || (ending === "n" && query.length >= 5))) return true
  if (!/[aeiouy]/.test(query)) return false
  // "hop" becomes "hopping", because "hoping" is another word. Long words do either: "beginning", "visiting".
  const last = query.at(-1)!
  const letters = query.replaceAll("qu", "q")
  const canDouble = /(?:^|[^aeiou])[aeiou][^aeiouwxy]$/.test(letters)
  const mustDouble = /^[^aeiou]*[aeiou][^aeiouwxy]$/.test(letters)
  return ["ed", "ing"].some((form) => (!mustDouble && ending === form) || (canDouble && ending === last + form))
}

function isPlural(plural: string, word: string): boolean {
  if (word.length < 3 || otherWords.has(plural)) return false
  return plural === `${word}s` || (plural === `${word}es` && /(?:[sxzo]|[cs]h)$/.test(word))
}

function tokenMatches(query: string, candidate: string): boolean {
  if (isSameWord(query, candidate)) return true
  if (query.length < 4) return false
  if (query.length >= 5 && withinOneEdit(query, candidate)) return true

  if (candidate.length > query.length + 2) {
    for (const length of [query.length - 1, query.length, query.length + 1]) {
      if (length < 3 || length > candidate.length) continue
      if (withinOneEdit(query, candidate.slice(0, length))) return true
      if (withinOneEdit(query, candidate.slice(-length))) return true
    }
  }
  return false
}

function withinOneEdit(left: string, right: string): boolean {
  if (Math.abs(left.length - right.length) > 1) return false
  if (left === right) return true
  if (left.length === right.length) {
    let differences = 0
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index] && ++differences > 1) return false
    }
    return true
  }

  const shorter = left.length < right.length ? left : right
  const longer = left.length < right.length ? right : left
  let shortIndex = 0
  let longIndex = 0
  let skipped = false
  while (shortIndex < shorter.length && longIndex < longer.length) {
    if (shorter[shortIndex] === longer[longIndex]) {
      shortIndex += 1
      longIndex += 1
    } else if (skipped) {
      return false
    } else {
      skipped = true
      longIndex += 1
    }
  }
  return true
}

function emptyMatch(queryTermCount: number): TextMatch {
  return {
    queryTermCount,
    matchedTermCount: 0,
    coverage: 0,
    full: false,
    said: false,
    exactPhrase: false,
    minimumWindow: null
  }
}
