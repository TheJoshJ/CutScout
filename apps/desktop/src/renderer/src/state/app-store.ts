import {
  defaultProcessingSchedule,
  type AppInfo,
  type CodexStatus,
  type Job,
  type LibraryStats,
  type MediaAsset,
  type ModelInstallation,
  type ProcessingSchedule,
  type ProcessingState,
  type ShortFormProject,
  type SourceFolder,
  type SpeakerReviewQueue
} from "@vod-search/contracts"
import { create } from "zustand"
import { defaultFilters, type AppView, type OpenVideo, type SearchFilters, type SearchState, type SettingsSection, type ShortDraft, type ThemeChoice, type Toast } from "@/app-types"
import { errorMessage } from "@/lib/errors"
import { dateRange } from "@/lib/format"
import { groupPipelines, type MediaPipeline } from "@/lib/pipeline"
import { loadDrafts, saveDrafts } from "./drafts"

export interface AppStore {
  /** False until the first library load finishes, so empty states never flash. */
  loaded: boolean
  info: AppInfo | null
  view: AppView
  settingsSection: SettingsSection
  folders: SourceFolder[]
  media: MediaAsset[]
  mediaById: Map<string, MediaAsset>
  jobs: Job[]
  pipelines: MediaPipeline[]
  pipelineByMedia: Map<string, MediaPipeline>
  models: ModelInstallation[]
  /** Keep setup choices when moving between the library and search results. */
  skippedDownloads: string[]
  codex: CodexStatus
  stats: LibraryStats
  processing: ProcessingState
  schedule: ProcessingSchedule
  speakerQueue: SpeakerReviewQueue
  openedVideo: OpenVideo | null
  search: SearchState
  drafts: ShortDraft[]
  openDraftId: string | null
  theme: ThemeChoice
  toasts: Toast[]

  setView(view: AppView): void
  openSettings(section: SettingsSection): void
  /** Remembers what opened the video, so that closing it puts focus back there. */
  openVideo(video: OpenVideo, opener?: Element | null): void
  closeVideo(): void
  setTheme(theme: ThemeChoice): void
  notify(toast: Omit<Toast, "id">): void
  dismissToast(id: number): void
  /** Runs an action and shows a toast if it fails. Resolves to undefined on failure. */
  attempt<T>(title: string, action: () => Promise<T>): Promise<T | undefined>
  setQuery(query: string): void
  runSearch(): Promise<void>
  /** Runs the shown search again without leaving the page someone is on. */
  repeatSearch(): Promise<void>
  setFilters(filters: Partial<SearchFilters>): void
  clearSearch(): void
  /** Adds a folder. Opens the system folder picker when no path is given. */
  addFolder(path?: string): Promise<void>
  downloadModel(modelId: string): Promise<void>
  selectDownload(modelId: string, selected: boolean): void
  setSchedule(schedule: ProcessingSchedule): Promise<void>
  createDraft(project: ShortFormProject): void
  openDraft(id: string | null): void
  updateDraft(id: string, project: ShortFormProject): void
  markDraftExported(id: string, path: string): void
  deleteDraft(id: string): void
  refreshLibrary(): Promise<void>
  refreshJobs(): Promise<void>
  refreshModels(): Promise<void>
  refreshCodex(): Promise<void>
  refreshSpeakers(): Promise<void>
}

const emptyStats: LibraryStats = {
  sourceFolders: 0, totalMedia: 0, availableMedia: 0, missingMedia: 0, totalDurationMs: 0,
  searchableChunks: 0, queuedJobs: 0, runningJobs: 0, failedJobs: 0
}

const themeKey = "cutscout-theme"
let nextToastId = 1
let videoOpener: Element | null = null
let searchRequest = 0
let draftSaveTimer: ReturnType<typeof setTimeout> | undefined

