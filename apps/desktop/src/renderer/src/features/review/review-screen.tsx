import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { youtubeId, type MediaDetail, type TranscriptSegment } from "@vod-search/contracts"
import { ArrowLeft, ExternalLink } from "lucide-react"
import type { OpenVideo } from "@/app-types"
import { ModelDownload } from "@/components/model-download"
import { EmptyState } from "@/components/page"
import { VideoFrame } from "@/components/video-frame"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip } from "@/components/ui/tooltip"
import { RetryButton } from "@/features/activity/pipeline-rows"
import { VideoMenu } from "@/features/library/video-menu"
import { createShortFormProject } from "@/features/shorts/short-form-project"
import { errorMessage } from "@/lib/errors"
import { formatDate, formatTimestamp } from "@/lib/format"
import { describeMedia, type PipelineStep } from "@/lib/pipeline"
import { explainFailure } from "@/lib/processing"
import { cleanMediaTitle } from "@/lib/search-workflow"
import { speakerColors } from "@/lib/speakers"
import { cn } from "@/lib/utils"
import { coalesce, useApp } from "@/state/app-store"
import { ClipBar } from "./clip-bar"
import { includeLine, listMoments, mergeDetail, moveEdge, stepMoment, suggestClip } from "./review-model"
import { ShortcutHelp, useShortcuts } from "./shortcuts"
import { MatchesPanel, SpeakersPanel, TopicsPanel } from "./side-panels"
import { Timeline } from "./timeline"
import { TranscriptPanel } from "./transcript-panel"
import { Transport } from "./transport"
import { useClock, usePlayer, type Player, type TimeRange } from "./use-player"

interface Loaded {
  detail: MediaDetail
  playbackUrl: string | null
}

export function ReviewScreen({ video }: { video: OpenVideo }): React.JSX.Element {
  const closeVideo = useApp((state) => state.closeVideo)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [detail, playback] = await Promise.all([window.vodSearch.media.getDetail(video.mediaId), window.vodSearch.media.getPlaybackSource(video.mediaId)])
    const playbackUrl = playback.available ? playback.url : null
    setLoaded((current) => {
      if (!current) return { detail, playbackUrl }
      const merged = mergeDetail(current.detail, detail)
      return merged === current.detail && playbackUrl === current.playbackUrl ? current : { detail: merged, playbackUrl }
    })
  }, [video.mediaId])

  useEffect(() => {
    load().catch((reason: unknown) => setError(errorMessage(reason)))
    // New lines, names and topics appear while the video is open, and a missing file can come back.
    // Work on any video sends this event, so it can arrive several times a second.
    return window.vodSearch.events.onLibraryChanged(coalesce(() => load().catch(() => undefined), 3_000))
  }, [load])

  if (error) return <EmptyState className="h-full" title="This video didn’t open" action={<Button variant="outline" onClick={closeVideo}>Go back</Button>}>{error}</EmptyState>
  if (!loaded) return <div className="grid h-full place-items-center text-muted-foreground"><Spinner className="size-6" /></div>
  if (youtubeId(video.mediaId)) return <CaptionReader video={video} detail={loaded.detail} onReload={load} />
  return <Workspace video={video} detail={loaded.detail} playbackUrl={loaded.playbackUrl} onReload={load} />
}

