import { memo, useEffect, useMemo, useRef, useState } from "react"
import type { MediaDetail, MediaSpeaker, SpeakerProfile, TranscriptSegment } from "@vod-search/contracts"
import { LocateFixed, Scissors, Search } from "lucide-react"
import { Highlight } from "@/components/highlight"
import { EmptyState } from "@/components/page"
import { SpeakerPicker } from "@/components/speaker-picker"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatTimestamp } from "@/lib/format"
import { cn } from "@/lib/utils"
import { chunkTurns, groupTurns, lastStartedIndex, type TranscriptChunk } from "./review-model"
import { getTranscriptFollowScrollTop } from "./transcript-follow"
import { useClock, type Player, type TimeRange } from "./use-player"

export function TranscriptPanel({ player, detail, colors, query, range, emptyState, onIncludeLine, onSpeakersChanged }: {
  player: Player
  detail: MediaDetail
  colors: Map<number, string>
  query: string | undefined
  range: TimeRange | null
  emptyState: React.ReactNode
  /** Null for a video that cannot be cut. */
  onIncludeLine: ((segment: TranscriptSegment) => void) | null
  onSpeakersChanged: () => Promise<void>
}): React.JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const [filter, setFilter] = useState("")
  const [following, setFollowing] = useState(true)
  const activeId = useClock(player, (ms) => detail.transcript[lastStartedIndex(detail.transcript, ms)]?.id ?? null)
  const needle = filter.trim().toLocaleLowerCase()
  const lines = useMemo(() => needle ? detail.transcript.filter((segment) => segment.text.toLocaleLowerCase().includes(needle)) : detail.transcript, [detail.transcript, needle])
  const chunks = useMemo(() => chunkTurns(groupTurns(lines)), [lines])
  const chunkByLine = useMemo(() => new Map(chunks.flatMap((chunk) => chunk.turns.flatMap((turn) => turn.segments.map((segment) => [segment.id, chunk] as const)))), [chunks])
  const activeChunk = activeId === null ? undefined : chunkByLine.get(activeId)
  const voices = useMemo<Voices>(() => ({ speakers: new Map(detail.speakers.map((speaker) => [speaker.id, speaker])), profiles: detail.speakerProfiles, colors, onChanged: onSpeakersChanged }), [detail.speakers, detail.speakerProfiles, colors, onSpeakersChanged])

  useEffect(() => {
    if (!following || needle || activeId === null || !activeChunk) return
    let frame = 0
    // Far lines are not mounted yet: go to their chunk first, then to the line.
    const settle = (attempts: number): void => {
      const container = scroller.current
      const row = container?.querySelector<HTMLElement>(`[data-line="${activeId}"]`)
      const target = row ?? container?.querySelector<HTMLElement>(`[data-chunk="${activeChunk.id}"]`)
      if (!container || !target) return
      const top = getTranscriptFollowScrollTop({
        containerTop: container.getBoundingClientRect().top,
        containerHeight: container.clientHeight,
        rowTop: target.getBoundingClientRect().top,
        rowHeight: row ? row.offsetHeight : 0,
        scrollTop: container.scrollTop
      })
      const near = row && top !== null && Math.abs(top - container.scrollTop) < container.clientHeight
      if (top !== null) container.scrollTo({ top, behavior: near ? "smooth" : "auto" })
      if (!near && !(row && top === null) && attempts > 0) frame = requestAnimationFrame(() => settle(attempts - 1))
    }
    settle(12)
    return () => cancelAnimationFrame(frame)
  }, [activeId, activeChunk, following, needle])

  const { seek } = player
  const goTo = useMemo(() => (segment: TranscriptSegment): void => { seek(segment.startMs); setFollowing(true) }, [seek])
  if (detail.transcript.length === 0) return <>{emptyState}</>

  return (
    <div className="relative flex h-full flex-col">
      <div className="relative shrink-0 px-4 py-2.5">
        <Search aria-hidden="true" className="absolute top-1/2 left-6.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" value={filter} placeholder="Find in this transcript" aria-label="Find in this transcript" className="pl-8" onChange={(event) => setFilter(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape" && filter) { event.stopPropagation(); setFilter("") } }} />
      </div>
      <div
        ref={scroller}
        tabIndex={-1}
        className="min-h-0 flex-1 overflow-y-auto pb-6 outline-none"
        onWheel={() => setFollowing(false)}
        onPointerDown={(event) => { if (event.target === event.currentTarget) setFollowing(false) }}
        onKeyDown={(event) => { if (scrollKeys.has(event.key) && !event.defaultPrevented) setFollowing(false) }}
      >
        {lines.length === 0 && <EmptyState title="No lines match" />}
        {chunks.map((chunk) => (
          <Chunk
            key={chunk.id}
            chunk={chunk}
            scroller={scroller}
            voices={voices}
            activeId={chunk === activeChunk ? activeId : null}
            range={range && overlaps(chunk, range) ? range : null}
            extending={range !== null}
            highlight={needle ? filter : query}
            onGoTo={goTo}
            onInclude={onIncludeLine}
          />
        ))}
      </div>
      {!following && !needle && <Button variant="outline" className="absolute bottom-3 left-1/2 -translate-x-1/2 bg-popover shadow-float" onClick={() => setFollowing(true)}><LocateFixed />Follow playback</Button>}
    </div>
  )
}

const scrollKeys = new Set(["PageUp", "PageDown", "ArrowUp", "ArrowDown"])

interface Voices {
  speakers: Map<number, MediaSpeaker>
  profiles: SpeakerProfile[]
  colors: Map<number, string>
  onChanged: () => Promise<void>
}

/** A block of lines that exists only while it is near the visible part of the list. */
const Chunk = memo(function Chunk({ chunk, scroller, voices, activeId, range, extending, highlight, onGoTo, onInclude }: {
  chunk: TranscriptChunk
  scroller: React.RefObject<HTMLDivElement | null>
  voices: Voices
  activeId: number | null
  range: TimeRange | null
  extending: boolean
  highlight: string | undefined
  onGoTo: (segment: TranscriptSegment) => void
  onInclude: ((segment: TranscriptSegment) => void) | null
}): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [height, setHeight] = useState(chunk.estimatedHeight)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry) return
      // Keys scroll the element that has focus, so it must not go away with a line that scrolls out.
      if (!entry.isIntersecting && root.current?.contains(document.activeElement)) scroller.current?.focus({ preventScroll: true })
      if (!entry.isIntersecting && root.current?.hasChildNodes()) setHeight(entry.boundingClientRect.height)
      setNear(entry.isIntersecting)
    }, { root: scroller.current, rootMargin: "1000px 0px" })
    observer.observe(root.current!)
    return () => observer.disconnect()
  }, [scroller])
  return (
    <div ref={root} data-chunk={chunk.id} style={near ? undefined : { height }}>
      {near && chunk.turns.map((turn) => {
        const speaker = turn.speakerId === null || turn.continued ? undefined : voices.speakers.get(turn.speakerId)
        return (
          <section key={turn.segments[0]!.id} className={turn.continued ? undefined : "pt-2"}>
            {speaker && <TurnHeader speaker={speaker} color={voices.colors.get(speaker.id)!} profiles={voices.profiles} onChanged={voices.onChanged} />}
            {turn.segments.map((segment) => (
              <Line
                key={segment.id}
                segment={segment}
                active={segment.id === activeId}
                clipped={range !== null && segment.endMs > range.startMs && segment.startMs < range.endMs}
                extending={extending}
                highlight={highlight}
                onGoTo={onGoTo}
                onInclude={onInclude}
              />
            ))}
          </section>
        )
      })}
    </div>
  )
})

