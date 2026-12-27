import { useCallback, useEffect, useState } from "react"
import { maxShortFormTitleLength, type MediaDetail, type ShortFormProject } from "@vod-search/contracts"
import { ArrowLeft, Download, FolderOpen, Redo2, SquarePlay, Undo2 } from "lucide-react"
import type { ShortDraft } from "@/app-types"
import { EmptyState } from "@/components/page"
import { useThumbnailUrl } from "@/components/video-frame"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Tooltip } from "@/components/ui/tooltip"
import { useShortcuts } from "@/features/review/shortcuts"
import { useClock, usePlayer } from "@/features/review/use-player"
import { errorMessage } from "@/lib/errors"
import { cleanMediaTitle } from "@/lib/search-workflow"
import { coalesce, useApp } from "@/state/app-store"
import { exportShort, showExport, useExports } from "./export-short"
import { CaptionControls, FramingControls } from "./look-panel"
import { PhraseList } from "./phrase-list"
import { ResultStage } from "./result-stage"
import { useStill } from "./short-canvas"
import type { Picture } from "./short-form-canvas"
import { buildShortFormCaptionCues, canTrimTo, changeLayout, trimShort } from "./short-form-project"
import { SourceStage } from "./source-stage"
import { TrimBar, type Edge } from "./trim-bar"
import { useDraftHistory } from "./use-draft-history"

interface Recording {
  detail: MediaDetail
  playbackUrl: string | null
}

export function ShortEditor({ draft }: { draft: ShortDraft }): React.JSX.Element {
  const openDraft = useApp((state) => state.openDraft)
  const { mediaId } = draft.project
  const removed = useApp((state) => state.loaded && !state.mediaById.has(mediaId))
  const [recording, setRecording] = useState<Recording | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => Promise.all([window.vodSearch.media.getDetail(mediaId), getPlaybackUrl(mediaId)]).then(
    ([detail, playbackUrl]) => { setRecording({ detail, playbackUrl }); setError(null) },
    (reason: unknown) => setError(errorMessage(reason))
  ), [mediaId])
  /** The file can go missing and come back while the short is open. */
  const checkFile = useCallback(() => getPlaybackUrl(mediaId).then(
    (playbackUrl) => setRecording((current) => current && current.playbackUrl !== playbackUrl ? { ...current, playbackUrl } : current),
    () => undefined
  ), [mediaId])
  useEffect(() => { void load() }, [load])
  useEffect(() => window.vodSearch.events.onLibraryChanged(coalesce(error ? load : checkFile, 3_000)), [error, load, checkFile])

  if (removed || error) {
    return (
      <EmptyState className="h-full" title={removed ? "This short’s recording left the library" : "This short’s recording didn’t open"} action={<Button variant="outline" onClick={() => openDraft(null)}>Back to shorts</Button>}>
        {removed ? "Your short is safe. Add the folder with the recording again, and it opens like before." : error}
      </EmptyState>
    )
  }
  if (!recording) return <div className="grid h-full place-items-center text-muted-foreground"><Spinner className="size-6" /></div>
  return <Workspace draft={draft} recording={recording} onPlaybackFailed={checkFile} />
}

async function getPlaybackUrl(mediaId: string): Promise<string | null> {
  const { available, url } = await window.vodSearch.media.getPlaybackSource(mediaId)
  return available ? url : null
}

