import { z } from "zod"
import {
  codexStatusSchema,
  jobSchema,
  libraryStatsSchema,
  mediaAssetSchema,
  mediaDetailSchema,
  modelInstallationSchema,
  resourceModeSchema,
  speakerEngineStatusSchema,
  speakerProfileSchema,
  speakerReviewQueueSchema,
  sourceFolderSchema
} from "./domain.js"
import { searchRequestSchema, searchResponseSchema } from "./search.js"
import { processingScheduleSchema } from "./schedule.js"
import { shortFormExportResponseSchema, shortFormProjectSchema } from "./short-form.js"
import type { EnrichmentModel, EnrichmentSettings, EnrichmentStatus } from "./enrichment.js"

export const ipcChannels = {
  appInfo: "app:info",
  appSetTheme: "app:set-theme",
  enrichmentGetSettings: "enrichment:get-settings",
  enrichmentSetSettings: "enrichment:set-settings",
  enrichmentModels: "enrichment:models",
  enrichmentOpenSetup: "enrichment:open-setup",
  enrichmentStatus: "enrichment:status",
  enrichmentTest: "enrichment:test",
  librarySelectFolder: "library:select-folder",
  libraryAddFolder: "library:add-folder",
  libraryImportCaptions: "library:import-captions",
  libraryListFolders: "library:list-folders",
  libraryListMedia: "library:list-media",
  libraryStats: "library:stats",
  librarySetFolderSharing: "library:set-folder-sharing",
  libraryRescanFolder: "library:rescan-folder",
  libraryRevealFolder: "library:reveal-folder",
  libraryRemoveFolder: "library:remove-folder",
  clipsGetOutputFolder: "clips:get-output-folder",
  clipsSelectOutputFolder: "clips:select-output-folder",
  clipsRevealOutputFolder: "clips:reveal-output-folder",
  clipsRevealFile: "clips:reveal-file",
  searchQuery: "search:query",
  shortFormExport: "short-form:export",
  jobsList: "jobs:list",
  jobsRetry: "jobs:retry",
  jobsPauseAll: "jobs:pause-all",
  jobsResumeAll: "jobs:resume-all",
  jobsGetProcessingState: "jobs:get-processing-state",
  jobsGetResourceMode: "jobs:get-resource-mode",
  jobsSetResourceMode: "jobs:set-resource-mode",
  jobsGetProcessingSchedule: "jobs:get-processing-schedule",
  jobsSetProcessingSchedule: "jobs:set-processing-schedule",
  modelsList: "models:list",
  modelsDownload: "models:download",
  modelsCancelDownload: "models:cancel-download",
  codexStatus: "codex:status",
  codexInstall: "codex:install",
  codexLogin: "codex:login",
  codexCancelLogin: "codex:cancel-login",
  mediaPlaybackSource: "media:playback-source",
  mediaDetail: "media:detail",
  mediaRevealInExplorer: "media:reveal-in-explorer",
  mediaOpenExternal: "media:open-external",
  mediaOpenExternalAt: "media:open-external-at",
  mediaExportClip: "media:export-clip",
  speakersStatus: "speakers:status",
  speakersReviewQueue: "speakers:review-queue",
  speakersCreateProfile: "speakers:create-profile",
  speakersAssignProfile: "speakers:assign-profile",
  speakersRenameProfile: "speakers:rename-profile",
  eventLibraryChanged: "event:library-changed",
  eventJobsChanged: "event:jobs-changed",
  eventModelsChanged: "event:models-changed",
  eventCodexChanged: "event:codex-changed",
  eventWindowHidden: "event:window-hidden"
} as const

export const appThemeSchema = z.enum(["light", "dark"])
export type AppTheme = z.infer<typeof appThemeSchema>
export const appInfoSchema = z.object({
  version: z.string(),
  indexPath: z.string(),
  legacyCaptions: z.number().int().nonnegative().optional(),
  /** Path of an index that a different build created and this one left alone. */
  skippedIndexPath: z.string().nullable()
})
export type AppInfo = z.infer<typeof appInfoSchema>
export const processingStateSchema = z.object({
  paused: z.boolean(),
  reason: z.enum(["manual", "battery"]).nullable()
})
export type ProcessingState = z.infer<typeof processingStateSchema>

export const addFolderRequestSchema = z.object({
  path: z.string().min(1),
  publishSharedMetadata: z.boolean().default(false)
})
export const setFolderSharingRequestSchema = z.object({
  folderId: z.string().uuid(),
  publishSharedMetadata: z.boolean()
})
export const sourceFolderRequestSchema = z.object({ folderId: z.string().min(1) })
export const clipOutputFolderSchema = z.string().min(1).nullable()
export const setClipOutputFolderRequestSchema = z.object({ path: z.string().min(1) })
export const listMediaRequestSchema = z.object({
  sourceFolderId: z.string().optional(),
  offset: z.number().int().nonnegative().default(0),
  limit: z.number().int().min(1).max(500).default(100)
})
export const mediaPlaybackRequestSchema = z.object({ mediaId: z.string().min(1) })
export const mediaExternalOpenRequestSchema = z.object({
  mediaId: z.string().min(1),
  startMs: z.number().int().nonnegative().optional()
})
export const mediaExternalOpenResponseSchema = z.object({
  mode: z.enum(["default-player", "timestamp-player", "generated-clip"]),
  playerName: z.string().nullable()
})
export const mediaExportClipRequestSchema = z.object({
  mediaId: z.string().min(1),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive()
}).refine((input) => input.endMs > input.startMs && input.endMs - input.startMs <= 30 * 60_000, {
  message: "Clip duration must be between one millisecond and 30 minutes",
  path: ["endMs"]
})
export const mediaExportClipResponseSchema = z.object({ path: z.string().nullable() })
export const speakerCreateProfileRequestSchema = z.object({
  mediaSpeakerId: z.number().int().positive(),
  name: z.string().trim().min(1).max(80)
})
export const speakerAssignProfileRequestSchema = z.object({
  mediaSpeakerId: z.number().int().positive(),
  profileId: z.string().uuid().nullable()
})
export const speakerRenameProfileRequestSchema = z.object({
  profileId: z.string().uuid(),
  name: z.string().trim().min(1).max(80)
})
export const retryJobRequestSchema = z.object({ jobId: z.string().uuid() })
export const mediaPlaybackResponseSchema = z.object({
  url: z.string(),
  available: z.boolean()
})

