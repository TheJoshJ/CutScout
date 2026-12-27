import { memo, useMemo, useRef, useState } from "react"
import type { MediaDetail } from "@vod-search/contracts"
import { formatTimestamp } from "@/lib/format"
import { cn } from "@/lib/utils"
import { lastStartedIndex, moveEdge, topicAt, voiceRuns, type Moment } from "./review-model"
import { useClock, type Player, type TimeRange } from "./use-player"

/**
 * The whole video on one line: who speaks when, where topics change, where the
 * search matched, and the clip being cut.
 */
export function Timeline({ player, detail, colors, moments, range, onRangeChange }: {
  player: Player
  detail: MediaDetail
  colors: Map<number, string>
  moments: Moment[]
  range: TimeRange | null
  onRangeChange: (range: TimeRange) => void
}): React.JSX.Element {
  const track = useRef<HTMLDivElement>(null)
  const scrubbing = useRef(false)
  const [hoverMs, setHoverMs] = useState<number | null>(null)
  const { durationMs } = player
  const position = (ms: number): string => `${Math.max(0, Math.min(100, ms / durationMs * 100))}%`
  const timeAt = (clientX: number): number => {
    const bounds = track.current!.getBoundingClientRect()
    return Math.max(0, Math.min(1, (clientX - bounds.left) / Math.max(1, bounds.width))) * durationMs
  }

  function handleKeys(event: React.KeyboardEvent): void {
    const step = event.shiftKey ? 30_000 : 5_000
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") player.nudge(-step)
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") player.nudge(step)
    else if (event.key === "Home") player.seek(0)
    else if (event.key === "End") player.seek(durationMs)
    else return
    event.preventDefault()
  }

  return (
    <div
      ref={track}
      className="relative h-12 touch-none select-none"
      onPointerMove={(event) => {
        setHoverMs(timeAt(event.clientX))
        if (scrubbing.current) player.seek(timeAt(event.clientX))
      }}
      onPointerLeave={() => setHoverMs(null)}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        scrubbing.current = true
        player.seek(timeAt(event.clientX))
      }}
      onPointerUp={() => { scrubbing.current = false }}
      onPointerCancel={() => { scrubbing.current = false }}
    >
      <VoiceLane detail={detail} durationMs={durationMs} colors={colors} />
      {detail.summaries.slice(1).map((topic) => <span key={topic.startMs} aria-hidden="true" className="absolute top-4 h-5 w-0.5 -translate-x-1/2 bg-background" style={{ left: position(topic.startMs) }} />)}

      {range && (
        <>
          <span aria-hidden="true" className="absolute top-4 left-0 h-5 rounded-l-md bg-background/70" style={{ width: position(range.startMs) }} />
          <span aria-hidden="true" className="absolute top-4 right-0 h-5 rounded-r-md bg-background/70" style={{ left: position(range.endMs) }} />
          <span aria-hidden="true" className="absolute top-3 h-7 border-y-2 border-mark" style={{ left: position(range.startMs), width: `${(range.endMs - range.startMs) / durationMs * 100}%` }} />
          <RangeHandle edge="start" range={range} durationMs={durationMs} timeAt={timeAt} onChange={onRangeChange} onSeek={player.seek} />
          <RangeHandle edge="end" range={range} durationMs={durationMs} timeAt={timeAt} onChange={onRangeChange} onSeek={player.seek} />
        </>
      )}

      {moments.map((moment) => <span key={moment.startMs} aria-hidden="true" className="absolute top-0 h-9 w-1 -translate-x-1/2 -skew-x-12 rounded-full bg-mark ring-1 ring-background" style={{ left: position(moment.startMs) }} />)}
      <Playhead player={player} onKeyDown={handleKeys} />
      {hoverMs !== null && <HoverCard ms={hoverMs} detail={detail} left={position(hoverMs)} align={hoverMs / durationMs} />}
    </div>
  )
}

const laneSlots = 800