export const useApp = create<AppStore>()((set, get) => {
  function updateDrafts(change: (drafts: ShortDraft[]) => ShortDraft[]): void {
    set((state) => ({ drafts: change(state.drafts) }))
    clearTimeout(draftSaveTimer)
    draftSaveTimer = setTimeout(() => {
      if (!saveDrafts(get().drafts)) get().notify({ tone: "error", title: "Your latest changes to shorts aren’t saved", detail: "There’s no room for more drafts. Delete some you no longer need." })
    }, 400)
  }

  async function findHits(): Promise<void> {
    const { submitted, mode, dateFrom, dateTo, mediaId } = get().search
    if (submitted === null) return
    const request = ++searchRequest
    // The results page says when a search fails, so this needs no message.
    const result = await window.vodSearch.search.query({
      query: submitted, mode, ...dateRange(dateFrom, dateTo), mediaIds: mediaId ? [mediaId] : [], includeMissing: false, limit: 100
    }).then(
      ({ hits, indexedChunkCount }) => ({ hits, passages: indexedChunkCount, error: null }),
      (reason: unknown) => ({ hits: [], error: errorMessage(reason).split("\n")[0]! })
    )
    if (request !== searchRequest) return
    set((state) => ({ search: { ...state.search, ...result, searching: false } }))
  }

  return {
    loaded: false,
    info: null,
    view: "library",
    settingsSection: "folders",
    folders: [],
    media: [],
    mediaById: new Map(),
    jobs: [],
    pipelines: [],
    pipelineByMedia: new Map(),
    models: [],
    skippedDownloads: [],
    codex: { state: "checking", installed: false, authenticated: false, version: null, managed: false, error: null },
    stats: emptyStats,
    processing: { paused: false, reason: null },
    schedule: defaultProcessingSchedule,
    speakerQueue: { items: [], profiles: [] },
    openedVideo: null,
    search: { ...defaultFilters, query: "", submitted: null, hits: [], passages: 0, searching: false, error: null },
    drafts: loadDrafts(),
    openDraftId: null,
    theme: loadTheme(),
    toasts: [],

    setView: (view) => {
      // Library, pressed while its search results show, goes back to all videos.
      if (view === "library" && get().view === "library" && !get().openedVideo) get().clearSearch()
      set({ view, openedVideo: null })
    },
    openSettings: (settingsSection) => set({ view: "settings", settingsSection, openedVideo: null }),
    openVideo: (openedVideo, opener = document.activeElement) => {
      videoOpener = opener
      set({ openedVideo })
    },
    closeVideo: () => {
      const opener = videoOpener
      videoOpener = null
      set({ openedVideo: null })
      // The screen behind the video is hidden until the next render. It keeps its own scroll position.
      requestAnimationFrame(() => { if (!get().openedVideo && opener instanceof HTMLElement && opener.checkVisibility()) opener.focus({ preventScroll: true }) })
    },

    setTheme: (theme) => {
      localStorage.setItem(themeKey, theme)
      set({ theme })
    },

    notify: (toast) => {
      const id = nextToastId++
      set((state) => ({ toasts: [...state.toasts.filter((item) => item.title !== toast.title || item.detail !== toast.detail), { ...toast, id }].slice(-4) }))
    },
    dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
    attempt: async (title, action) => {
      try {
        return await action()
      } catch (reason) {
        get().notify({ tone: "error", title, detail: errorMessage(reason).split("\n")[0]! })
        return undefined
      }
    },

    setQuery: (query) => set((state) => ({ search: { ...state.search, query } })),
    setFilters: (filters) => {
      const before = get().search
      const search = { ...before, ...filters }
      // Typing a date changes the field several times before the dates themselves change.
      const same = search.mode === before.mode && search.mediaId === before.mediaId
        && JSON.stringify(dateRange(search.dateFrom, search.dateTo)) === JSON.stringify(dateRange(before.dateFrom, before.dateTo))
      // The picker is also available while reviewing a video or typing the next
      // query. Update the results behind it without submitting unfinished text.
      const refresh = search.submitted !== null && !same
      set({ search: refresh ? { ...search, searching: true, error: null, hits: [] } : search })
      if (refresh) void findHits()
    },
    clearSearch: () => {
      searchRequest += 1
      set({ search: { ...defaultFilters, query: "", submitted: null, hits: [], passages: 0, searching: false, error: null } })
    },
    runSearch: async () => {
      const text = get().search.query.trim()
      if (!text) { get().clearSearch(); return }
      set((state) => ({ view: "library", openedVideo: null, search: { ...state.search, submitted: text, searching: true, error: null, hits: [] } }))
      await findHits()
    },
    repeatSearch: findHits,

    addFolder: async (path) => {
      await get().attempt("That folder couldn’t be added", async () => {
        const chosen = path ?? await window.vodSearch.library.selectFolder()
        if (!chosen) return
        await window.vodSearch.library.addFolder(chosen)
        await get().refreshLibrary()
        // Settings lists the new folder itself, and people often add several there.
        if (get().view !== "settings") {
          get().clearSearch()
          set({ view: "library", openedVideo: null })
        }
      })
    },
    selectDownload: (modelId, selected) => set(({ skippedDownloads }) => ({
      skippedDownloads: selected ? skippedDownloads.filter((id) => id !== modelId) : [...skippedDownloads, modelId]
    })),
    downloadModel: async (modelId) => {
      await get().attempt("The download stopped", () => window.vodSearch.models.download(modelId))
      await get().attempt("Component status couldn’t be loaded", get().refreshModels)
    },
    setSchedule: async (schedule) => {
      const previous = get().schedule
      set({ schedule })
      const saved = await get().attempt("The schedule wasn’t saved", () => window.vodSearch.jobs.setProcessingSchedule(schedule))
      set({ schedule: saved ?? previous })
    },

    createDraft: (project) => {
      const id = crypto.randomUUID()
      updateDrafts((drafts) => [{ id, project, updatedAtMs: Date.now(), exportedPath: null }, ...drafts])
      set({ openDraftId: id, view: "shorts", openedVideo: null })
    },
    openDraft: (openDraftId) => set({ openDraftId, view: "shorts", openedVideo: null }),
    updateDraft: (id, project) => updateDrafts((drafts) => drafts.map((draft) =>
      draft.id === id ? { ...draft, project, updatedAtMs: Date.now(), exportedPath: null } : draft)),
    markDraftExported: (id, exportedPath) => updateDrafts((drafts) => drafts.map((draft) =>
      draft.id === id ? { ...draft, exportedPath } : draft)),
    deleteDraft: (id) => {
      updateDrafts((drafts) => drafts.filter((draft) => draft.id !== id))
      if (get().openDraftId === id) set({ openDraftId: null })
    },

    refreshLibrary: async () => {
      const [folders, media, stats] = await Promise.all([
        window.vodSearch.library.listFolders(), listAllMedia(), window.vodSearch.library.stats()
      ])
      set({ folders, media, mediaById: new Map(media.map((item) => [item.id, item])), stats, loaded: true })
    },
    refreshJobs: async () => {
      const [jobs, stats, processing] = await Promise.all([
        window.vodSearch.jobs.list(), window.vodSearch.library.stats(), window.vodSearch.jobs.getProcessingState()
      ])
      const pipelines = groupPipelines(jobs, get().pipelines)
      set({
        jobs, stats, processing, pipelines,
        pipelineByMedia: new Map(pipelines.flatMap((pipeline) => pipeline.mediaId ? [[pipeline.mediaId, pipeline]] : []))
      })
    },
    refreshModels: async () => set({ models: await window.vodSearch.models.list() }),
    refreshCodex: async () => set({ codex: await window.vodSearch.codex.status() }),
    refreshSpeakers: async () => set({ speakerQueue: await window.vodSearch.speakers.reviewQueue() })
  }
})

