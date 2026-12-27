import { useEffect, useRef } from "react"
import { Keyboard } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { isTypingTarget } from "@/lib/keyboard"

/** Handlers by `event.key`, lower-cased. Shift is part of the name: "shift+arrowleft". */
export type ShortcutMap = Record<string, () => void>

export function useShortcuts(shortcuts: ShortcutMap): void {
  const latest = useRef(shortcuts)
  latest.current = shortcuts
  useEffect(() => {
    // Set while the focused control was reached with the mouse. :focus-visible cannot tell: any key press turns it on.
    let clicked = false
    const point = (): void => { clicked = true }
    const handle = (event: KeyboardEvent): void => {
      if (event.key === "Tab") clicked = false
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return
      const target = event.target as HTMLElement
      // A focused button keeps Space and Enter, except where playing is what people expect: in the transcript, or after a click.
      const plays = event.key === " " && (clicked || target.closest("[data-playback-keys]") !== null)
      if ((event.key === " " || event.key === "Enter") && !plays && target.closest("button, [role='tab'], a")) return
      if (event.key.startsWith("Arrow") && target.closest("[role='tab'], [role='slider']")) return
      const key = event.key === " " ? "space" : event.key.toLocaleLowerCase()
      const action = latest.current[event.shiftKey && key.length > 1 ? `shift+${key}` : key]
      if (!action) return
      event.preventDefault()
      action()
    }
    // A menu's button opens it again on Space, before the listener above hears of it.
    const handleMenuButton = (event: KeyboardEvent): void => {
      if (event.key !== " " || !clicked || !(event.target as HTMLElement).closest("[aria-haspopup='menu']")) return
      event.stopPropagation()
      handle(event)
    }
    window.addEventListener("pointerdown", point, true)
    window.addEventListener("keydown", handleMenuButton, true)
    window.addEventListener("keydown", handle)
    return () => {
      window.removeEventListener("pointerdown", point, true)
      window.removeEventListener("keydown", handleMenuButton, true)
      window.removeEventListener("keydown", handle)
    }
  }, [])
}

const help: Array<[string, string]> = [
  ["Space or K", "Play or pause"],
  ["J  L", "Back or forward 10 seconds"],
  ["←  →", "Back or forward 5 seconds"],
  ["Shift ←  →", "Back or forward 1 second"],
  [",  .", "One frame back or forward"],
  ["N  P", "Next or previous match"],
  ["C", "Start a clip here"],
  ["I  O", "Set the clip’s start or end"],
  ["Enter", "Preview the clip"],
  ["M  F", "Mute, full screen"],
  ["Esc", "Discard the clip, then go back"]
]

export function ShortcutHelp({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }): React.JSX.Element {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild><Button variant="ghost" size="icon" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts"><Keyboard /></Button></PopoverTrigger>
      <PopoverContent align="end" className="w-80" aria-label="Keyboard shortcuts">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5">
          {help.map(([keys, label]) => (
            <div key={keys} className="contents">
              <dt className="flex justify-end gap-1">{keys.split("  ").map((key) => <Kbd key={key} className="whitespace-nowrap">{key}</Kbd>)}</dt>
              <dd>{label}</dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  )
}