export interface VodSearchApi {
  app: {
    info(): Promise<AppInfo>
    /** Keeps the native window controls in step with the interface theme. */
    setTheme(theme: AppTheme): Promise<void>
    /** Absolute path of a file or folder dropped on the window. */
    pathForFile(file: unknown): string
  }
  enrichment: {
    getSettings(): Promise<EnrichmentSettings>
    setSettings(settings: EnrichmentSettings): Promise<EnrichmentSettings>
    models(): Promise<EnrichmentModel[]>
    openSetup(): Promise<void>
    status(): Promise<EnrichmentStatus>
    test(settings: EnrichmentSettings): Promise<void>
  }
  library: {
    selectFolder(): Promise<string | null>
    importCaptions(): Promise<number>
    addFolder(path: string, publishSharedMetadata?: boolean): Promise<z.infer<typeof sourceFolderSchema>>
    listFolders(): Promise<Array<z.infer<typeof sourceFolderSchema>>>
    listMedia(input?: z.input<typeof listMediaRequestSchema>): Promise<Array<z.infer<typeof mediaAssetSchema>>>
    stats(): Promise<z.infer<typeof libraryStatsSchema>>
    setFolderSharing(folderId: string, publishSharedMetadata: boolean): Promise<z.infer<typeof sourceFolderSchema>>
    rescanFolder(folderId: string): Promise<void>
    revealFolder(folderId: string): Promise<void>
    removeFolder(folderId: string): Promise<void>
  }
  clips: {
    getOutputFolder(): Promise<z.infer<typeof clipOutputFolderSchema>>
    selectOutputFolder(): Promise<z.infer<typeof clipOutputFolderSchema>>
    revealOutputFolder(): Promise<void>
    /** Shows a finished export in Explorer. */
    revealFile(path: string): Promise<void>
  }
  search: {
    query(input: z.input<typeof searchRequestSchema>): Promise<z.infer<typeof searchResponseSchema>>
  }
  shortForm: {
    export(project: z.input<typeof shortFormProjectSchema>): Promise<z.infer<typeof shortFormExportResponseSchema>>
  }
  jobs: {
    list(): Promise<Array<z.infer<typeof jobSchema>>>
    retry(jobId: string): Promise<void>
    pauseAll(): Promise<void>
    resumeAll(): Promise<void>
    getProcessingState(): Promise<ProcessingState>
    getResourceMode(): Promise<z.infer<typeof resourceModeSchema>>
    setResourceMode(mode: z.infer<typeof resourceModeSchema>): Promise<void>
    getProcessingSchedule(): Promise<z.infer<typeof processingScheduleSchema>>
    setProcessingSchedule(schedule: z.infer<typeof processingScheduleSchema>): Promise<z.infer<typeof processingScheduleSchema>>
  }
  models: {
    list(): Promise<Array<z.infer<typeof modelInstallationSchema>>>
    download(modelId: string): Promise<void>
    cancelDownload(modelId: string): Promise<void>
  }
  codex: {
    status(): Promise<z.infer<typeof codexStatusSchema>>
    install(): Promise<z.infer<typeof codexStatusSchema>>
    login(): Promise<z.infer<typeof codexStatusSchema>>
    /** Stops waiting for the browser. The pending login() then resolves as signed out. */
    cancelLogin(): Promise<void>
  }
  media: {
    /**
     * Image URL for one frame. Works for formats the built-in player cannot decode.
     * The browser remembers pictures, so a file that changed needs another version.
     */
    thumbnailUrl(mediaId: string, atMs: number, version: number): string
    getPlaybackSource(mediaId: string): Promise<z.infer<typeof mediaPlaybackResponseSchema>>
    getDetail(mediaId: string): Promise<z.infer<typeof mediaDetailSchema>>
    revealInExplorer(mediaId: string): Promise<void>
    openExternal(mediaId: string): Promise<z.infer<typeof mediaExternalOpenResponseSchema>>
    openExternalAt(mediaId: string, startMs: number): Promise<z.infer<typeof mediaExternalOpenResponseSchema>>
    exportClip(mediaId: string, startMs: number, endMs: number): Promise<z.infer<typeof mediaExportClipResponseSchema>>
  }
  speakers: {
    status(): Promise<z.infer<typeof speakerEngineStatusSchema>>
    reviewQueue(): Promise<z.infer<typeof speakerReviewQueueSchema>>
    createProfile(mediaSpeakerId: number, name: string): Promise<z.infer<typeof speakerProfileSchema>>
    assignProfile(mediaSpeakerId: number, profileId: string | null): Promise<void>
    renameProfile(profileId: string, name: string): Promise<z.infer<typeof speakerProfileSchema>>
  }
  events: {
    onLibraryChanged(listener: () => void): () => void
    onJobsChanged(listener: () => void): () => void
    onModelsChanged(listener: () => void): () => void
    onCodexChanged(listener: () => void): () => void
    /** The window was closed to the tray. Playback should stop. */
    onWindowHidden(listener: () => void): () => void
  }
}
