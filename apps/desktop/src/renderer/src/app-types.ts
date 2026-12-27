import type { SearchHit, SearchMode, ShortFormProject } from "@vod-search/contracts"

export type AppView = "library" | "shorts" | "speakers" | "activity" | "settings"
export type ThemeChoice = "system" | "light" | "dark"
export type SettingsSection = "folders" | "components" | "processing" | "summaries" | "exports" | "appearance"

export interface SearchFilters {
  mode: SearchMode
  mediaId: string | null
  dateFrom: string
  dateTo: string
}

export interface SearchState extends SearchFilters {
  /** Text in the search field. */
  query: string
  /** Query the current results belong to. Null while browsing the library. */
  submitted: string | null
  hits: SearchHit[]
  /** How many passages were searched. */
  passages: number
  searching: boolean
  /** Why the last search did not finish. */
  error: string | null
}

export const allVideos = { dateFrom: "", dateTo: "", mediaId: null }
export const defaultFilters: SearchFilters = { mode: "hybrid", ...allVideos }

/** A video open in the review workspace. */
export interface OpenVideo {
  mediaId: string
  title: string
  initialMs?: number
  /** Search hits in this video, shown as marks. */
  markers?: SearchHit[]
  query?: string
}

export interface ShortDraft {
  id: string
  project: ShortFormProject
  updatedAtMs: number
  exportedPath: string | null
}

export interface Toast {
  id: number
  tone: "success" | "error" | "info"
  title: string
  detail?: string
  action?: { label: string; run: () => void }
}
