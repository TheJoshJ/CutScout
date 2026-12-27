import { useState } from "react"
import { ChevronDown, Download, RotateCw } from "lucide-react"
import { ModelDownload } from "@/components/model-download"
import { Button } from "@/components/ui/button"
import { formatBytes } from "@/lib/format"
import { countVideos } from "@/lib/processing"
import { searchDownloads, selectedDownloads, type SetupContext } from "@/lib/search-setup"
import { useApp } from "@/state/app-store"

const collapsedKey = "cutscout-search-setup-collapsed"

export function SearchSetup({ context }: { context: SetupContext }): React.JSX.Element | null {
  const models = useApp((state) => state.models)
  const hasText = useApp((state) => state.stats.searchableChunks > 0)
  const blocked = useApp((state) => state.pipelines.filter((pipeline) => pipeline.steps.some((step) => step.stage === "transcribe" && step.state === "blocked")).length)
  const download = useApp((state) => state.downloadModel)
  const notify = useApp((state) => state.notify)
  const skipped = useApp((state) => state.skippedDownloads)
  const select = useApp((state) => state.selectDownload)
  const [collapsed, setCollapsed] = useState(() => context === "library" && (localStorage.getItem(collapsedKey) ?? localStorage.getItem("cutscout-dismissed:speech")) === "1")
  const choices = searchDownloads(models, blocked, hasText, context)
  if (!choices.length) return null

  const { selected, bytes } = selectedDownloads(choices, skipped)
  const downloading = choices.some((option) => option.status === "downloading")
  const retry = selected.some((option) => option.error)
  const speech = choices.some((option) => option.role === "transcription")
  const title = downloading ? "Downloading search tools" : "Set up search"
  function collapse(value: boolean): void {
    if (context === "library") localStorage.setItem(collapsedKey, value ? "1" : "0")
    setCollapsed(value)
  }

  async function start(): Promise<void> {
    await Promise.all(selected.map((option) => download(option.modelId)))
    const installed = useApp.getState().models
    if (selected.every((option) => installed.some((item) => item.modelId === option.modelId && item.status === "installed"))) {
      notify({ tone: "success", title: "Download complete", detail: "Follow your videos in Activity.", action: { label: "Activity", run: () => useApp.getState().setView("activity") } })
    }
  }

  if (collapsed) return (
    <div className="flex items-center justify-between gap-4 border-b pb-3">
      <p className="text-muted-foreground">{downloading ? title : speech && blocked ? `${countVideos(blocked)} waiting for speech recognition` : "Search by meaning is available as a one-time download."}</p>
      <Button variant="link" onClick={() => collapse(false)}>{downloading ? "Show progress" : "Set up search"}<ChevronDown /></Button>
    </div>
  )

  return (
    <section aria-label="Search setup" className="rounded-lg border bg-card px-4 py-3">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-base">{title}</h2>
        <p className="text-xs text-muted-foreground">One-time downloads. Your recordings stay on this computer.</p>
        {context === "library" && <Button variant="link" className="ml-auto" onClick={() => collapse(true)}>{downloading ? "Hide progress" : "Later"}</Button>}
      </div>
      <div className="divide-y border-y">
        {choices.map((option) => {
          const isSpeech = option.role === "transcription"
          const busy = option.status === "downloading"
          const label = isSpeech ? "Speech recognition" : "Search by meaning"
          return (
            <div className="flex items-center gap-4 py-2.5" key={option.modelId}>
              <label className="flex min-w-0 flex-1 items-center gap-3">
                {!busy && (
                  <input
                    type="checkbox" className="size-4 shrink-0 accent-primary" aria-label={label}
                    checked={!skipped.includes(option.modelId)} onChange={(event) => select(option.modelId, event.target.checked)}
                  />
                )}
                <span className="min-w-0">
                  <span className="font-[560]">{label}</span>
                  <span className="block text-muted-foreground">{isSpeech
                    ? blocked ? `Transcribe English speech in ${countVideos(blocked)} without subtitles.` : "Transcribe English speech in recordings without subtitles."
                    : "Find related lines even when the words differ. Exact word search works without this."}</span>
                  {option.error && <span role="alert" className="block text-destructive [overflow-wrap:anywhere]">{option.error.split("\n")[0]}</span>}
                </span>
              </label>
              {busy ? <ModelDownload model={option} label="Download" /> : <span className="timecode text-muted-foreground">{formatBytes(option.sizeBytes)}</span>}
            </div>
          )
        })}
      </div>
      <div className="mt-3 flex items-center justify-between gap-4">
        <p className="text-xs text-muted-foreground">{downloading ? "Keep using CutScout while the downloads finish."
          : !selected.length ? "Choose a download to continue."
          : hasText ? "You can already search videos with transcripts."
          : speech && !selected.some((option) => option.role === "transcription") ? "You’ll need subtitles or speech recognition to search these recordings."
          : "CutScout processes your videos automatically after setup."}</p>
        {selected.length > 0 && <Button onClick={() => void start()}>
          {retry ? <RotateCw /> : <Download />}{retry ? "Try again" : selected.length > 1 ? "Download both" : "Download"}<span className="timecode opacity-80">{formatBytes(bytes)}</span>
        </Button>}
      </div>
    </section>
  )
}
