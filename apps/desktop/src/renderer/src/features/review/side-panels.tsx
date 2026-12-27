import type { MediaDetail, MediaSpeaker } from "@vod-search/contracts"
import { AudioLines, ChevronDown } from "lucide-react"
import { Highlight } from "@/components/highlight"
import { EmptyState } from "@/components/page"
import { SpeakerPicker } from "@/components/speaker-picker"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { formatTimestamp } from "@/lib/format"
import { findProfile } from "@/lib/speakers"
import { cn } from "@/lib/utils"
import { useApp } from "@/state/app-store"
import { lastStartedIndex, type Moment } from "./review-model"
import { useClock, type Player } from "./use-player"

export function MatchesPanel({ player, moments, query }: { player: Player; moments: Moment[]; query: string | undefined }): React.JSX.Element {
  return <MomentList player={player} query={query} items={moments} />
}

export function TopicsPanel({ player, detail, query }: { player: Player; detail: MediaDetail; query: string | undefined }): React.JSX.Element {
  const openSettings = useApp((state) => state.openSettings)
  if (detail.summaries.length === 0) {
    return (
      <EmptyState title="No topics" action={<Button variant="outline" onClick={() => openSettings("summaries")}>AI summary settings</Button>}>
        Topics come from AI summaries, which are optional. Turn them on to get an outline of each video.
      </EmptyState>
    )
  }
  return <MomentList player={player} query={query} items={detail.summaries.map((topic) => ({ startMs: topic.startMs, text: topic.summary, detail: topic.entities.slice(0, 6).join(", ") }))} />
}

function MomentList({ player, items, query }: { player: Player; items: Array<{ startMs: number; text: string; detail?: string }>; query: string | undefined }): React.JSX.Element {
  const active = useClock(player, (ms) => lastStartedIndex(items, ms))
  return (
    <ol className="h-full overflow-y-auto py-2">
      {items.map((item, index) => (
        <li key={item.startMs} className={cn("relative", index === active && "bg-selected")}>
          <button type="button" data-playback-keys onClick={() => player.seek(item.startMs)} aria-current={index === active || undefined} className="grid w-full grid-cols-[3.75rem_minmax(0,1fr)] px-4 py-2 text-left hover:bg-hover focus-visible:-outline-offset-2">
            <span className="timecode text-xs leading-5 text-muted-foreground">{formatTimestamp(item.startMs)}</span>
            <span className="text-pretty"><Highlight text={item.text} query={query} />{item.detail && <span className="mt-0.5 block text-xs text-muted-foreground">{item.detail}</span>}</span>
          </button>
          {index === active && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-foreground" />}
        </li>
      ))}
    </ol>
  )
}

export function SpeakersPanel({ player, detail, colors, onChanged }: { player: Player; detail: MediaDetail; colors: Map<number, string>; onChanged: () => Promise<void> }): React.JSX.Element {
  const setView = useApp((state) => state.setView)
  const { state, error } = detail.speakerAnalysis
  if (state === "setup-required") return <EmptyState title="Speakers aren’t available">The voice models are missing from this installation. Reinstall CutScout to restore them.</EmptyState>
  if (state === "running" || state === "queued") return <EmptyState title={state === "running" ? <span className="flex items-center gap-2"><Spinner />Telling voices apart</span> : "Waiting to tell voices apart"}>The transcript works in the meantime.</EmptyState>
  if (state === "failed") return <EmptyState title="Voices couldn’t be told apart" action={<Button variant="outline" onClick={() => setView("activity")}>Open Activity</Button>}>{error}</EmptyState>
  if (detail.speakers.length === 0) return <EmptyState title="No voices found">Nobody speaks long enough in this video to tell voices apart.</EmptyState>

  const totalMs = Math.max(1, detail.speakers.reduce((sum, speaker) => sum + speaker.speechMs, 0))
  const byTalkTime = [...detail.speakers].sort((left, right) => right.speechMs - left.speechMs)
  return (
    <ul className="h-full overflow-y-auto py-1">
      {byTalkTime.map((speaker) => <SpeakerItem key={speaker.id} speaker={speaker} share={speaker.speechMs / totalMs} color={colors.get(speaker.id)!} detail={detail} player={player} onChanged={onChanged} />)}
    </ul>
  )
}

function SpeakerItem({ speaker, share, color, detail, player, onChanged }: { speaker: MediaSpeaker; share: number; color: string; detail: MediaDetail; player: Player; onChanged: () => Promise<void> }): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  const suggestion = speaker.profileId ? undefined : findProfile(detail.speakerProfiles, speaker.suggestedProfileId)
  const longest = detail.transcript.filter((segment) => segment.mediaSpeakerId === speaker.id).reduce<{ startMs: number; endMs: number } | null>((best, segment) =>
    !best || segment.endMs - segment.startMs > best.endMs - best.startMs ? segment : best, null)
  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-2">
        <SpeakerPicker voice={speaker} profiles={detail.speakerProfiles} onChanged={onChanged}>
          <button type="button" className="flex min-w-0 items-center gap-1 rounded-sm text-base font-[620] hover:underline" style={{ color }}>
            <span className="truncate">{speaker.displayName}</span><ChevronDown className="size-4 shrink-0 opacity-70" />
          </button>
        </SpeakerPicker>
        <Button variant="ghost" size="sm" className="ml-auto" disabled={player.failed || !longest} onClick={() => { if (longest) player.playRange({ startMs: longest.startMs, endMs: Math.min(longest.endMs, longest.startMs + 12_000) }) }}><AudioLines />Hear a sample</Button>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-selected"><div className="h-full rounded-full" style={{ width: `${Math.max(1, share * 100)}%`, background: color }} /></div>
      <p className="timecode mt-1.5 text-xs text-muted-foreground">Speaks for {formatTimestamp(speaker.speechMs)}, {Math.round(share * 100)}% of the talking</p>
      {suggestion && (
        <div className="mt-2 flex items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 truncate">Sounds like {suggestion.name}</span>
          <Button size="sm" variant="outline" onClick={() => void attempt("The speaker wasn’t saved", async () => { await window.vodSearch.speakers.assignProfile(speaker.id, suggestion.id); await onChanged() })}>Yes, it’s {suggestion.name}</Button>
        </div>
      )}
    </li>
  )
}
