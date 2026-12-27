import { memo, useMemo, useRef } from "react"
import { Pause, Play, Volume2, VolumeX } from "lucide-react"
import type { ShortFormProject } from "@vod-search/contracts"
import { Button } from "@/components/ui/button"
import { Tooltip } from "@/components/ui/tooltip"
import { useClock, type Player } from "@/features/review/use-player"
import { formatPreciseTimestamp } from "@/lib/format"
import { cn } from "@/lib/utils"
import { canTrimTo } from "./short-form-project"

export type Edge = "start" | "end"

/** Plays and trims the short. The line shows the footage around it, with a mark for each phrase. */
export function TrimBar({ project, player, playable, onToggle, onSeek, onTrim }: {
  project: ShortFormProject
  player: Player
  playable: boolean
  onToggle: () => void
  onSeek: (ms: number) => void
  onTrim: (edge: Edge, ms: number) => void
}): React.JSX.Element {
  return (
    <section aria-label="Trim" className="shrink-0">
      <div className="flex h-11 items-center gap-1">
        <Tooltip label={player.playing ? "Pause" : "Play"} keys="Space">
          <Button size="icon" aria-label={player.playing ? "Pause" : "Play"} disabled={!playable} onClick={onToggle} className="rounded-full">{player.playing ? <Pause className="fill-current" /> : <Play className="translate-x-px fill-current" />}</Button>
        </Tooltip>
        <Position project={project} player={player} />
        <Tooltip label={player.muted ? "Unmute" : "Mute"} keys="M">
          <Button variant="ghost" size="icon" disabled={!playable} aria-label={player.muted ? "Unmute" : "Mute"} onClick={player.toggleMuted}>{player.muted ? <VolumeX /> : <Volume2 />}</Button>
        </Tooltip>
        <div className="ml-auto flex items-center gap-1.5">
          <TrimButton edge="start" project={project} player={player} onTrim={onTrim} />
          <TrimButton edge="end" project={project} player={player} onTrim={onTrim} />
        </div>
      </div>
      <Track project={project} player={player} onSeek={onSeek} onTrim={onTrim} />
    </section>
  )
}

function TrimButton({ edge, project, player, onTrim }: { edge: Edge; project: ShortFormProject; player: Player; onTrim: (edge: Edge, ms: number) => void }): React.JSX.Element {
  const start = edge === "start"
  const possible = useClock(player, (ms) => canTrimTo(project, edge, ms))
  const label = possible
    ? `${start ? "Start" : "End"} the short at the playhead`
    : `Move the playhead at least half a second ${start ? "before the end" : "after the start"}`
  // Not `disabled`: playback passing the limit would take the focus away, and the reason could not be read.
  return (
    <Tooltip label={label} keys={start ? "I" : "O"}>
      <Button variant="outline" aria-disabled={!possible} className="aria-disabled:pointer-events-auto" onClick={() => { if (possible) onTrim(edge, player.clock.getState().ms) }}>{start ? "Start here" : "End here"}</Button>
    </Tooltip>
  )
}

/** Time into the short, or how far outside it the playhead is. */
function Position({ project, player }: { project: ShortFormProject; player: Player }): React.JSX.Element {
  const { startMs, endMs } = project
  const text = useClock(player, (ms) => ms < startMs ? `${((startMs - ms) / 1000).toFixed(1)}s before the start`
    : ms > endMs + 100 ? `${((ms - endMs) / 1000).toFixed(1)}s after the end`
    : formatPreciseTimestamp(Math.min(ms, endMs) - startMs))
  return <span className="timecode mx-2 text-base">{text}<span className="text-muted-foreground"> / {formatPreciseTimestamp(endMs - startMs)}</span></span>
}

function Track({ project, player, onSeek, onTrim }: { project: ShortFormProject; player: Player; onSeek: (ms: number) => void; onTrim: (edge: Edge, ms: number) => void }): React.JSX.Element {
  const { contextStartMs, contextEndMs, startMs, endMs } = project
  const track = useRef<HTMLDivElement>(null)
  const lengthMs = contextEndMs - contextStartMs
  const position = (ms: number): string => `${(ms - contextStartMs) / lengthMs * 100}%`
  const timeAt = (clientX: number): number => {
    const bounds = track.current!.getBoundingClientRect()
    return contextStartMs + Math.max(0, Math.min(1, (clientX - bounds.left) / Math.max(1, bounds.width))) * lengthMs
  }
  return (
    // Padding keeps the handles inside the panel when the short uses all of the footage.
    <div className="px-2.5">
      <div
        ref={track}
        className="relative h-10 touch-none select-none"
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          onSeek(timeAt(event.clientX))
        }}
        onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) onSeek(timeAt(event.clientX)) }}
      >
        <PhraseMarks project={project} />
        <span aria-hidden="true" className="absolute inset-y-1 left-0 rounded-l-md bg-background/70" style={{ width: position(startMs) }} />
        <span aria-hidden="true" className="absolute inset-y-1 right-0 rounded-r-md bg-background/70" style={{ left: position(endMs) }} />
        <span aria-hidden="true" className="absolute inset-y-0 border-y-2 border-mark" style={{ left: position(startMs), right: `calc(100% - ${position(endMs)})` }} />
        <EdgeHandle edge="start" project={project} left={position(startMs)} timeAt={timeAt} onTrim={onTrim} />
        <EdgeHandle edge="end" project={project} left={position(endMs)} timeAt={timeAt} onTrim={onTrim} />
        <Playhead project={project} player={player} onSeek={onSeek} />
      </div>
    </div>
  )
}

