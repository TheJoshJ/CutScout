import { availableParallelism } from "node:os"
import type { ResourceMode } from "@vod-search/contracts"

export interface ThreadCounts {
  transcribe: number
  /** More than four threads do not make speaker detection faster. */
  diarize: number
  /** More than eight threads do little for the search model. Zero lets it use every processor core. */
  embed: number
}

/** How much of the processor each kind of work may use, at the speed chosen in Settings. */
export function threadCounts(mode: ResourceMode, cores = availableParallelism()): ThreadCounts {
  const half = Math.ceil(cores / 2)
  if (mode === "low") return { transcribe: Math.min(2, cores), diarize: 1, embed: Math.min(2, cores) }
  // On a 32-thread Ryzen, Whisper decoded more slowly at 31 threads than at 16.
  if (mode === "high") return { transcribe: Math.min(16, Math.max(1, cores - 1)), diarize: Math.min(4, cores), embed: 0 }
  return { transcribe: Math.min(16, half), diarize: Math.min(2, cores), embed: Math.min(8, half) }
}
