import { useMemo, useState } from "react"
import { Pause, Play } from "lucide-react"
import { ModelDownload } from "@/components/model-download"
import { EmptyState, Page } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useIncremental } from "@/hooks/use-incremental"
import { formatRelative } from "@/lib/format"
import type { MediaPipeline } from "@/lib/pipeline"
import { countVideos, describeStep, findSetupNeeds, isHeldBySchedule, missingFiles, sortWaiting, summarizeProcessing, type ProcessingSummary, type SetupNeed } from "@/lib/processing"
import { useApp } from "@/state/app-store"
import { useAppUnlessCovered } from "@/state/use-app-unless-covered"
import { FinishedRow, PipelineRow, RetryButton } from "./pipeline-rows"
import { describeTimeLeft } from "./time-left"

export function ActivityScreen(): React.JSX.Element | null {
  const loaded = useAppUnlessCovered((state) => state.loaded)
  const pipelines = useAppUnlessCovered((state) => state.pipelines)
  const mediaById = useAppUnlessCovered((state) => state.mediaById)
  const processing = useAppUnlessCovered((state) => state.processing)
  const schedule = useAppUnlessCovered((state) => state.schedule)
  const models = useAppUnlessCovered((state) => state.models)
  const openSettings = useApp((state) => state.openSettings)
  const scanning = useAppUnlessCovered((state) => state.folders.some((folder) => folder.scanState === "scanning"))

  const summary = useMemo(() => summarizeProcessing({ pipelines, mediaById, processing, schedule }), [pipelines, mediaById, processing, schedule])
  const needs = useMemo(() => findSetupNeeds(pipelines, models), [pipelines, models])
  const sections = useMemo(() => ({
    running: pipelines.filter((pipeline) => pipeline.state === "running"),
    failed: pipelines.filter((pipeline) => pipeline.state === "failed"),
    waiting: sortWaiting(pipelines.filter((pipeline) => pipeline.state === "waiting"), schedule),
    stranded: pipelines.filter((pipeline) => pipeline.state === "stranded"),
    finished: pipelines.filter((pipeline) => pipeline.state === "done")
  }), [pipelines, schedule])

  if (!loaded) return null
  if (pipelines.length === 0) return <Page title="Activity"><NoActivity scanning={scanning} /></Page>

  const failedJobs = pipelines.flatMap((pipeline) => pipeline.steps.filter((step) => step.state === "failed").map((step) => step.job.id))
  const held = !processing.paused && sections.waiting.some(({ current }) => current !== null && isHeldBySchedule(current, schedule))
  const row = (pipeline: MediaPipeline): React.JSX.Element => {
    const step = describeStep(pipeline.current, { processing, schedule }) ?? ""
    const timeLeft = pipeline.state === "running" && pipeline.current ? describeTimeLeft(pipeline.current.job) : null
    return <PipelineRow key={pipeline.mediaId} pipeline={pipeline} media={pipeline.mediaId ? mediaById.get(pipeline.mediaId) : undefined} sentence={timeLeft ? `${step}. ${timeLeft}` : step} />
  }

  return (
    <Page title="Activity" description={<span aria-live="polite">{headline(summary, scanning, processing.paused && processing.reason === "battery")}</span>} aside={<PauseButton summary={summary} />}>
      <div className="flex flex-col gap-8">
        {sections.running.length > 0 && <Section title="In progress"><ol>{sections.running.map(row)}</ol></Section>}

        {(sections.failed.length > 0 || needs.length > 0) && (
          <Section title="Needs attention" count={sections.failed.length} aside={failedJobs.length > 1 && <RetryButton jobIds={failedJobs} label="Try all again" />}>
            {needs.map((need) => <SetupRow key={need.stage} need={need} />)}
            <CappedList items={sections.failed} limit={3} render={row} />
          </Section>
        )}

        {sections.waiting.length > 0 && (
          <Section title="Waiting" count={sections.waiting.length} aside={held && <Button variant="link" onClick={() => openSettings("processing")}>Change schedule</Button>}>
            <CappedList items={sections.waiting} limit={5} render={row} />
          </Section>
        )}

        {sections.stranded.length > 0 && (
          <Section title="File missing" count={sections.stranded.length}>
            <CappedList items={sections.stranded} limit={5} render={row} />
          </Section>
        )}

        {sections.finished.length > 0 && (
          <Section title="Finished" count={sections.finished.length}>
            <EndlessList items={sections.finished} render={(pipeline) => (
              <FinishedRow key={pipeline.mediaId} pipeline={pipeline} media={pipeline.mediaId ? mediaById.get(pipeline.mediaId) : undefined} sentence={formatRelative(pipeline.updatedAtMs)} />
            )} />
          </Section>
        )}
      </div>
    </Page>
  )
}

