import type Database from "better-sqlite3"

export interface LexicalHitRow {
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

const hitColumns = `
  sc.id AS chunkId, sc.media_id AS mediaId, ma.display_name AS title,
  ma.relative_path AS relativePath, ma.created_at_ms AS createdAtMs,
  sc.start_ms AS startMs, sc.end_ms AS endMs, sc.transcript, sc.summary,
  sc.entities_json AS entitiesJson, sc.events_json AS eventsJson,
  sc.aliases_json AS aliasesJson, sc.search_phrases_json AS searchPhrasesJson,
  ma.availability`

export class SearchRepository {
  constructor(private readonly db: Database.Database) {}

  countSemanticChunks(includeMissing: boolean, after?: number, before?: number, ids?: string[]): number {
    const filter = mediaFilter(includeMissing, after, before, ids)
    return this.db.prepare(`SELECT COUNT(*) FROM search_chunks sc
      WHERE sc.embedding_version IS NOT NULL
        AND sc.media_id IN (SELECT ma.id FROM media_assets ma WHERE ${filter.sql})`
    ).pluck().get(...filter.parameters) as number
  }

  semanticSearch(
    embedding: Float32Array,
    includeMissing: boolean,
    limit: number,
    createdAfterMs?: number,
    createdBeforeMs?: number,
    mediaIds?: string[]
  ): LexicalHitRow[] {
    const filter = mediaFilter(includeMissing, createdAfterMs, createdBeforeMs, mediaIds)
    // The filter belongs inside the neighbour search. Applied afterwards, closer
    // chunks from other videos would already have used up the limit.
    return this.db.prepare(
      `SELECT ${hitColumns}, vec.distance AS rank
       FROM search_chunk_vectors vec
       JOIN search_chunks sc ON sc.id = vec.chunk_id
       JOIN media_assets ma ON ma.id = sc.media_id
       WHERE vec.embedding MATCH ? AND k = ?
         AND vec.chunk_id IN (
           SELECT id FROM search_chunks
           WHERE media_id IN (SELECT ma.id FROM media_assets ma WHERE ${filter.sql})
         )
       ORDER BY vec.distance`
    ).all(
      Buffer.from(embedding.buffer, embedding.byteOffset, embedding.byteLength),
      limit,
      ...filter.parameters
    ) as LexicalHitRow[]
  }

  /** Titles are left out: every chunk of a video shares its title, so one long video could fill the results. */
  lexicalSearch(
    ftsQuery: string,
    includeMissing: boolean,
    limit: number,
    createdAfterMs?: number,
    createdBeforeMs?: number,
    mediaIds?: string[]
  ): LexicalHitRow[] {
    const filter = mediaFilter(includeMissing, createdAfterMs, createdBeforeMs, mediaIds)
    return this.db.prepare(
      `SELECT ${hitColumns}, bm25(search_chunks_fts, 0.0, 0.0, 2.0, 1.5, 2.0) AS rank
       FROM search_chunks_fts
       JOIN search_chunks sc ON sc.id = search_chunks_fts.chunk_id
       JOIN media_assets ma ON ma.id = sc.media_id
       WHERE search_chunks_fts MATCH ? AND ${filter.sql}
       ORDER BY rank
       LIMIT ?`
    ).all(`{transcript summary tags} : (${ftsQuery})`, ...filter.parameters, limit) as LexicalHitRow[]
  }
}

function mediaFilter(
  includeMissing: boolean,
  createdAfterMs?: number,
  createdBeforeMs?: number,
  mediaIds: string[] = []
): { sql: string; parameters: Array<string | number> } {
  const conditions = ["TRUE"]
  const parameters: Array<string | number> = []
  if (!includeMissing) conditions.push("ma.availability = 'available'")
  if (createdAfterMs !== undefined) {
    conditions.push("ma.created_at_ms >= ?")
    parameters.push(createdAfterMs)
  }
  if (createdBeforeMs !== undefined) {
    conditions.push("ma.created_at_ms < ?")
    parameters.push(createdBeforeMs)
  }
  if (mediaIds.length > 0) {
    conditions.push(`ma.id IN (${mediaIds.map(() => "?").join(", ")})`)
    parameters.push(...mediaIds)
  }
  return { sql: conditions.join(" AND "), parameters }
}
