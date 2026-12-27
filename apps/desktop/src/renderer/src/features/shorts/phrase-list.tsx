import { memo, useCallback, useEffect, useMemo, useRef } from "react"
import { RotateCw, X } from "lucide-react"
import type { ShortFormCaptionCue, ShortFormProject } from "@vod-search/contracts"
import { EmptyState } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Tooltip } from "@/components/ui/tooltip"
import { useClock, type Player } from "@/features/review/use-player"
import { formatTimestamp } from "@/lib/format"
import { cn } from "@/lib/utils"
import { captionAt } from "./short-form-canvas"
import type { EditShort } from "./use-draft-history"

/** The captions of the short, one phrase per row. */
export function PhraseList({ project, player, onSeek, edit, onRebuild }: {
  project: ShortFormProject
  player: Player
  onSeek: (ms: number) => void
  edit: EditShort
  onRebuild: () => void
}): React.JSX.Element {
  const { captions, startMs, endMs } = project
  const list = useRef<HTMLOListElement>(null)
  const phrases = useMemo(() => captions.filter((cue) => cue.endMs > startMs && cue.startMs < endMs), [captions, startMs, endMs])
  const activeId = useClock(player, (ms) => captionAt(project, ms)?.id)

  useEffect(() => {
    if (activeId && player.playing) list.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" })
  }, [activeId, player.playing])

  const show = useCallback((cue: ShortFormCaptionCue) => {
    player.pause()
    onSeek(Math.max(cue.startMs, startMs))
  }, [player.pause, onSeek, startMs])
  const change = useCallback((id: string, text: string) => edit(`phrase-${id}`, (current) => ({
    captions: current.captions.map((cue) => cue.id === id ? { ...cue, text } : cue)
  })), [edit])
  const remove = useCallback((id: string) => edit(`remove-${id}`, (current) => ({
    captions: current.captions.filter((cue) => cue.id !== id)
  })), [edit])

  return (
    <section aria-label="Phrases" className="flex min-h-0 flex-col border-l">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b pr-2 pl-4">
        <h2 className="text-base">Phrases</h2>
        <span className="timecode text-muted-foreground">{phrases.length}</span>
        <Tooltip label="Start over from the transcript">
          <Button variant="ghost" size="sm" className="ml-auto" onClick={onRebuild}><RotateCw />Rebuild</Button>
        </Tooltip>
      </header>
      {phrases.length === 0
        ? <EmptyState title="No phrases here">Nothing in the transcript falls inside this short. If the recording is still being transcribed, choose Rebuild when it’s done.</EmptyState>
        : (
          <ol ref={list} className="min-h-0 flex-1 overflow-y-auto p-2">
            {phrases.map((cue) => <Phrase key={cue.id} cue={cue} offsetMs={startMs} active={cue.id === activeId} onShow={show} onChange={change} onRemove={remove} />)}
          </ol>
        )}
    </section>
  )
}

const Phrase = memo(function Phrase({ cue, offsetMs, active, onShow, onChange, onRemove }: {
  cue: ShortFormCaptionCue
  offsetMs: number
  active: boolean
  onShow: (cue: ShortFormCaptionCue) => void
  onChange: (id: string, text: string) => void
  onRemove: (id: string) => void
}): React.JSX.Element {
  const time = formatTimestamp(Math.max(0, cue.startMs - offsetMs))
  return (
    <li aria-current={active || undefined} className={cn("group flex items-start gap-1 rounded-md pr-1 hover:bg-hover focus-within:bg-hover", active && "bg-selected hover:bg-selected focus-within:bg-selected")}>
      <button type="button" aria-label={`Go to ${time}`} onClick={() => onShow(cue)} className="timecode h-8 w-11 shrink-0 rounded-md text-xs text-muted-foreground hover:text-foreground">{time}</button>
      <textarea
        rows={1}
        maxLength={240}
        value={cue.text}
        aria-label={`Caption at ${time}`}
        onFocus={() => { if (!active) onShow(cue) }}
        onChange={(event) => onChange(cue.id, event.target.value)}
        onBlur={() => { if (!cue.text.trim()) onRemove(cue.id) }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== "Escape") return
          event.preventDefault()
          const next = event.key === "Enter" ? event.currentTarget.closest("li")?.nextElementSibling?.querySelector("textarea") : null
          if (next) next.focus()
          else event.currentTarget.blur()
        }}
        className="min-h-8 min-w-0 flex-1 resize-none rounded-md bg-transparent px-1.5 py-1.5 field-sizing-content focus-visible:outline-1 focus-visible:-outline-offset-1"
      />
      <Tooltip label="Remove phrase">
        <Button variant="ghost" size="icon-sm" aria-label={`Remove “${cue.text}”`} onClick={() => onRemove(cue.id)} className="mt-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"><X /></Button>
      </Tooltip>
    </li>
  )
})