function overlaps(chunk: TranscriptChunk, range: TimeRange): boolean {
  const startMs = chunk.turns[0]!.segments[0]!.startMs
  const endMs = chunk.turns.at(-1)!.segments.at(-1)!.endMs
  return endMs > range.startMs && startMs < range.endMs
}

function TurnHeader({ speaker, color, profiles, onChanged }: { speaker: MediaSpeaker; color: string; profiles: SpeakerProfile[]; onChanged: () => Promise<void> }): React.JSX.Element {
  return (
    <SpeakerPicker voice={speaker} profiles={profiles} onChanged={onChanged}>
      <button type="button" title={speaker.profileId ? "Change who this is" : "Name this voice"} className="group/voice ml-19 flex max-w-[calc(100%-6rem)] items-center gap-1.5 rounded-sm font-[620] hover:underline" style={{ color }}>
        <span className="truncate">{speaker.displayName}</span>
        {!speaker.profileId && <span className="shrink-0 text-xs font-normal text-muted-foreground opacity-0 group-hover/voice:opacity-100 group-focus-visible/voice:opacity-100">Name this voice</span>}
      </button>
    </SpeakerPicker>
  )
}

const Line = memo(function Line({ segment, active, clipped, extending, highlight, onGoTo, onInclude }: {
  segment: TranscriptSegment
  active: boolean
  clipped: boolean
  extending: boolean
  highlight: string | undefined
  onGoTo: (segment: TranscriptSegment) => void
  onInclude: ((segment: TranscriptSegment) => void) | null
}): React.JSX.Element {
  const clipLabel = extending ? "Extend the clip to this line" : "Clip this line"
  return (
    <div data-line={segment.id} className={cn("group relative", clipped && "bg-mark-soft", active && !clipped && "bg-selected")}>
      <button type="button" data-playback-keys aria-current={active || undefined} onClick={() => onGoTo(segment)} className="grid w-full grid-cols-[3.75rem_minmax(0,1fr)] py-1 pr-10 pl-4 text-left hover:bg-hover focus-visible:-outline-offset-2">
        <span className={cn("timecode text-xs leading-5 text-muted-foreground", active && "text-foreground")}>{formatTimestamp(segment.startMs)}</span>
        <span className="text-pretty"><Highlight text={segment.text} query={highlight} /></span>
      </button>
      {active && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-foreground" />}
      {onInclude && <Button variant="ghost" size="icon-sm" title={clipLabel} aria-label={clipLabel} className="absolute top-0 right-2 bg-background opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => onInclude(segment)}><Scissors /></Button>}
    </div>
  )
})