/** Loads everything once and keeps it current. Returns a cleanup function. */
export function connectApp(): () => void {
  const { attempt, refreshLibrary, refreshJobs, refreshModels, refreshCodex, refreshSpeakers } = useApp.getState()
  const library = coalesce(() => attempt("The library couldn’t be loaded", () => Promise.all([refreshLibrary(), refreshSpeakers()])), 300)
  const jobs = coalesce(() => attempt("Activity couldn’t be loaded", refreshJobs), 300)
  const models = coalesce(() => attempt("Component status couldn’t be loaded", refreshModels), 200)
  const codex = coalesce(() => attempt("Codex status couldn’t be loaded", refreshCodex), 200)
  for (const refresh of [library, jobs, models, codex]) refresh()
  void window.vodSearch.app.info().then((info) => useApp.setState({ info }), () => undefined)
  void window.vodSearch.jobs.getProcessingSchedule().then((schedule) => useApp.setState({ schedule }), () => undefined)
  const { events } = window.vodSearch
  const stop = [events.onLibraryChanged(library), events.onJobsChanged(jobs), events.onModelsChanged(models), events.onCodexChanged(codex)]
  const flushDrafts = (): void => { saveDrafts(useApp.getState().drafts) }
  window.addEventListener("beforeunload", flushDrafts)
  return () => {
    for (const unsubscribe of stop) unsubscribe()
    window.removeEventListener("beforeunload", flushDrafts)
  }
}

/**
 * Background work can report many changes a second. This runs the first one at
 * once, never overlaps itself, and folds the rest into one follow-up.
 */
export function coalesce(task: () => Promise<unknown>, gapMs: number): () => void {
  let busy = false
  let again = false
  const run = (): void => {
    if (busy) { again = true; return }
    busy = true
    void task().finally(() => setTimeout(() => {
      busy = false
      if (again) { again = false; run() }
    }, gapMs))
  }
  return run
}

function loadTheme(): ThemeChoice {
  const saved = localStorage.getItem(themeKey) ?? localStorage.getItem("vod-search-theme")
  return saved === "light" || saved === "dark" ? saved : "system"
}

async function listAllMedia(): Promise<MediaAsset[]> {
  const result: MediaAsset[] = []
  const batchSize = 500
  for (let offset = 0; ; offset += batchSize) {
    const batch = await window.vodSearch.library.listMedia({ offset, limit: batchSize })
    result.push(...batch)
    if (batch.length < batchSize) return result
  }
}
