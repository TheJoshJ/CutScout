import { useMemo, useState } from "react"
import type { MediaSpeaker, SpeakerProfile } from "@vod-search/contracts"
import { Check, Plus, UserRoundX } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { findProfile, matchProfiles, profileColor } from "@/lib/speakers"
import { cn } from "@/lib/utils"
import { useApp } from "@/state/app-store"

type PickableVoice = Pick<MediaSpeaker, "id" | "displayName" | "profileId" | "suggestedProfileId" | "suggestionScore">

/**
 * Names a voice: pick someone you have named before, or type a new name.
 * `children` is the button that opens it.
 */
export function SpeakerPicker({ voice, profiles, onChanged, onCloseAutoFocus, align = "start", children }: {
  voice: PickableVoice
  profiles: SpeakerProfile[]
  /** Gets the chosen person, or null when the name was removed. */
  onChanged: (profile: SpeakerProfile | null) => void | Promise<void>
  /** Runs as focus returns to the button. Prevent the default to send it elsewhere. */
  onCloseAutoFocus?: (event: Event) => void
  align?: "start" | "center" | "end"
  children: React.ReactNode
}): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(false)
  const [active, setActive] = useState(0)
  const typed = name.trim()
  const suggestion = voice.profileId ? undefined : findProfile(profiles, voice.suggestedProfileId)

  const options = useMemo(() => {
    const matching = matchProfiles(profiles, typed, suggestion?.id)
    const people = matching.profiles.map((profile) => ({ kind: "profile" as const, profile }))
    if (typed === "" || profiles.some((profile) => profile.name.toLocaleLowerCase() === typed.toLocaleLowerCase())) return people
    // Enter takes the first option. Typing "Al" must not pick Sally.
    return matching.startsWord ? [...people, { kind: "create" as const }] : [{ kind: "create" as const }, ...people]
  }, [profiles, suggestion?.id, typed])

  async function run(action: () => Promise<SpeakerProfile | null>): Promise<void> {
    if (busy) return
    setBusy(true)
    const done = await attempt("The speaker wasn’t saved", async () => { await onChanged(await action()); return true })
    setBusy(false)
    if (done) setOpen(false)
  }

  async function assign(profile: SpeakerProfile | null): Promise<SpeakerProfile | null> {
    await window.vodSearch.speakers.assignProfile(voice.id, profile?.id ?? null)
    return profile
  }

  function choose(index: number): void {
    const option = options[index]
    if (!option) return
    if (option.kind === "create") void run(() => window.vodSearch.speakers.createProfile(voice.id, typed))
    else if (option.profile.id === voice.profileId) setOpen(false)
    else void run(() => assign(option.profile))
  }

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); setName(""); setActive(0) }}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-64 p-0" aria-label={`Name ${voice.displayName}`} {...(onCloseAutoFocus && { onCloseAutoFocus })}>
        <div className="relative p-2">
          <Input
            value={name}
            maxLength={80}
            placeholder="Who is this?"
            aria-label="Speaker name"
            role="combobox"
            aria-expanded="true"
            aria-controls={`speaker-options-${voice.id}`}
            aria-activedescendant={options[active] ? `speaker-option-${voice.id}-${active}` : undefined}
            onChange={(event) => { setName(event.target.value); setActive(0) }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault()
                setActive((current) => Math.max(0, Math.min(options.length - 1, current + (event.key === "ArrowDown" ? 1 : -1))))
              } else if (event.key === "Enter") {
                event.preventDefault()
                choose(active)
              }
            }}
          />
          {busy && <Spinner className="absolute top-4 right-4 text-muted-foreground" />}
        </div>
        <div id={`speaker-options-${voice.id}`} role="listbox" aria-label="Speakers" className="max-h-56 overflow-y-auto px-1 pb-1">
          {options.length === 0 && <p className="px-2 pt-1 pb-2 text-sm text-muted-foreground">Type a name to add the first speaker.</p>}
          {options.map((option, index) => (
            <button
              key={option.kind === "create" ? "create" : option.profile.id}
              id={`speaker-option-${voice.id}-${index}`}
              type="button"
              role="option"
              aria-selected={option.kind === "profile" && option.profile.id === voice.profileId}
              tabIndex={-1}
              disabled={busy}
              onPointerMove={() => setActive(index)}
              onClick={() => choose(index)}
              className={cn("flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-left", index === active && "bg-selected")}
            >
              {option.kind === "create"
                ? <><Plus className="size-4 text-muted-foreground" /><span className="truncate">Add “{typed}”</span></>
                : <>
                    <span className="size-2.5 shrink-0 rounded-full" style={{ background: profileColor(option.profile.id) }} />
                    <span className="min-w-0 flex-1 truncate">{option.profile.name}</span>
                    {option.profile.id === suggestion?.id && <span className="text-xs text-muted-foreground">Sounds similar</span>}
                    {option.profile.id === voice.profileId && <Check className="size-4" />}
                  </>}
            </button>
          ))}
        </div>
        {voice.profileId && (
          <div className="border-t p-1">
            <button type="button" disabled={busy} onClick={() => void run(() => assign(null))} className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-selected">
              <UserRoundX className="size-4 text-muted-foreground" />Remove name from this voice
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