function Workspace({ draft, recording: { detail, playbackUrl }, onPlaybackFailed }: { draft: ShortDraft; recording: Recording; onPlaybackFailed: () => void }): React.JSX.Element {
  const { project } = draft
  const openDraft = useApp((state) => state.openDraft)
  const attempt = useApp((state) => state.attempt)
  const notify = useApp((state) => state.notify)
  const { edit, undo, redo, canUndo, canRedo } = useDraftHistory(draft)
  const player = usePlayer({ initialMs: project.startMs, knownDurationMs: detail.media.durationMs, hasAudio: detail.media.hasAudio === true })
  const [videoAspect, setVideoAspect] = useState<number | null>(null)
  const playable = playbackUrl !== null && !player.failed
  useEffect(() => { if (player.failed) onPlaybackFailed() }, [player.failed, onPlaybackFailed])
  useEffect(() => { if (playbackUrl && player.failed) player.retry() }, [playbackUrl])

  // Until the video has loaded, and for formats the browser cannot play, stills stand in for it.
  const stillMs = useClock(player, (ms) => playable ? Math.floor(project.startMs / 1000) * 1000 : Math.floor(ms / 1000) * 1000)
  const still = useStill(project.mediaId, stillMs)
  const stillUrl = useThumbnailUrl(project.mediaId, stillMs)
  const posterUrl = useThumbnailUrl(project.mediaId, project.startMs)
  const video = player.videoProps.ref as React.RefObject<HTMLVideoElement | null>
  const getPicture = useCallback((): Picture | null => {
    const element = video.current
    return element && element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && element.videoWidth > 0
      ? { image: element, width: element.videoWidth, height: element.videoHeight }
      : still
  }, [video, still])
  const sourceAspect = videoAspect ?? (still ? still.width / still.height : 16 / 9)

  const seek = useCallback((target: number) => {
    const ms = Math.max(project.contextStartMs, Math.min(project.contextEndMs, target))
    // Seeking forgets where to stop, so playback is given its end again. The element knows about a pause before `playing` does.
    if (video.current && !video.current.paused) player.playRange({ startMs: ms, endMs: ms > project.endMs ? project.contextEndMs : project.endMs })
    else player.seek(ms)
  }, [player.seek, player.playRange, video, project.contextStartMs, project.contextEndMs, project.endMs])
  const toggle = (): void => {
    if (player.playing) { player.pause(); return }
    const { ms } = player.clock.getState()
    // At the end, play again from the start. Beyond it, play on through the spare footage, if there is any left.
    if (ms > project.endMs + 250 && ms < project.contextEndMs - 100) player.playRange({ startMs: ms, endMs: project.contextEndMs })
    else player.playRange({ startMs: ms > project.endMs - 100 ? project.startMs : ms, endMs: project.endMs })
  }
  const trim = (edge: Edge, ms: number): void => {
    const trimmed = trimShort(project, edge, ms)
    player.pause()
    player.seek(edge === "start" ? trimmed.startMs : trimmed.endMs)
    edit(`trim-${edge}`, () => trimmed)
  }
  const trimToPlayhead = (edge: Edge): void => {
    const { ms } = player.clock.getState()
    if (canTrimTo(project, edge, ms)) trim(edge, ms)
  }
  const changeFraming = (patch: Partial<ShortFormProject["layout"]>): void =>
    edit(`layout-${Object.keys(patch).join()}`, (current) => ({ layout: changeLayout(current.layout, patch, sourceAspect) }))
  const changeStyle = (patch: Partial<ShortFormProject["captionStyle"]>): void =>
    edit(`style-${Object.keys(patch).join()}`, (current) => ({ captionStyle: { ...current.captionStyle, ...patch } }))
  const rebuild = async (): Promise<void> => {
    // Read again: the recording may have been transcribed since this short was opened.
    const latest = await attempt("The phrases weren’t rebuilt", () => window.vodSearch.media.getDetail(project.mediaId))
    if (!latest) return
    edit("rebuild", (current) => ({ captions: buildShortFormCaptionCues(latest.transcript, current.contextStartMs, current.contextEndMs) }))
    notify({ tone: "success", title: "Phrases rebuilt from the transcript", detail: "Undo brings your edits back." })
  }

  useShortcuts({
    space: () => { if (playable) toggle() },
    k: () => { if (playable) toggle() },
    arrowleft: () => seek(player.clock.getState().ms - 1_000),
    arrowright: () => seek(player.clock.getState().ms + 1_000),
    "shift+arrowleft": () => seek(player.clock.getState().ms - 5_000),
    "shift+arrowright": () => seek(player.clock.getState().ms + 5_000),
    ",": () => { player.pause(); seek(player.clock.getState().ms - 1000 / 30) },
    ".": () => { player.pause(); seek(player.clock.getState().ms + 1000 / 30) },
    home: () => seek(project.startMs),
    end: () => seek(project.endMs),
    i: () => trimToPlayhead("start"),
    o: () => trimToPlayhead("end"),
    m: player.toggleMuted,
    escape: () => openDraft(null)
  })

  return (
    <div className="flex h-full flex-col">
      <EditorHeader draft={draft} edit={edit} undo={undo} redo={redo} canUndo={canUndo} canRedo={canRedo} exportable={playbackUrl !== null} atMs={() => player.clock.getState().ms} title={cleanMediaTitle(detail.media.displayName)} />
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_20rem] max-[1200px]:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="flex min-h-0 min-w-0 flex-col gap-1 px-4 pb-3">
          <div className="flex min-h-0 flex-1 justify-center gap-6 [container-type:size] max-[1100px]:gap-4">
            <div className="flex max-w-[56rem] min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-1 -m-1">
              {/* Never shrinks below its picture; the column scrolls instead. */}
              <div className="shrink-0">
                <SourceStage layout={project.layout} sourceAspect={sourceAspect} onChange={(source, rect) => edit(`crop-${source}`, (current) => ({ layout: { ...current.layout, [source]: rect } }))}>
                  {still && !playable && <img src={stillUrl} alt="" className="absolute inset-0 size-full" />}
                  {playbackUrl && !player.failed && (
                    <video
                      {...player.videoProps}
                      src={player.addressOf(playbackUrl)}
                      poster={posterUrl}
                      aria-label={detail.media.displayName}
                      onLoadedData={(event) => { const { videoWidth, videoHeight } = event.currentTarget; if (videoWidth) setVideoAspect(videoWidth / videoHeight) }}
                      className="absolute inset-0 size-full object-fill"
                    />
                  )}
                </SourceStage>
              </div>
              <PlaybackNotice missing={playbackUrl === null} failed={player.failed} silent={player.silent} />
              <FramingControls layout={project.layout} onChange={changeFraming} />
              <CaptionControls style={project.captionStyle} still={still} onChange={changeStyle} />
            </div>
            <ResultStage project={project} player={player} getPicture={getPicture} onCaptionMove={(positionY) => changeStyle({ positionY })} onSeamMove={(contentFraction) => changeFraming({ contentFraction })} />
          </div>
          <TrimBar project={project} player={player} playable={playable} onToggle={toggle} onSeek={seek} onTrim={trim} />
        </div>
        <PhraseList project={project} player={player} onSeek={seek} edit={edit} onRebuild={() => void rebuild()} />
      </div>
    </div>
  )
}

