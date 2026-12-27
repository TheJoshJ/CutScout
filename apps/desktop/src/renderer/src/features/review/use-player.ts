import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useStore } from "zustand"
import { createStore, type StoreApi } from "zustand/vanilla"

export interface TimeRange {
  startMs: number
  endMs: number
}

export interface Player {
  /** Playhead position. Kept outside React state because it changes every frame. */
  clock: StoreApi<{ ms: number }>
  durationMs: number
  playing: boolean
  /** The browser cannot decode this file. Seeking still moves the playhead. */
  failed: boolean
  /** The picture plays but the sound cannot be decoded, as with AC-3 audio. */
  silent: boolean
  muted: boolean
  volume: number
  rate: number
  seek: (milliseconds: number) => void
  nudge: (deltaMs: number) => void
  toggle: () => void
  pause: () => void
  playRange: (range: TimeRange) => void
  setVolume: (volume: number) => void
  toggleMuted: () => void
  setRate: (rate: number) => void
  /** Tries the file again after it failed. */
  retry: () => void
  /** The address to play. A retry changes it, because the browser remembers what it read from the old one. */
  addressOf: (playbackUrl: string) => string
  videoProps: React.ComponentProps<"video">
}

const volumeKey = "cutscout-volume"
/** Used when sound is turned back on after the volume was dragged to zero. */
const audibleVolume = 0.5

export function usePlayer({ initialMs, knownDurationMs, hasAudio }: { initialMs: number; knownDurationMs: number | null; hasAudio: boolean }): Player {
  const video = useRef<HTMLVideoElement>(null)
  const stopAtMs = useRef<number | null>(null)
  const goesOn = useRef(false)
  const [clock] = useState(() => createStore(() => ({ ms: initialMs })))
  const [loadedDurationMs, setLoadedDurationMs] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const [retries, setRetries] = useState(0)
  const [silent, setSilent] = useState(false)
  const [muted, setMuted] = useState(() => loadVolume() === 0)
  const [volume, setVolumeState] = useState(loadVolume)
  const [rate, setRateState] = useState(1)
  const durationMs = Math.max(1, loadedDurationMs || knownDurationMs || 1)
  const duration = useRef(durationMs)
  duration.current = durationMs

  const syncClock = useCallback(() => {
    const element = video.current
    if (!element || element.readyState < HTMLMediaElement.HAVE_METADATA) return
    const ms = Math.round(element.currentTime * 1000)
    if (stopAtMs.current !== null && ms >= stopAtMs.current) {
      stopAtMs.current = null
      element.pause()
    }
    if (!element.seeking) clock.setState({ ms })
    if (hasAudio && element.played.length > 0 && playedSeconds(element) > 1.5) {
      setSilent((element as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount === 0)
    }
  }, [clock, hasAudio])

  useEffect(() => window.vodSearch.events.onWindowHidden(() => video.current?.pause()), [])

  // A video that is taken off the page while it plays, because its file went missing, cannot say that it stopped.
  useEffect(() => { if (playing && !video.current) setPlaying(false) })

  useEffect(() => {
    if (!playing) return
    let frame = requestAnimationFrame(function tick() {
      syncClock()
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, syncClock])

  const controls = useMemo(() => {
    const play = (): void => void video.current?.play().catch(() => undefined)
    const moveTo = (milliseconds: number): void => {
      const ms = Math.round(Math.max(0, Math.min(duration.current, milliseconds)))
      clock.setState({ ms })
      const element = video.current
      if (element && element.readyState >= HTMLMediaElement.HAVE_METADATA) element.currentTime = ms / 1000
    }
    const seek = (milliseconds: number): void => { stopAtMs.current = null; moveTo(milliseconds) }
    return {
      play,
      seek,
      nudge: (deltaMs: number) => seek(clock.getState().ms + deltaMs),
      toggle: () => {
        const element = video.current
        if (!element) return
        stopAtMs.current = null
        if (element.paused) play()
        else element.pause()
      },
      pause: () => video.current?.pause(),
      playRange: (range: TimeRange) => { moveTo(range.startMs); stopAtMs.current = range.endMs; play() },
      setRate: setRateState,
      retry: () => { setFailed(false); setRetries((count) => count + 1) }
    }
  }, [clock])
  const setVolume = (next: number): void => {
    setVolumeState(next)
    setMuted(next === 0)
    localStorage.setItem(volumeKey, String(next))
  }
  // At volume zero, unmuting alone would change nothing.
  const toggleMuted = (): void => volume === 0 ? setVolume(audibleVolume) : setMuted(!muted)

  useEffect(() => { if (video.current) video.current.volume = volume }, [volume])
  useEffect(() => { if (video.current) video.current.playbackRate = rate }, [rate])

  const readDuration = (event: React.SyntheticEvent<HTMLVideoElement>): void => {
    const seconds = event.currentTarget.duration
    if (Number.isFinite(seconds)) setLoadedDurationMs(Math.round(seconds * 1000))
  }

  return {
    clock, durationMs, playing, failed, silent, muted, volume, rate, ...controls, setVolume, toggleMuted,
    addressOf: (playbackUrl) => retries > 0 ? `${playbackUrl}&retry=${retries}` : playbackUrl,
    videoProps: {
      ref: video,
      muted,
      playsInline: true,
      preload: "auto",
      onLoadedMetadata: (event) => {
        readDuration(event)
        // A file with an undecodable picture still loads its sound; show stills for it.
        if (event.currentTarget.videoWidth === 0) setFailed(true)
        event.currentTarget.volume = volume
        event.currentTarget.playbackRate = rate
        event.currentTarget.currentTime = clock.getState().ms / 1000
        if (goesOn.current) controls.play()
        goesOn.current = false
      },
      onDurationChange: readDuration,
      onPlay: () => setPlaying(true),
      onPause: () => { setPlaying(false); syncClock() },
      onEnded: () => setPlaying(false),
      // A new address stops the video without a pause event. A recording that is still being written gets one at every scan.
      onEmptied: () => { goesOn.current = playing; setPlaying(false) },
      onTimeUpdate: syncClock,
      onSeeked: syncClock,
      onError: () => { goesOn.current = false; setFailed(true); setPlaying(false) }
    }
  }
}

/** Re-renders only when `select` returns something different. */
export function useClock<T>(player: Player, select: (ms: number) => T): T {
  return useStore(player.clock, (state) => select(state.ms))
}

function playedSeconds({ played }: HTMLVideoElement): number {
  let total = 0
  for (let index = 0; index < played.length; index += 1) total += played.end(index) - played.start(index)
  return total
}

/** The volume chosen in the player, which other sound should follow. */
export function loadVolume(): number {
  const saved = Number(localStorage.getItem(volumeKey) ?? 1)
  return saved >= 0 && saved <= 1 ? saved : 1
}
