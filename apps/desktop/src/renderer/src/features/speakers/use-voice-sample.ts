import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { SpeakerReviewItem } from "@vod-search/contracts"
import { loadVolume } from "@/features/review/use-player"
import { useApp } from "@/state/app-store"
import { sampleRange } from "./inbox-model"

export interface PlayingSample {
  voiceId: number
  loading: boolean
  /** 0-100 of the sample. */
  progress: number
}

/** Why a video's sound cannot be played here. */
export type SilentReason = "missing" | "format"

/** Plays one voice sample at a time through one audio element. */
export function useVoiceSample(): {
  playing: PlayingSample | null
  /** By media id: every voice in a video that cannot be played fails the same way. */
  silent: Map<string, SilentReason>
  /** Plays a voice, or stops it when it is playing. Opens the person’s own player when CutScout cannot decode the sound. */
  toggle: (voice: SpeakerReviewItem) => void
  stop: () => void
} {
  const [playing, setPlaying] = useState<PlayingSample | null>(null)
  const attempt = useApp((state) => state.attempt)
  const [silent, setSilent] = useState<Map<string, SilentReason>>(() => new Map())
  const [audio] = useState(() => new Audio())
  const request = useRef(0)
  const current = useRef<number | null>(null)

  const stop = useCallback(() => {
    request.current += 1
    current.current = null
    audio.ontimeupdate = audio.onplaying = audio.onerror = audio.onended = null
    audio.pause()
    // Dropping the source closes the file.
    audio.removeAttribute("src")
    audio.load()
    setPlaying(null)
  }, [audio])

  const toggle = useCallback((voice: SpeakerReviewItem) => {
    const again = current.current === voice.id
    stop()
    if (again) return
    if (silent.get(voice.mediaId) === "format") {
      void attempt("The video didn’t open", () => window.vodSearch.media.openExternalAt(voice.mediaId, voice.sampleStartMs))
      return
    }
    const ticket = request.current
    const { startMs, endMs } = sampleRange(voice)
    current.current = voice.id
    setPlaying({ voiceId: voice.id, loading: true, progress: 0 })

    const fail = (reason: SilentReason): void => {
      if (ticket !== request.current) return
      stop()
      setSilent((known) => new Map(known).set(voice.mediaId, reason))
    }
    // A network share that is switched off only shows once its sound does not load.
    const failToLoad = (): void => {
      window.vodSearch.media.getPlaybackSource(voice.mediaId).then(({ available }) => fail(available ? "format" : "missing"), () => fail("format"))
    }
    void window.vodSearch.media.getPlaybackSource(voice.mediaId).then((source) => {
      if (ticket !== request.current) return
      if (!source.available) { fail("missing"); return }
      setSilent((known) => known.has(voice.mediaId) ? new Map([...known].filter(([mediaId]) => mediaId !== voice.mediaId)) : known)
      audio.volume = loadVolume() || 0.5
      audio.onerror = failToLoad
      audio.onended = stop
      audio.onplaying = () => setPlaying({ voiceId: voice.id, loading: false, progress: 0 })
      audio.ontimeupdate = () => {
        const ms = audio.currentTime * 1000
        // Sound in a format Chromium cannot decode, such as AC-3, plays as silence.
        if (ms - startMs > 800 && decodedBytes(audio) === 0) { fail("format"); return }
        if (ms >= endMs) stop()
        else if (!audio.paused && !audio.seeking) {
          setPlaying({ voiceId: voice.id, loading: false, progress: Math.max(0, (ms - startMs) / (endMs - startMs) * 100) })
          // Time updates come four times a second; do not run on into the next person.
          if (endMs - ms < 250) setTimeout(() => { if (ticket === request.current) stop() }, endMs - ms)
        }
      }
      audio.src = source.url
      audio.currentTime = startMs / 1000
      return audio.play()
    }).catch(failToLoad)
  }, [attempt, audio, silent, stop])

  useEffect(() => window.vodSearch.events.onWindowHidden(stop), [stop])
  useEffect(() => stop, [stop])

  return useMemo(() => ({ playing, silent, toggle, stop }), [playing, silent, toggle, stop])
}

function decodedBytes(audio: HTMLAudioElement): number | undefined {
  return (audio as HTMLAudioElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount
}