function PlaybackNotice({ missing, failed, silent }: { missing: boolean; failed: boolean; silent: boolean }): React.JSX.Element | null {
  const text = missing ? "The recording’s file is missing. It was moved, renamed or is on a drive that isn’t connected. Exporting works again when it’s back."
    : failed ? "CutScout can’t play this format, so you’re seeing stills. The exported short will play."
    : silent ? "CutScout can’t play this recording’s sound. The exported short will have it."
    : null
  return text && <p role="status" className="text-muted-foreground">{text}</p>
}

function EditorHeader({ draft, title, edit, undo, redo, canUndo, canRedo, exportable, atMs }: {
  draft: ShortDraft
  title: string
  exportable: boolean
  atMs: () => number
} & ReturnType<typeof useDraftHistory>): React.JSX.Element {
  const openDraft = useApp((state) => state.openDraft)
  const openVideo = useApp((state) => state.openVideo)
  const exporting = useExports((state) => state.running.includes(draft.id))
  const { exportedPath, project } = draft
  return (
    <header className="flex h-14 shrink-0 items-center gap-1 px-3">
      <Tooltip label="Back to shorts" keys="Esc"><Button variant="ghost" size="icon" aria-label="Back to shorts" onClick={() => openDraft(null)}><ArrowLeft /></Button></Tooltip>
      <h1 className="flex min-w-0"><TitleField title={project.title} onChange={(next) => edit("title", () => ({ title: next }))} /></h1>
      <div className="ml-auto flex shrink-0 items-center gap-1 pl-2">
        <Tooltip label="Undo" keys="Ctrl Z"><Button variant="ghost" size="icon" aria-label="Undo" disabled={!canUndo} onClick={undo}><Undo2 /></Button></Tooltip>
        <Tooltip label="Redo" keys="Ctrl Y"><Button variant="ghost" size="icon" aria-label="Redo" disabled={!canRedo} onClick={redo}><Redo2 /></Button></Tooltip>
        <Tooltip label="Open the whole recording here"><Button variant="ghost" size="icon" aria-label="Open the whole recording here" onClick={() => openVideo({ mediaId: project.mediaId, title, initialMs: atMs() })}><SquarePlay /></Button></Tooltip>
        {exportedPath && <Button variant="outline" className="ml-1" onClick={() => showExport(exportedPath)}><FolderOpen />Show in folder</Button>}
        <Button className="ml-1" disabled={exporting || !exportable} onClick={() => void exportShort(draft.id)}>{exporting ? <Spinner /> : <Download />}{exporting ? "Exporting" : "Export MP4"}</Button>
      </div>
    </header>
  )
}

/** Edits the title in place. An empty title is never saved. */
function TitleField({ title, onChange }: { title: string; onChange: (title: string) => void }): React.JSX.Element {
  const [text, setText] = useState(title)
  useEffect(() => setText(title), [title])
  return (
    <input
      value={text}
      maxLength={maxShortFormTitleLength}
      aria-label="Title"
      spellCheck={false}
      onChange={(event) => {
        setText(event.target.value)
        if (event.target.value.trim()) onChange(event.target.value)
      }}
      onBlur={() => setText(title)}
      onKeyDown={(event) => { if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur() }}
      className="h-8 max-w-[34rem] min-w-24 truncate rounded-md border border-transparent bg-transparent px-2 text-lg font-[620] field-sizing-content hover:border-input focus-visible:border-info focus-visible:outline-1 focus-visible:outline-offset-0"
    />
  )
}
