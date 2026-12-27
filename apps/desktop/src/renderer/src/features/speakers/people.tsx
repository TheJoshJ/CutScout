import { useRef, useState } from "react"
import type { SpeakerProfile } from "@vod-search/contracts"
import { Pencil } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tooltip } from "@/components/ui/tooltip"
import { errorMessage } from "@/lib/errors"
import { useApp } from "@/state/app-store"
import { ProfileDot } from "./voice-row"

export function People({ profiles }: { profiles: SpeakerProfile[] }): React.JSX.Element {
  return (
    <section aria-labelledby="people-title" className="sticky top-0 flex max-h-[calc(100vh-4rem)] flex-col self-start pb-4">
      <h2 id="people-title" className="flex min-h-11 shrink-0 items-center gap-2 border-b pt-3 pb-2 text-lg">People{profiles.length > 0 && <span className="timecode text-sm text-muted-foreground">{profiles.length}</span>}</h2>
      {profiles.length === 0
        ? <p className="mt-3 text-pretty text-muted-foreground">Everyone you name is listed here.</p>
        : <ul className="-mx-2 min-h-0 pt-2 overflow-y-auto">{profiles.map((profile) => <Person key={profile.id} profile={profile} profiles={profiles} />)}</ul>}
    </section>
  )
}

function Person({ profile, profiles }: { profile: SpeakerProfile; profiles: SpeakerProfile[] }): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const rename = useRef<HTMLButtonElement>(null)
  const finish = (): void => {
    setEditing(false)
    // Enter and Escape leave focus nowhere. Someone who has already moved on keeps it where they are.
    setTimeout(() => { if (document.activeElement === document.body) rename.current?.focus() })
  }
  if (editing) return <RenameForm profile={profile} profiles={profiles} onDone={finish} />
  return (
    <li className="group flex min-h-9 items-center gap-2 rounded-md px-2 hover:bg-hover">
      <ProfileDot id={profile.id} />
      <span className="min-w-0 flex-1 truncate font-[560]" title={profile.name} onDoubleClick={() => setEditing(true)}>{profile.name}</span>
      <span className="timecode shrink-0 text-xs text-muted-foreground">{profile.sampleCount === 1 ? "1 sample" : `${profile.sampleCount.toLocaleString()} samples`}</span>
      <Tooltip label="Rename"><Button ref={rename} variant="ghost" size="icon-sm" aria-label={`Rename ${profile.name}`} className="-mr-1.5" onClick={() => setEditing(true)}><Pencil className="size-3.5" /></Button></Tooltip>
    </li>
  )
}

function RenameForm({ profile, profiles, onDone }: { profile: SpeakerProfile; profiles: SpeakerProfile[]; onDone: () => void }): React.JSX.Element {
  const refreshSpeakers = useApp((state) => state.refreshSpeakers)
  const [name, setName] = useState(profile.name)
  const [error, setError] = useState<string | null>(null)
  /** Set while saving and after Escape, so that losing focus does not save again. */
  const closing = useRef(false)

  async function save(): Promise<void> {
    const next = name.trim()
    if (closing.current) return
    if (!next || next === profile.name) { onDone(); return }
    const taken = profiles.find((other) => other.id !== profile.id && other.name.toLocaleLowerCase() === next.toLocaleLowerCase())
    if (taken) { setError(`There is already someone called ${taken.name}.`); return }
    closing.current = true
    try {
      await window.vodSearch.speakers.renameProfile(profile.id, next)
      await refreshSpeakers()
      onDone()
    } catch (reason) {
      setError(errorMessage(reason))
      closing.current = false
    }
  }

  return (
    <li className="px-2 py-0.5">
      <form onSubmit={(event) => { event.preventDefault(); void save() }}>
        <Input
          autoFocus
          value={name}
          maxLength={80}
          aria-label={`New name for ${profile.name}`}
          aria-invalid={error !== null}
          aria-describedby={error ? `rename-error-${profile.id}` : undefined}
          onFocus={(event) => event.target.select()}
          onChange={(event) => { setName(event.target.value); setError(null) }}
          onBlur={() => void save()}
          onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); closing.current = true; onDone() } }}
        />
        {error && <p id={`rename-error-${profile.id}`} role="alert" className="mt-1 mb-1 text-xs text-destructive">{error}</p>}
      </form>
    </li>
  )
}