const VoiceLane = memo(function VoiceLane({ detail, durationMs, colors }: { detail: MediaDetail; durationMs: number; colors: Map<number, string> }): React.JSX.Element {
  const paths = useMemo(() => {
    const byColor = new Map<string, string>()
    for (const { speakerId, from, to } of voiceRuns(detail.transcript, durationMs, laneSlots)) {
      const color = (speakerId !== null && colors.get(speakerId)) || "var(--muted-foreground)"
      byColor.set(color, `${byColor.get(color) ?? ""}M${from} 0H${to}V1H${from}z`)
    }
    return [...byColor]
  }, [detail.transcript, durationMs, colors])
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${laneSlots} 1`} preserveAspectRatio="none" className="absolute top-4 h-5 w-full rounded-md bg-selected">
      {paths.map(([color, path]) => <path key={color} d={path} fill={color} fillOpacity={0.75} />)}
    </svg>
  )
})

function Playhead({ player, onKeyDown }: { player: Player; onKeyDown: (event: React.KeyboardEvent) => void }): React.JSX.Element {
  const ms = useClock(player, (value) => value)
  return (
    <div
      role="slider"
      tabIndex={0}
      data-playback-keys
      aria-label="Position in video"
      aria-valuemin={0}
      aria-valuemax={player.durationMs}
      aria-valuenow={Math.min(ms, player.durationMs)}
      aria-valuetext={`${formatTimestamp(ms)} of ${formatTimestamp(player.durationMs)}`}
      onKeyDown={onKeyDown}
      className="pointer-events-none absolute top-1.5 z-10 h-9.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground ring-1 ring-background focus-visible:outline-offset-4"
      style={{ left: `${Math.min(100, ms / player.durationMs * 100)}%` }}
    >
      <span className="absolute -top-1 left-1/2 h-3 w-2.5 -translate-x-1/2 rounded-sm rounded-b-full bg-foreground ring-1 ring-background" />
    </div>
  )
}

function RangeHandle({ edge, range, durationMs, timeAt, onChange, onSeek }: { edge: "start" | "end"; range: TimeRange; durationMs: number; timeAt: (clientX: number) => number; onChange: (range: TimeRange) => void; onSeek: (ms: number) => void }): React.JSX.Element {
  const ms = edge === "start" ? range.startMs : range.endMs
  /** Pixels from the edge to where the handle was grabbed. In a long video a few pixels are minutes. */
  const grab = useRef(0)
  const move = (next: number): void => {
    const changed = moveEdge(range, edge, next, durationMs)
    onChange(changed)
    onSeek(edge === "start" ? changed.startMs : changed.endMs)
  }
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={edge === "start" ? "Clip start" : "Clip end"}
      aria-valuemin={0}
      aria-valuemax={durationMs}
      aria-valuenow={ms}
      aria-valuetext={formatTimestamp(ms)}
      className={cn("absolute top-3 z-20 h-7 w-2.5 cursor-ew-resize bg-mark after:absolute after:inset-y-2 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-mark-foreground/50", edge === "start" ? "-translate-x-full rounded-l-md" : "rounded-r-md")}
      style={{ left: `${ms / durationMs * 100}%` }}
      onPointerDown={(event) => {
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        const box = event.currentTarget.getBoundingClientRect()
        grab.current = event.clientX - (edge === "start" ? box.right : box.left)
      }}
      onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) { event.stopPropagation(); move(timeAt(event.clientX - grab.current)) } }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 1_000 : 100
        if (event.key === "ArrowLeft") move(ms - step)
        else if (event.key === "ArrowRight") move(ms + step)
        else return
        event.preventDefault()
        event.stopPropagation()
      }}
    />
  )
}

/** What is being said at the pointer, so the line can be read without playing it. */
function HoverCard({ ms, detail, left, align }: { ms: number; detail: MediaDetail; left: string; align: number }): React.JSX.Element {
  const line = detail.transcript[lastStartedIndex(detail.transcript, ms)]
  const text = line && ms <= line.endMs + 1_000 ? line.text : topicAt(detail.summaries, ms)?.summary
  return (
    <div className="pointer-events-none absolute bottom-full z-30 mb-1 w-max max-w-72 rounded-md bg-popover px-2 py-1 shadow-float" style={{ left, transform: `translateX(${-align * 100}%)` }}>
      <span className="timecode mr-2">{formatTimestamp(ms)}</span>
      {text && <span className="text-xs text-muted-foreground">{text.length > 110 ? `${text.slice(0, 108)}…` : text}</span>}
    </div>
  )
}
