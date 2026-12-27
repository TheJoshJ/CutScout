import { memo, useState } from "react"
import type { MediaAsset } from "@vod-search/contracts"
import { ChevronDown, Copy, Film, RotateCw } from "lucide-react"
import { coverMs, VideoFrame } from "@/components/video-frame"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import type { MediaPipeline } from "@/lib/pipeline"
import { explainFailure } from "@/lib/processing"
import { cleanMediaTitle } from "@/lib/search-workflow"
import { cn } from "@/lib/utils"
import { useApp } from "@/state/app-store"
import { StepTrack } from "./step-track"

interface RowProps {
  pipeline: MediaPipeline
  /** Undefined when the video has left the library but its history has not. */
  media: MediaAsset | undefined
  sentence: string
}

export const PipelineRow = memo(function PipelineRow({ pipeline, media, sentence }: RowProps): React.JSX.Element {
  const waiting = pipeline.state === "waiting" || pipeline.state === "stranded"
  const failures = pipeline.state === "failed" ? pipeline.steps.filter((step) => step.state === "failed") : []
  const [detailed, setDetailed] = useState(false)
  return (
    <li className="group relative -mx-2 rounded-lg px-2 py-2 hover:bg-hover">
      <div className={cn("flex gap-4", waiting && "items-center")}>
        <Still media={media} className={cn("aspect-video rounded-md", waiting ? "w-20" : "w-32")} />
        <div className="min-w-0 flex-1">
          <Title media={media} />
          <p className={cn("text-muted-foreground", failures.length > 0 ? "text-pretty" : "truncate")}>
            {sentence}{failures[0] && <>. {explainFailure(failures[0].job.error)}</>}
          </p>
          {!waiting && <StepTrack steps={pipeline.steps} className="mt-2" />}
        </div>
        {waiting && <StepTrack steps={pipeline.steps} className="w-[32rem] max-[1100px]:w-[26rem]" />}
        {failures.length > 0 && (
          <div className="relative z-10 flex shrink-0 items-start gap-1">
            <Button variant="ghost" aria-expanded={detailed} onClick={() => setDetailed(!detailed)}>Details<ChevronDown className={cn("transition-transform", detailed && "rotate-180")} /></Button>
            <RetryButton jobIds={failures.map((step) => step.job.id)} label="Try again" />
          </div>
        )}
      </div>
      {detailed && failures.map((step) => <TechnicalDetail key={step.job.id} error={step.job.error} />)}
    </li>
  )
})

/** One quiet line for a video that is finished. */
export const FinishedRow = memo(function FinishedRow({ pipeline, media, sentence }: RowProps): React.JSX.Element {
  // Subtitles replace transcription, and summaries are off by choice. Neither is worth a remark on every row.
  const skipped = pipeline.steps.filter((step) => step.state === "skipped" && step.stage !== "transcribe" && step.stage !== "enrich").map((step) => step.label)
  return (
    <li className="group relative -mx-2 flex min-h-11 items-center gap-3 rounded-lg px-2 py-1 hover:bg-hover">
      <Still media={media} className="aspect-video w-16 rounded-sm" />
      <div className="min-w-0 flex-1"><Title media={media} quiet /></div>
      {skipped.length > 0 && <span className="shrink-0 text-xs text-muted-foreground max-[1000px]:hidden">Without {skipped.join(", ").toLocaleLowerCase()}</span>}
      <span className="timecode w-20 shrink-0 text-right text-xs text-muted-foreground">{sentence}</span>
    </li>
  )
})

export function RetryButton({ jobIds, label }: { jobIds: string[]; label: string }): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  const refreshJobs = useApp((state) => state.refreshJobs)
  const [busy, setBusy] = useState(false)
  const retry = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    await attempt("That couldn’t be tried again", async () => {
      await Promise.all(jobIds.map((id) => window.vodSearch.jobs.retry(id)))
      await refreshJobs()
    })
    setBusy(false)
  }
  return <Button variant="outline" onClick={() => void retry()}>{busy ? <Spinner /> : <RotateCw />}{label}</Button>
}

function TechnicalDetail({ error }: { error: string | null }): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  const notify = useApp((state) => state.notify)
  const text = error?.trim() || "No technical detail was recorded."
  const copy = (): Promise<unknown> => attempt("The detail wasn’t copied", async () => {
    await navigator.clipboard.writeText(text)
    notify({ tone: "success", title: "Copied" })
  })
  return (
    <div className="relative z-10 mt-3 ml-36 flex items-start gap-2 rounded-lg bg-well p-3">
      <p className="max-h-40 min-w-0 flex-1 overflow-y-auto text-xs whitespace-pre-wrap text-muted-foreground select-text [overflow-wrap:anywhere]">{text}</p>
      <Button variant="ghost" size="sm" onClick={() => void copy()}><Copy />Copy</Button>
    </div>
  )
}

function Still({ media, className }: { media: MediaAsset | undefined; className: string }): React.JSX.Element {
  if (!media) return <div className={cn("grid shrink-0 place-items-center self-start bg-well text-muted-foreground/60", className)}><Film aria-hidden="true" className="size-5" /></div>
  return <VideoFrame mediaId={media.id} atMs={coverMs(media.durationMs)} className={cn("shrink-0 self-start", media.availability === "missing" && "opacity-50 grayscale", className)} />
}

function Title({ media, quiet = false }: { media: MediaAsset | undefined; quiet?: boolean }): React.JSX.Element {
  const openVideo = useApp((state) => state.openVideo)
  if (!media) return <h3 className="truncate font-[430] text-muted-foreground">Video no longer in the library</h3>
  const title = cleanMediaTitle(media.displayName)
  return (
    <h3 className={cn("truncate", quiet ? "text-sm font-[430]" : "text-base font-[600]")} title={media.relativePath}>
      {/* The link covers the whole row; the buttons sit above it. */}
      <button type="button" className="max-w-full truncate text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-info" onClick={() => openVideo({ mediaId: media.id, title })}>{title}</button>
    </h3>
  )
}
