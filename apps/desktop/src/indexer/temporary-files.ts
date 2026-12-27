import { mkdir, readdir, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const dayMs = 24 * 60 * 60_000

/**
 * Extracted audio takes about 115 MB per hour of video. Keeping it in a folder
 * of our own means that whatever a crash leaves behind is gone at the next start.
 */
export async function useTemporaryFolder(path: string): Promise<void> {
  await removeEarlierLeftovers()
  await rm(path, { recursive: true, force: true }).catch((error: unknown) => console.warn("Old temporary files could not be removed:", error))
  await mkdir(path, { recursive: true })
  // Node and the programs started from here both look these up.
  process.env.TEMP = path
  process.env.TMP = path
}

/** Up to version 0.2.0 the audio went to the system folder and stayed there after a quit. */
async function removeEarlierLeftovers(): Promise<void> {
  const names = await readdir(tmpdir()).catch(() => [])
  await Promise.all(names.filter((name) => /^vod-search-(whisper|sherpa|subtitles)-/.test(name)).map(async (name) => {
    const path = join(tmpdir(), name)
    try {
      if (Date.now() - (await stat(path)).mtimeMs > dayMs) await rm(path, { recursive: true, force: true })
    } catch { /* Still in use, or already gone. */ }
  }))
}
