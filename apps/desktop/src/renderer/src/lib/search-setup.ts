import type { ModelInstallation } from "@vod-search/contracts"

export type SetupContext = "library" | "meaning" | "words"

/** Only offer speech for recordings that actually need it. Subtitles work on their own. */
export function searchDownloads(models: ModelInstallation[], blocked: number, hasText: boolean, context: SetupContext): ModelInstallation[] {
  const speech = models.find((item) => item.role === "transcription")
  const meaning = models.find((item) => item.role === "embedding")
  const downloads: ModelInstallation[] = []
  if (speech && speech.status !== "installed" && (blocked > 0 || speech.status === "downloading")) downloads.push(speech)
  if (meaning && meaning.status !== "installed" && context !== "words" &&
    (hasText || blocked > 0 || context === "meaning" || meaning.status === "downloading")) downloads.push(meaning)
  return downloads
}

export function selectedDownloads(options: ModelInstallation[], skipped: string[]) {
  const selected = options.filter((option) => option.status !== "downloading" && !skipped.includes(option.modelId))
  return { selected, bytes: selected.reduce((total, option) => total + option.sizeBytes, 0) }
}
