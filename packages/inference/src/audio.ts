import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { explainError, runProcess } from "./process.js"

/** Extracts 16 kHz mono audio to a temporary file that exists only while `use` runs. */
export async function withSpeechAudio<T>(
  source: { ffmpegPath: string; mediaPath: string; signal?: AbortSignal | undefined },
  use: (wavPath: string) => Promise<T>
): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), "vod-search-audio-"))
  const wavPath = join(directory, "audio.wav")
  try {
    await runProcess(source.ffmpegPath, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-i", source.mediaPath,
      "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le",
      wavPath
    ], { signal: source.signal }).catch((error: unknown) => {
      throw explainError("The sound in this video could not be read. The file may be damaged, or the drive may be full.", error)
    })
    return await use(wavPath)
  } finally {
    // The result matters more than the cleanup; the next start removes whatever stays behind.
    await rm(directory, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined)
  }
}
