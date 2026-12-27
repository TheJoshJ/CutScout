import { useCallback, useEffect, useRef, useState } from "react"
import type { SpeakerEngineStatus, SpeakerProfile } from "@vod-search/contracts"
import { EmptyState, Page } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { useIncremental } from "@/hooks/use-incremental"
import { isTypingTarget } from "@/lib/keyboard"
import { useApp } from "@/state/app-store"
import { useAppUnlessCovered } from "@/state/use-app-unless-covered"
import { mergeInbox, nextUnnamed, type InboxEntry } from "./inbox-model"
import { People } from "./people"
import { useVoiceSample } from "./use-voice-sample"
import { VoiceRow } from "./voice-row"

export function SpeakersScreen(): React.JSX.Element {
  const queue = useAppUnlessCovered((state) => state.speakerQueue.items)
  const profiles = useAppUnlessCovered((state) => state.speakerQueue.profiles)
  const [entries, setEntries] = useState(() => mergeInbox([], queue))
  useEffect(() => setEntries((current) => mergeInbox(current, queue)), [queue])

  if (entries.length === 0 && profiles.length === 0) return <Page title="Speakers"><NoVoices /></Page>
  return (
    <Page title="Speakers" description="Name a voice once. CutScout listens for it in your other videos.">
      <div className="grid grid-cols-[minmax(0,1fr)_15rem] gap-10 max-[1000px]:grid-cols-[minmax(0,1fr)_13.5rem] max-[1000px]:gap-6">
        {entries.length === 0
          ? <EmptyState title="Every voice has a name" className="min-h-72">New voices show up here as your videos are processed.</EmptyState>
          : <VoiceInbox entries={entries} profiles={profiles} onEntries={setEntries} />}
        <People profiles={profiles} />
      </div>
    </Page>
  )
}

function VoiceInbox({ entries, profiles, onEntries }: {
  entries: InboxEntry[]
  profiles: SpeakerProfile[]
  onEntries: React.Dispatch<React.SetStateAction<InboxEntry[]>>
}): React.JSX.Element {
  const refreshSpeakers = useApp((state) => state.refreshSpeakers)
  /** A video opened from here hides this screen, which then must stay quiet. */
  const covered = useApp((state) => state.openedVideo !== null)
  const list = useRef<HTMLOListElement>(null)
  const latest = useRef(entries)
  const next = useRef<number | null>(null)
  latest.current = entries
  const { playing, silent, toggle, stop } = useVoiceSample()
  const { visible, sentinel } = useIncremental(entries, 40, null)
  const left = entries.filter((entry) => entry.profileId === null).length

  const onNamed = useCallback(async (voiceId: number, profile: SpeakerProfile | null) => {
    stop()
    onEntries((current) => current.map((entry) => entry.voice.id === voiceId ? { ...entry, profileId: profile?.id ?? null } : entry))
    next.current = profile && nextUnnamed(latest.current, voiceId)
    await refreshSpeakers()
  }, [onEntries, refreshSpeakers, stop])

  const onAdvance = useCallback(() => {
    if (next.current === null) return false
    focusVoice(list.current, next.current)
    next.current = null
    return true
  }, [])

  useEffect(() => { if (covered) stop() }, [covered, stop])

  useEffect(() => {
    if (covered) return
    const play = (event: KeyboardEvent): void => {
      if (event.key.toLocaleLowerCase() !== "p" || event.ctrlKey || event.metaKey || event.altKey || event.repeat || isTypingTarget(event.target)) return
      const focused = Number(document.activeElement?.closest<HTMLElement>("[data-voice]")?.dataset.voice)
      const entry = latest.current.find((item) => item.voice.id === focused) ?? latest.current.find((item) => item.profileId === null)
      if (!entry) return
      event.preventDefault()
      toggle(entry.voice)
    }
    window.addEventListener("keydown", play)
    return () => window.removeEventListener("keydown", play)
  }, [toggle, covered])

  function onKeyDown(event: React.KeyboardEvent): void {
    if (isTypingTarget(event.target)) return
    // Holding Enter must not confirm one voice after another.
    if (event.repeat && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); return }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    const row = (event.target as HTMLElement).closest("[data-voice]")
    const next = event.key === "ArrowDown" ? row?.nextElementSibling : row?.previousElementSibling
    if (!(next instanceof HTMLElement) || !next.dataset.voice) return
    event.preventDefault()
    focusVoice(list.current, Number(next.dataset.voice))
  }

  return (
    <section aria-labelledby="voices-title" className="min-w-0">
      <div className="sticky top-0 z-20 flex min-h-11 flex-wrap items-center justify-between gap-x-4 border-b bg-background pt-3 pb-2">
        <h2 id="voices-title" aria-live="polite" className="text-lg">{left === 0 ? "Every voice has a name" : <><span className="timecode">{left.toLocaleString()}</span> {left === 1 ? "voice" : "voices"} to name</>}</h2>
        {left > 0 && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Kbd>P</Kbd>play<Kbd className="ml-2">↑</Kbd><Kbd>↓</Kbd>move<Kbd className="ml-2">Enter</Kbd>name</p>}
      </div>
      <ol ref={list} onKeyDown={onKeyDown} className="divide-y">
        {visible.map((entry) => (
          <VoiceRow
            key={entry.voice.id}
            entry={entry}
            profiles={profiles}
            playing={playing?.voiceId === entry.voice.id ? playing : null}
            silent={silent.get(entry.voice.mediaId)}
            onToggle={toggle}
            onNamed={onNamed}
            onAdvance={onAdvance}
          />
        ))}
      </ol>
      {visible.length < entries.length && <div ref={sentinel} className="h-px" />}
    </section>
  )
}

/** Focuses the control that names a voice. Scrolls only for people using the keyboard. */
function focusVoice(list: HTMLElement | null, voiceId: number): void {
  const row = list?.querySelector<HTMLElement>(`[data-voice="${voiceId}"]`)
  const control = row?.querySelector<HTMLElement>("[data-name-voice]") ?? row?.querySelector<HTMLElement>("[aria-haspopup]")
  control?.focus({ preventScroll: true })
  if (control?.matches(":focus-visible")) row?.scrollIntoView({ block: "nearest", behavior: "smooth" })
}

function NoVoices(): React.JSX.Element {
  const noVideos = useApp((state) => state.media.length === 0)
  const working = useApp((state) => state.pipelines.some((pipeline) => pipeline.state === "running" || pipeline.state === "waiting"))
  const addFolder = useApp((state) => state.addFolder)
  const setView = useApp((state) => state.setView)
  const [engine, setEngine] = useState<SpeakerEngineStatus | null>(null)
  useEffect(() => { window.vodSearch.speakers.status().then(setEngine, () => undefined) }, [])

  if (engine?.state === "missing" || engine?.state === "error") {
    return <EmptyState title="Speakers aren’t available">The voice models are missing from this installation. Reinstall CutScout to restore them.</EmptyState>
  }
  return (
    <EmptyState
      title="No voices yet"
      action={noVideos
        ? <Button onClick={() => void addFolder()}>Add a folder</Button>
        : working ? <Button variant="outline" onClick={() => setView("activity")}>See progress</Button> : undefined}
    >
      Once a video is transcribed, CutScout tells apart the people talking in it. Name each voice here, and it recognizes them in your other videos.
    </EmptyState>
  )
}