function CaptionReader({ video, detail, onReload }: { video: OpenVideo; detail: MediaDetail; onReload: () => Promise<void> }): React.JSX.Element {
  const close = useApp((state) => state.closeVideo)
  const attempt = useApp((state) => state.attempt)
  const player = usePlayer({ initialMs: video.initialMs ?? 0, knownDurationMs: detail.media.durationMs, hasAudio: false })
  const ms = useClock(player, (time) => time)
  const colors = useMemo(() => speakerColors([]), [])
  const moments = useMemo(() => listMoments(video.markers ?? [], detail.transcript, video.query), [video, detail.transcript])
  useShortcuts({ escape: close })
  return (
    <div className="flex h-full flex-col">
      <header className="flex min-h-16 shrink-0 items-center gap-3 border-b px-4 py-2">
        <Tooltip label="Back" keys="Esc"><Button variant="ghost" size="icon" aria-label="Back" onClick={close}><ArrowLeft /></Button></Tooltip>
        <div className="min-w-0">
          <h1 className="truncate text-lg" title={video.title}>{video.title}</h1>
          <p className="text-xs text-muted-foreground">YouTube transcript only. To make a clip, add the original video file to your library.</p>
        </div>
        <Button className="ml-auto" onClick={() => void attempt("YouTube didn’t open", () => window.vodSearch.media.openExternalAt(video.mediaId, ms))}>
          <ExternalLink />Open on YouTube at {formatTimestamp(ms)}
        </Button>
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="mx-auto min-w-0 max-w-4xl flex-1">
          <TranscriptPanel player={player} detail={detail} colors={colors} query={video.query} range={null} onIncludeLine={null} onSpeakersChanged={onReload} emptyState={null} />
        </div>
        {moments.length > 0 && <aside className="flex w-80 flex-col overflow-hidden border-l"><h2 className="px-4 py-3 text-sm">Matches</h2><MatchesPanel player={player} moments={moments} query={video.query} /></aside>}
      </div>
    </div>
  )
}

