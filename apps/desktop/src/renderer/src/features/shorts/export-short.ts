import { create } from "zustand"
import { useApp } from "@/state/app-store"
import { fitCaptions } from "./short-form-canvas"

/** Ids of drafts being exported. An export runs in the main process and outlasts any screen. */
export const useExports = create<{ running: string[] }>()(() => ({ running: [] }))

export async function exportShort(id: string): Promise<void> {
  const { drafts, attempt, notify, markDraftExported } = useApp.getState()
  const project = drafts.find((draft) => draft.id === id)?.project
  if (!project || useExports.getState().running.includes(id)) return
  useExports.setState(({ running }) => ({ running: [...running, id] }))
  const result = await attempt("The short wasn’t exported", () => window.vodSearch.shortForm.export(fitCaptions(project)))
  useExports.setState(({ running }) => ({ running: running.filter((item) => item !== id) }))
  const path = result?.path
  if (!path) return
  // Edits made while it was exporting are not in the file.
  if (useApp.getState().drafts.find((draft) => draft.id === id)?.project === project) markDraftExported(id, path)
  notify({
    tone: "success",
    title: "Short exported",
    detail: path.split(/[\\/]/).at(-1)!,
    action: { label: "Show in folder", run: () => showExport(path) }
  })
}

export function showExport(path: string): void {
  void useApp.getState().attempt("The short couldn’t be shown", () => window.vodSearch.clips.revealFile(path))
}
