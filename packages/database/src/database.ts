import Database from "better-sqlite3"
import * as sqliteVec from "sqlite-vec"
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { findUnknownMigrations, migrate } from "./migrations.js"

export interface VodDatabase {
  db: Database.Database
  vectorSearchAvailable: boolean
  close(): void
}

export interface LibraryDatabase extends VodDatabase {
  path: string
  /** Set when the requested index belongs to a different build and was left alone. */
  skippedPath: string | null
}

const separateIndexName = "cutscout.db"

/**
 * Opens the library index without ever writing to one that another build
 * migrated. In that case the original file stays exactly as it was and this
 * build keeps its own index beside it.
 */
export function openLibraryDatabase(path: string): LibraryDatabase {
  if (isReadableByThisBuild(path)) return { ...openDatabase(path), path, skippedPath: null }
  const separatePath = join(dirname(path), separateIndexName)
  if (!isReadableByThisBuild(separatePath)) {
    throw new Error(`The library index at ${path} was created by a different version of CutScout. Install the latest version to open it.`)
  }
  return { ...openDatabase(separatePath), path: separatePath, skippedPath: path }
}

function isReadableByThisBuild(path: string): boolean {
  if (!existsSync(path)) return true
  const db = new Database(path, { readonly: true, fileMustExist: true })
  try {
    return findUnknownMigrations(db).length === 0
  } finally {
    db.close()
  }
}

export function openDatabase(path: string): VodDatabase {
  const db = new Database(path)
  db.pragma("foreign_keys = ON")
  db.pragma("journal_mode = WAL")
  db.pragma("synchronous = NORMAL")
  db.pragma("busy_timeout = 5000")
  migrate(db)

  let vectorSearchAvailable = false
  try {
    db.loadExtension(resolveSqliteVecExtensionPath(sqliteVec.getLoadablePath()))
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS search_chunk_vectors USING vec0(
        chunk_id INTEGER PRIMARY KEY,
        embedding FLOAT[384]
      );
    `)
    vectorSearchAvailable = true
  } catch {
    // Raw full-text search remains functional if a platform-specific vector
    // extension cannot be loaded. The UI surfaces this degraded state.
  }

  return {
    db,
    vectorSearchAvailable,
    close: () => db.close()
  }
}

export function resolveSqliteVecExtensionPath(
  loadablePath: string,
  pathExists: (path: string) => boolean = existsSync
): string {
  const unpackedPath = loadablePath.replace(/\.asar([\\/])/, ".asar.unpacked$1")
  return unpackedPath !== loadablePath && pathExists(unpackedPath) ? unpackedPath : loadablePath
}

