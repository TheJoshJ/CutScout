import type { EnrichmentModel, EnrichmentSettings, EnrichmentStatus } from "@vod-search/contracts"
import { create } from "zustand"
import { errorMessage } from "@/lib/errors"
import { useApp } from "@/state/app-store"

export type ConnectionTest = { state: "running" } | { state: "passed" } | { state: "failed"; message: string }

interface SummaryStore {
  /** Null until loaded. */
  saved: EnrichmentSettings | null
  /** Choices that are not in use yet. They live here so that leaving Settings to sign in keeps them. */
  draft: EnrichmentSettings | null
  saving: boolean
  status: EnrichmentStatus | null
  /** Models OpenCode offers. Null until it has answered. */
  models: EnrichmentModel[] | null
  loadingModels: boolean
  modelsError: string | null
  test: ConnectionTest | null

  load(): Promise<void>
  refreshStatus(): Promise<void>
  edit(draft: EnrichmentSettings | null): void
  save(settings: EnrichmentSettings): Promise<void>
  loadModels(): Promise<void>
  runTest(settings: EnrichmentSettings): Promise<void>
}

export const useSummaries = create<SummaryStore>()((set, get) => ({
  saved: null,
  draft: null,
  saving: false,
  status: null,
  models: null,
  loadingModels: false,
  modelsError: null,
  test: null,

  load: async () => {
    const saved = await useApp.getState().attempt("Summary settings couldn’t be loaded", () => window.vodSearch.enrichment.getSettings())
    if (saved) set({ saved })
    await get().refreshStatus()
  },
  refreshStatus: async () => {
    // Runs on a timer, so a failed read keeps the last answer instead of raising a toast.
    const status = await window.vodSearch.enrichment.status().catch(() => null)
    if (status) set({ status })
  },
  edit: (draft) => set({ draft, test: null }),
  save: async (settings) => {
    set({ saving: true })
    const saved = await useApp.getState().attempt("Summary settings weren’t saved", () => window.vodSearch.enrichment.setSettings(settings))
    set(saved ? { saving: false, saved, draft: null, status: null } : { saving: false })
    if (saved) await get().refreshStatus()
  },
  loadModels: async () => {
    if (get().loadingModels) return
    set({ loadingModels: true, modelsError: null })
    try {
      set({ models: await window.vodSearch.enrichment.models() })
    } catch (reason) {
      set({ models: null, modelsError: errorMessage(reason) })
    } finally {
      set({ loadingModels: false })
    }
  },
  runTest: async (settings) => {
    const running: ConnectionTest = { state: "running" }
    set({ test: running })
    const result = await window.vodSearch.enrichment.test(settings).then(
      (): ConnectionTest => ({ state: "passed" }),
      (reason: unknown): ConnectionTest => ({ state: "failed", message: errorMessage(reason) })
    )
    if (get().test !== running) return
    set({ test: result })
    const { view, settingsSection, notify } = useApp.getState()
    if (view === "settings" && settingsSection === "summaries") return
    if (result.state === "failed") notify({ tone: "error", title: "The connection test failed", detail: result.message })
    else notify({ tone: "success", title: "The summary connection works" })
  }
}))
