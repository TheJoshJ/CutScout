import { useCallback, useEffect, useRef } from "react"
import type { ShortFormProject } from "@vod-search/contracts"
import type { ShortDraft } from "@/app-types"
import { isTypingTarget } from "@/lib/keyboard"
import { useApp } from "@/state/app-store"

/** Changes of the same kind that follow each other this quickly are undone together. */
const sameEditMs = 1_000
const maxSteps = 100

export type EditShort = (kind: string, change: (project: ShortFormProject) => Partial<ShortFormProject>) => void

/** Saves every change to the draft as it happens, and can take them back. */
export function useDraftHistory({ id }: ShortDraft): { edit: EditShort; undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean } {
  const past = useRef<ShortFormProject[]>([])
  const future = useRef<ShortFormProject[]>([])
  const last = useRef({ kind: "", at: 0 })

  const save = useCallback((next: ShortFormProject) => useApp.getState().updateDraft(id, next), [id])
  const current = useCallback(() => useApp.getState().drafts.find((draft) => draft.id === id)?.project, [id])

  const edit = useCallback<EditShort>((kind, change) => {
    const project = current()
    if (!project) return
    const now = Date.now()
    if (last.current.kind !== kind || now - last.current.at > sameEditMs) past.current = [...past.current, project].slice(-maxSteps)
    last.current = { kind, at: now }
    future.current = []
    save({ ...project, ...change(project) })
  }, [current, save])

  const step = useCallback((from: React.RefObject<ShortFormProject[]>, to: React.RefObject<ShortFormProject[]>) => {
    const project = current()
    const next = from.current.at(-1)
    if (!project || !next) return
    from.current = from.current.slice(0, -1)
    to.current = [...to.current, project]
    last.current = { kind: "", at: 0 }
    save(next)
  }, [current, save])
  const undo = useCallback(() => step(past, future), [step])
  const redo = useCallback(() => step(future, past), [step])

  useEffect(() => {
    const handle = (event: KeyboardEvent): void => {
      // A color field has no text to undo, and keeps focus after a color was picked.
      const typing = isTypingTarget(event.target) && !(event.target instanceof HTMLInputElement && event.target.type === "color")
      if (!event.ctrlKey || event.altKey || typing) return
      const key = event.key.toLocaleLowerCase()
      const action = key === "y" || (key === "z" && event.shiftKey) ? redo : key === "z" ? undo : null
      if (!action) return
      event.preventDefault()
      action()
    }
    // Two drags are two edits, however quickly they follow each other.
    const endEdit = (): void => { last.current = { kind: "", at: 0 } }
    window.addEventListener("keydown", handle)
    window.addEventListener("pointerdown", endEdit, true)
    return () => {
      window.removeEventListener("keydown", handle)
      window.removeEventListener("pointerdown", endEdit, true)
    }
  }, [undo, redo])

  return { edit, undo, redo, canUndo: past.current.length > 0, canRedo: future.current.length > 0 }
}