const PhraseMarks = memo(function PhraseMarks({ project: { captions, contextStartMs, contextEndMs } }: { project: ShortFormProject }): React.JSX.Element {
  const path = useMemo(() => {
    const at = (ms: number): number => (ms - contextStartMs) / (contextEndMs - contextStartMs) * 1000
    // A gap after each phrase, so neighbours read as separate marks.
    return captions.map((cue) => { const width = Math.max(1, at(cue.endMs) - at(cue.startMs) - 2); return `M${at(cue.startMs).toFixed(1)} 0h${width.toFixed(1)}v1h-${width.toFixed(1)}z` }).join("")
  }, [captions, contextStartMs, contextEndMs])
  return (
    <div aria-hidden="true" className="absolute inset-x-0 inset-y-1 flex items-center rounded-md bg-selected">
      <svg viewBox="0 0 1000 1" preserveAspectRatio="none" className="h-2.5 w-full"><path d={path} className="fill-muted-foreground" fillOpacity={0.7} /></svg>
    </div>
  )
})

function EdgeHandle({ edge, project, left, timeAt, onTrim }: { edge: Edge; project: ShortFormProject; left: string; timeAt: (clientX: number) => number; onTrim: (edge: Edge, ms: number) => void }): React.JSX.Element {
  const ms = edge === "start" ? project.startMs : project.endMs
  /** Pixels from the edge to where the handle was grabbed, so that it does not jump to the pointer. */
  const grab = useRef(0)
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={edge === "start" ? "Start of the short" : "End of the short"}
      aria-valuemin={0}
      aria-valuemax={project.contextEndMs - project.contextStartMs}
      aria-valuenow={ms - project.contextStartMs}
      aria-valuetext={`${formatPreciseTimestamp(ms)} in the recording`}
      className={cn("absolute inset-y-0 z-20 w-2.5 cursor-ew-resize bg-mark after:absolute after:inset-y-3 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-mark-foreground/50", edge === "start" ? "-translate-x-full rounded-l-md" : "rounded-r-md")}
      style={{ left }}
      onPointerDown={(event) => {
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        const box = event.currentTarget.getBoundingClientRect()
        grab.current = event.clientX - (edge === "start" ? box.right : box.left)
      }}
      onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) { event.stopPropagation(); onTrim(edge, timeAt(event.clientX - grab.current)) } }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 1_000 : 100
        if (event.key === "ArrowLeft" || event.key === "ArrowDown") onTrim(edge, ms - step)
        else if (event.key === "ArrowRight" || event.key === "ArrowUp") onTrim(edge, ms + step)
        else return
        event.preventDefault()
      }}
    />
  )
}

function Playhead({ project, player, onSeek }: { project: ShortFormProject; player: Player; onSeek: (ms: number) => void }): React.JSX.Element {
  const { contextStartMs, contextEndMs } = project
  const ms = useClock(player, (value) => Math.max(contextStartMs, Math.min(contextEndMs, value)))
  return (
    <div
      role="slider"
      tabIndex={0}
      data-playback-keys
      aria-label="Playhead"
      aria-valuemin={0}
      aria-valuemax={contextEndMs - contextStartMs}
      aria-valuenow={ms - contextStartMs}
      aria-valuetext={`${formatPreciseTimestamp(ms)} in the recording`}
      className="pointer-events-none absolute -inset-y-0.5 z-10 w-0.5 -translate-x-1/2 rounded-full bg-foreground ring-1 ring-background focus-visible:outline-offset-4"
      style={{ left: `${(ms - contextStartMs) / (contextEndMs - contextStartMs) * 100}%` }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 5_000 : 1_000
        if (event.key === "ArrowLeft" || event.key === "ArrowDown") onSeek(ms - step)
        else if (event.key === "ArrowRight" || event.key === "ArrowUp") onSeek(ms + step)
        else if (event.key === "Home") onSeek(project.startMs)
        else if (event.key === "End") onSeek(project.endMs)
        else return
        event.preventDefault()
      }}
    />
  )
}
