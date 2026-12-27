import { memo, useState } from "react"
import type { SpeakerProfile, SpeakerReviewItem } from "@vod-search/contracts"
import { Check, ChevronDown, ExternalLink, Play, Square } from "lucide-react"
import { SpeakerPicker } from "@/components/speaker-picker"
import { VideoFrame } from "@/components/video-frame"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { formatTimestamp } from "@/lib/format"
import { cleanMediaTitle } from "@/lib/search-workflow"
import { findProfile, profileColor } from "@/lib/speakers"
import { cn } from "@/lib/utils"
import { useApp } from "@/state/app-store"
import type { InboxEntry } from "./inbox-model"
import type { PlayingSample, SilentReason } from "./use-voice-sample"

export const VoiceRow = memo(function VoiceRow({ entry, profiles, playing, silent, onToggle, onNamed, onAdvance }: {
  entry: InboxEntry
  profiles: SpeakerProfile[]
  playing: PlayingSample | null
  silent: SilentReason | undefined
  onToggle: (voice: SpeakerReviewItem) => void
  onNamed: (voiceId: number, profile: SpeakerProfile | null) => Promise<void>
  /** Moves focus to the next voice after one was named. Returns false when none was. */
  onAdvance: () => boolean
}): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  const openVideo = useApp((state) => state.openVideo)
  const [confirming, setConfirming] = useState(false)
  const { voice, profileId } = entry
  const title = cleanMediaTitle(voice.mediaTitle)
  const named = findProfile(profiles, profileId)
  const suggestion = named ? undefined : findProfile(profiles, voice.suggestedProfileId)

  async function confirm(profile: SpeakerProfile): Promise<void> {
    if (confirming) return
    setConfirming(true)
    await attempt("The speaker wasn’t saved", async () => {
      await window.vodSearch.speakers.assignProfile(voice.id, profile.id)
      await onNamed(voice.id, profile)
      onAdvance()
    })
    setConfirming(false)
  }

  return (
    <li data-voice={voice.id} className="flex scroll-my-12 gap-4 py-4">
      <button
        type="button"
        aria-label={playing ? "Stop" : silent === "format" ? `Hear it in your player, ${title}` : `Play this voice, ${title}`}
        onClick={() => onToggle(voice)}
        className="group relative h-[6.1875rem] w-44 shrink-0 self-start overflow-hidden rounded-lg"
      >
        <VideoFrame mediaId={voice.mediaId} atMs={voice.sampleStartMs} className={cn("size-full", named && "opacity-60")} />
        <span className="absolute bottom-1.5 left-1.5 grid size-8 place-items-center rounded-full bg-black/75 text-white group-hover:bg-black">
          {playing?.loading ? <Spinner /> : playing ? <Square className="size-3.5 fill-current" /> : silent === "format" ? <ExternalLink className="size-4" /> : <Play className="size-4 translate-x-px fill-current" />}
        </span>
        {playing && <span className="absolute inset-x-0 bottom-0 h-1 bg-black/60"><span className="block h-full bg-white transition-[width] duration-250 ease-linear" style={{ width: `${playing.progress}%` }} /></span>}
      </button>

      <div className="flex min-w-0 flex-1 flex-col">
        <p className={cn("line-clamp-2 text-base text-pretty", (named || !voice.sampleText) && "text-muted-foreground")} title={voice.sampleText ?? undefined}>
          {voice.sampleText ? `“${voice.sampleText.trim()}”` : "No words were recognized here."}
        </p>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <button type="button" title={voice.relativePath} onClick={() => openVideo({ mediaId: voice.mediaId, title, initialMs: voice.sampleStartMs })} className="truncate rounded-sm hover:text-foreground hover:underline">{title}</button>
          <span className="timecode shrink-0">at {formatTimestamp(voice.sampleStartMs)}</span>
          {silent && <span role="status" className="shrink-0 text-foreground">{silent === "format" ? "No sound here. Your player can play it." : "Its file isn’t connected."}</span>}
        </div>

        <div className="mt-auto flex min-w-0 items-center gap-2 pt-2">
          {suggestion && (
            <>
              <span className="flex min-w-0 items-center gap-1.5"><ProfileDot id={suggestion.id} /><span className="truncate">Sounds like {suggestion.name}</span></span>
              <Button data-name-voice variant="outline" aria-label={`Yes, this is ${suggestion.name}`} onClick={() => void confirm(suggestion)}>{confirming ? <Spinner /> : <Check />}Yes</Button>
            </>
          )}
          <SpeakerPicker
            voice={named ? { ...voice, profileId, displayName: named.name } : voice}
            profiles={profiles}
            onChanged={(profile) => onNamed(voice.id, profile)}
            onCloseAutoFocus={(event) => { if (onAdvance()) event.preventDefault() }}
          >
            {named
              ? <Button variant="ghost" className="-ml-2 min-w-0 shrink px-2 text-foreground" aria-label={`Named ${named.name}. Change`}><Check className="text-success" /><ProfileDot id={named.id} /><span className="truncate">{named.name}</span><ChevronDown className="text-muted-foreground" /></Button>
              : suggestion
                ? <Button variant="ghost">Someone else</Button>
                : <Button data-name-voice variant="outline">Name this voice</Button>}
          </SpeakerPicker>
        </div>
      </div>
    </li>
  )
})

export function ProfileDot({ id }: { id: string }): React.JSX.Element {
  return <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: profileColor(id) }} />
}