function Workspace({ video, detail, playbackUrl, onReload }: { video: OpenVideo; detail: MediaDetail; playbackUrl: string | null; onReload: () => Promise<void> }): React.JSX.Element {
  const closeVideo = useApp((state) => state.closeVideo)
  const createDraft = useApp((state) => state.createDraft)
  const deck = useRef<HTMLDivElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [marked, setRange] = useState<TimeRange | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const player = usePlayer({ initialMs: video.initialMs ?? 0, knownDurationMs: detail.media.durationMs, hasAudio: detail.media.hasAudio === true })
  const { clock, durationMs } = player
  const probe = useApp((state) => state.pipelineByMedia.get(detail.media.id)?.steps.find((step) => step.stage === "probe"))
  const wasRead = detail.media.durationMs !== null && (probe === undefined || probe.state === "done" || probe.state === "skipped")
  const unreadable = player.failed && !wasRead
  // Without the file or its length there is nothing to cut from.
  const canClip = playbackUrl !== null && !unreadable && durationMs > 1
  const range = canClip ? marked : null
  const moments = useMemo(() => listMoments(video.markers ?? [], detail.transcript, video.query), [video.markers, video.query, detail.transcript])
  const colors = useMemo(() => speakerColors(detail.speakers), [detail.speakers])
  const title = cleanMediaTitle(detail.media.displayName)

  useEffect(() => {
    const update = (): void => setFullscreen(document.fullscreenElement !== null)
    document.addEventListener("fullscreenchange", update)
    return () => document.removeEventListener("fullscreenchange", update)
  }, [])

  // Playback also fails when the file has just gone missing, which is a different message.
  useEffect(() => { if (player.failed) onReload().catch(() => undefined) }, [player.failed, onReload])
  // The file is back, or its recording has ended: play it after all.
  useEffect(() => { if (playbackUrl && wasRead && player.failed) player.retry() }, [playbackUrl, wasRead])

  const toggleFullscreen = (): void => void (document.fullscreenElement ? document.exitFullscreen() : deck.current?.requestFullscreen())?.catch(() => undefined)
  const step = (direction: -1 | 1): void => {
    const next = stepMoment(moments, clock.getState().ms, direction)
    if (next !== null) player.seek(next)
  }
  const startClip = (): TimeRange => suggestClip(detail, moments, clock.getState().ms, durationMs)
  const markEdge = (edge: "start" | "end"): void => { if (canClip) setRange((current) => moveEdge(current ?? startClip(), edge, clock.getState().ms, durationMs)) }
  const includeSegment = useCallback((segment: TranscriptSegment) => setRange((current) => includeLine(current, segment, durationMs)), [durationMs])
  const makeShort = (): void => { if (range) { player.pause(); createDraft(createShortFormProject(detail, range.startMs, range.endMs)) } }

  useShortcuts({
    space: player.toggle,
    k: player.toggle,
    j: () => player.nudge(-10_000),
    l: () => player.nudge(10_000),
    arrowleft: () => player.nudge(-5_000),
    arrowright: () => player.nudge(5_000),
    "shift+arrowleft": () => player.nudge(-1_000),
    "shift+arrowright": () => player.nudge(1_000),
    ",": () => { player.pause(); player.nudge(-1000 / 30) },
    ".": () => { player.pause(); player.nudge(1000 / 30) },
    home: () => player.seek(0),
    end: () => player.seek(durationMs),
    n: () => step(1),
    p: () => step(-1),
    c: () => { if (canClip) setRange((current) => current ?? startClip()) },
    i: () => markEdge("start"),
    o: () => markEdge("end"),
    enter: () => { if (range) player.playRange(range) },
    m: player.toggleMuted,
    f: toggleFullscreen,
    "?": () => setHelpOpen((current) => !current),
    escape: () => { if (range) setRange(null); else if (!fullscreen) closeVideo() }
  })

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 pr-3 pl-3">
        <Tooltip label="Back" keys="Esc"><Button variant="ghost" size="icon" aria-label="Back" onClick={closeVideo}><ArrowLeft /></Button></Tooltip>
        <h1 className="min-w-0 truncate text-lg" title={detail.media.relativePath}>{title}</h1>
        <span className="shrink-0 text-sm text-muted-foreground max-[1000px]:hidden">{formatDate(detail.media.createdAtMs)}</span>
        <div className="ml-auto flex items-center">
          <ShortcutHelp open={helpOpen} onOpenChange={setHelpOpen} />
          <VideoMenu mediaId={detail.media.id} title={title} disabled={!playbackUrl} className="size-8" />
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_24rem] max-[1200px]:grid-cols-[minmax(0,1fr)_19rem]">
        <div ref={deck} className={cn("flex min-h-0 min-w-0 flex-col gap-1 bg-background pr-4 pb-3 pl-4", fullscreen && "p-4")}>
          <Stage player={player} detail={detail} playbackUrl={playbackUrl} unreadable={unreadable} probe={probe} />
          <Transport player={player} moments={moments} fullscreen={fullscreen} onStep={step} onClip={canClip && !range ? () => setRange(startClip()) : null} onFullscreen={toggleFullscreen} />
          <Timeline player={player} detail={detail} colors={colors} moments={moments} range={range} onRangeChange={setRange} />
          {range && <ClipBar mediaId={detail.media.id} player={player} range={range} onRangeChange={setRange} onMakeShort={makeShort} onClose={() => setRange(null)} />}
        </div>
        <Tabs defaultValue="transcript" className="border-l">
          <TabsList className="px-4">
            <TabsTrigger value="transcript">Transcript</TabsTrigger>
            {moments.length > 0 && <TabsTrigger value="matches">Matches <span>{moments.length}</span></TabsTrigger>}
            <TabsTrigger value="topics">Topics</TabsTrigger>
            <TabsTrigger value="speakers">Speakers{detail.speakers.length > 0 && <span>{detail.speakers.length}</span>}</TabsTrigger>
          </TabsList>
          <TabsContent value="transcript">
            <TranscriptPanel player={player} detail={detail} colors={colors} query={video.query} range={range} onIncludeLine={canClip ? includeSegment : null} onSpeakersChanged={onReload} emptyState={<NoTranscript mediaId={detail.media.id} />} />
          </TabsContent>
          <TabsContent value="matches"><MatchesPanel player={player} moments={moments} query={video.query} /></TabsContent>
          <TabsContent value="topics"><TopicsPanel player={player} detail={detail} query={video.query} /></TabsContent>
          <TabsContent value="speakers"><SpeakersPanel player={player} detail={detail} colors={colors} onChanged={onReload} /></TabsContent>
        </Tabs>
      </div>
    </div>
  )
}

function Stage({ player, detail, playbackUrl, unreadable, probe }: { player: Player; detail: MediaDetail; playbackUrl: string | null; unreadable: boolean; probe: PipelineStep | undefined }): React.JSX.Element {
  if (!playbackUrl || unreadable) {
    return (
      <div className="grid min-h-0 flex-1 place-items-center rounded-lg bg-well">
        {playbackUrl
          ? <Unreadable probe={probe} />
          : <EmptyState title="The video file is missing">It was moved, renamed or is on a drive that isn’t connected.{detail.transcript.length > 0 && " The transcript is still here."}</EmptyState>}
      </div>
    )
  }
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg bg-black">
      <video {...player.videoProps} src={player.addressOf(playbackUrl)} aria-label={detail.media.displayName} className="absolute inset-0 size-full object-contain" onClick={player.toggle} />
      {player.failed
        ? <StillFrame player={player} detail={detail} />
        : player.silent && <PlaybackNotice player={player} mediaId={detail.media.id}>CutScout can’t play this video’s sound. Search, clips and shorts still have it.</PlaybackNotice>}
    </div>
  )
}