function headline({ state, title, detail, failed, stranded }: ProcessingSummary, scanning: boolean, onBattery: boolean): string {
  if (state === "idle" && scanning) return "Looking for videos"
  if (state === "idle") {
    const open = [failed > 0 && `${countVideos(failed)} ${failed === 1 ? "needs" : "need"} attention`, stranded > 0 && missingFiles(stranded)].filter(Boolean)
    return open.length > 0 ? `${open.join(", ")}. Everything else is done.` : "Up to date. Nothing is waiting."
  }
  if (onBattery) return `${title}. ${detail ? `${detail}. ` : ""}Continues when you plug in.`
  // The video being worked on is the first row, so its name is not repeated here.
  if (state === "working" || !detail) return title
  return `${title}. ${detail}.`
}

function PauseButton({ summary }: { summary: ProcessingSummary }): React.JSX.Element | null {
  const attempt = useApp((state) => state.attempt)
  const refreshJobs = useApp((state) => state.refreshJobs)
  const [busy, setBusy] = useState(false)
  const paused = summary.state === "paused"
  if (!paused && summary.remaining === 0) return null
  const toggle = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    await attempt(paused ? "Processing didn’t resume" : "Processing didn’t pause", async () => {
      await (paused ? window.vodSearch.jobs.resumeAll() : window.vodSearch.jobs.pauseAll())
      await refreshJobs()
    })
    setBusy(false)
  }
  return <Button variant={paused ? "default" : "outline"} onClick={() => void toggle()}>{busy ? <Spinner /> : paused ? <Play /> : <Pause />}{paused ? "Resume" : "Pause"}</Button>
}

function Section({ title, count = 0, aside, children }: { title: string; count?: number; aside?: React.ReactNode; children: React.ReactNode }): React.JSX.Element {
  return (
    <section aria-label={title}>
      <div className="mb-1 flex min-h-9 items-center gap-2 border-b pb-1">
        <h2 className="text-lg">{title}</h2>
        {count > 0 && <span className="timecode text-muted-foreground">{count.toLocaleString()}</span>}
        <div className="ml-auto">{aside}</div>
      </div>
      {children}
    </section>
  )
}

/** The download that unblocks a whole group of videos, offered once instead of on every row. */
function SetupRow({ need }: { need: SetupNeed }): React.JSX.Element {
  const title = need.stage === "transcribe" ? "speech recognition" : need.stage === "embed" ? "meaning search" : null
  return (
    <div className="flex min-h-14 items-center gap-4 py-2.5">
      <div className="min-w-0 flex-1">
        <h3 className="text-base font-[600]">{title ? `${countVideos(need.videos)} ${need.videos === 1 ? "needs" : "need"} ${title}` : `${countVideos(need.videos)} can’t continue`}</h3>
        <p className="text-pretty text-muted-foreground">{need.model?.error?.split("\n")[0] ?? (need.model ? "A one-time download that runs on this computer." : need.reason)}</p>
      </div>
      {need.model && <ModelDownload model={need.model} label="Download" />}
    </div>
  )
}

/** Shows the first few, so the sections below stay in sight. */
function CappedList({ items, limit, render }: { items: MediaPipeline[]; limit: number; render: (pipeline: MediaPipeline) => React.JSX.Element }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  if (open) return <EndlessList items={items} render={render} />
  return (
    <>
      <ol>{items.slice(0, limit).map(render)}</ol>
      {items.length > limit && <Button variant="ghost" className="mt-1 -ml-3" onClick={() => setOpen(true)}>Show all {items.length.toLocaleString()}</Button>}
    </>
  )
}

function EndlessList({ items, render }: { items: MediaPipeline[]; render: (pipeline: MediaPipeline) => React.JSX.Element }): React.JSX.Element {
  const { visible, sentinel } = useIncremental(items, 50, null)
  return (
    <>
      <ol>{visible.map(render)}</ol>
      {visible.length < items.length && <div ref={sentinel} className="h-px" />}
    </>
  )
}

function NoActivity({ scanning }: { scanning: boolean }): React.JSX.Element {
  const noVideos = useApp((state) => state.media.length === 0)
  const addFolder = useApp((state) => state.addFolder)
  if (scanning) return <EmptyState title={<span className="flex items-center gap-2"><Spinner />Looking for videos</span>}>Each video shows up here as CutScout reads it.</EmptyState>
  return (
    <EmptyState title="Nothing to do" action={noVideos && <Button onClick={() => void addFolder()}>Add a folder</Button>}>
      {noVideos ? "Add a folder of videos, and this page shows how far CutScout is with each one." : "No video is waiting or running."}
    </EmptyState>
  )
}