/** For a file that neither the player nor CutScout can make sense of, such as a recording that was cut off. */
function Unreadable({ probe }: { probe: PipelineStep | undefined }): React.JSX.Element {
  if (probe?.state === "running") return <EmptyState title="This video can’t be played yet">CutScout is still reading the file.</EmptyState>
  if (probe?.state === "waiting") return <EmptyState title="This video can’t be played yet">CutScout hasn’t read the file so far.</EmptyState>
  const failed = probe?.state === "failed" ? probe.job : null
  return (
    <EmptyState title="CutScout couldn’t read this file" action={failed && <RetryButton jobIds={[failed.id]} label="Try again" />}>
      {failed ? explainFailure(failed.error) : "The file is damaged, or it is still being recorded."}
    </EmptyState>
  )
}

/** For formats the built-in player cannot decode: stills, plus a way out to another player. */
function StillFrame({ player, detail }: { player: Player; detail: MediaDetail }): React.JSX.Element {
  const second = useClock(player, (ms) => Math.floor(ms / 1000) * 1000)
  return (
    <VideoFrame mediaId={detail.media.id} atMs={second} fit="contain" className="absolute inset-0 bg-black">
      <PlaybackNotice player={player} mediaId={detail.media.id}>CutScout can’t play this format, so you’re seeing stills. Search, clips and shorts still work.</PlaybackNotice>
    </VideoFrame>
  )
}

function PlaybackNotice({ player, mediaId, children }: { player: Player; mediaId: string; children: React.ReactNode }): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  return (
    <div className="absolute inset-x-0 bottom-0 flex items-center gap-4 bg-black/80 px-4 py-3 text-white">
      <p className="min-w-0 flex-1">{children}</p>
      <Button variant="outline" className="border-white/40 bg-transparent hover:border-white" onClick={() => { player.pause(); void attempt("The video didn’t open", () => window.vodSearch.media.openExternalAt(mediaId, player.clock.getState().ms)) }}><ExternalLink />Open in your player</Button>
    </div>
  )
}

/** Explains why there is nothing to read yet, and what would change that. */
function NoTranscript({ mediaId }: { mediaId: string }): React.JSX.Element {
  const media = useApp((state) => state.mediaById.get(mediaId))
  const pipeline = useApp((state) => state.pipelineByMedia.get(mediaId))
  const speech = useApp((state) => state.models.find((model) => model.role === "transcription"))
  const setView = useApp((state) => state.setView)
  if (!media) return <EmptyState title="No transcript yet" />
  const isMissing = media.availability === "missing"
  const status = describeMedia({ ...media, availability: "available" }, pipeline)
  if (status.state === "silent") return <EmptyState title={status.label}>There’s nothing to transcribe in this video.</EmptyState>
  if (isMissing) return <EmptyState title="Not transcribed yet">CutScout transcribes this video when its file is back.</EmptyState>
  const blocked = pipeline?.steps.some((step) => step.stage === "transcribe" && step.state === "blocked")
  if (blocked && speech && speech.status !== "installed") {
    return <EmptyState title="Not transcribed yet" action={<ModelDownload model={speech} label="Download" />}>This video has no subtitles. Speech recognition is a one-time download that runs on this computer.</EmptyState>
  }
  if (status.state === "working") return <EmptyState title={`${status.label}${status.progress ? ` ${status.progress}%` : ""}`}>The transcript appears here when it’s done.</EmptyState>
  if (status.state === "attention") return <EmptyState title={status.label} action={<Button variant="outline" onClick={() => setView("activity")}>Open Activity</Button>}>Activity shows what went wrong and lets you try again.</EmptyState>
  return <EmptyState title="Waiting to be transcribed">The transcript appears here when it’s done.</EmptyState>
}
