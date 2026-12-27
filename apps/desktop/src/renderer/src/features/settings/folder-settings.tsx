import { useEffect, useState } from "react"
import { captionLibraryId, isProcessingWindowOpen, nextProcessingWindowStart, type SourceFolder } from "@vod-search/contracts"
import { Ellipsis, FolderOpen, FolderPlus, RotateCw, Trash2 } from "lucide-react"
import { EmptyState } from "@/components/page"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Tooltip } from "@/components/ui/tooltip"
import { formatNextScheduleStart, formatRelative } from "@/lib/format"
import { countVideos } from "@/lib/processing"
import { useApp } from "@/state/app-store"
import { Failure } from "./failure"
import { SettingGroup, SettingRow } from "./setting-row"
import { useSummaries } from "./summary-store"

export function FolderSettings(): React.JSX.Element {
  const sources = useApp((state) => state.folders)
  const folders = sources.filter((source) => source.id !== captionLibraryId)
  const captions = sources.find((source) => source.id === captionLibraryId)
  const available = useApp((state) => state.info?.legacyCaptions ?? 0)
  const [importing, setImporting] = useState(false)
  const loaded = useApp((state) => state.loaded)
  const addFolder = useApp((state) => state.addFolder)
  const attempt = useApp((state) => state.attempt)
  const refreshLibrary = useApp((state) => state.refreshLibrary)
  const [leaving, setLeaving] = useState<SourceFolder | null>(null)
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set())

  async function importCaptions(): Promise<void> {
    setImporting(true)
    await attempt("The captions couldn’t be imported", async () => {
      await window.vodSearch.library.importCaptions()
      await refreshLibrary()
    })
    setImporting(false)
  }

  async function remove(folder: SourceFolder): Promise<void> {
    setRemoving((current) => new Set(current).add(folder.id))
    await attempt("The folder wasn’t removed", async () => { await window.vodSearch.library.removeFolder(folder.id); await refreshLibrary() })
    setRemoving((current) => new Set([...current].filter((id) => id !== folder.id)))
  }

  return (
    <>
      <SettingGroup
        title="Folders"
        description="CutScout watches these folders and never changes your videos."
        action={<Button onClick={() => void addFolder()}><FolderPlus />Add folder</Button>}
      >
        {loaded && folders.length === 0 && <EmptyState title="No folders yet">Add one here, or drop it on the window.</EmptyState>}
        {folders.map((folder) => <FolderRow key={folder.id} folder={folder} removing={removing.has(folder.id)} onRemove={() => setLeaving(folder)} />)}
      </SettingGroup>
      {folders.length > 0 && <SharingNote />}
      {(available > 0 || captions) && (
        <SettingGroup title="YouTube captions" description="Search saved transcripts offline. Opening the video on YouTube takes a connection. The original library stays untouched.">
          <SettingRow title={captions ? `${countVideos(captions.availableMediaCount)} imported` : `${countVideos(available)} in your older library`} description="Only captions and video details are copied.">
            {available > (captions?.availableMediaCount ?? 0) && <Button disabled={importing} onClick={() => void importCaptions()}>{importing ? "Importing…" : "Import captions"}</Button>}
            {captions && <Button variant="outline" disabled={importing || removing.has(captions.id)} onClick={() => setLeaving(captions)}>Remove captions</Button>}
          </SettingRow>
        </SettingGroup>
      )}
      <ConfirmDialog
        open={leaving !== null}
        destructive
        title={leaving?.id === captionLibraryId ? "Remove imported captions?" : "Remove this folder?"}
        description={leaving?.id === captionLibraryId ? "CutScout will remove these transcripts and search results. The older library stays intact." : leaving && <RemovalLoss folder={leaving} />}
        confirmLabel={leaving?.id === captionLibraryId ? "Remove captions" : "Remove folder"}
        cancelLabel="Keep it"
        onConfirm={() => { if (leaving) void remove(leaving) }}
        onOpenChange={(open) => { if (!open) setLeaving(null) }}
      />
    </>
  )
}

function RemovalLoss({ folder }: { folder: SourceFolder }): React.JSX.Element {
  const count = folder.availableMediaCount + folder.missingMediaCount
  const shorts = useApp((state) => state.drafts.filter(({ project }) => state.mediaById.get(project.mediaId)?.sourceFolderId === folder.id).length)
  return (
    <>
      <p>
        CutScout forgets {count === 0 ? "" : `${countVideos(count)} in `}<span className="[overflow-wrap:anywhere] text-foreground">{folder.path}</span>, with every transcript and summary, and who speaks in them. If you add the folder again, that work starts over.
      </p>
      {shorts > 0 && <p className="mt-2">{shorts === 1 ? "The short you made from them is" : `The ${shorts.toLocaleString()} shorts you made from them are`} kept, but won’t open until you add the folder again.</p>}
      <p className="mt-2">Your videos stay where they are.</p>
    </>
  )
}

function FolderRow({ folder, removing, onRemove }: { folder: SourceFolder; removing: boolean; onRemove: () => void }): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  const refreshLibrary = useApp((state) => state.refreshLibrary)
  const [sharing, setSharing] = useState<boolean | null>(null)
  const scanning = folder.scanState === "scanning"

  async function share(publish: boolean): Promise<void> {
    setSharing(publish)
    await attempt("Sharing wasn’t changed", () => window.vodSearch.library.setFolderSharing(folder.id, publish))
    await attempt("The folder list couldn’t be refreshed", refreshLibrary)
    setSharing(null)
  }
  const scan = (): void => void attempt("The scan didn’t start", async () => { await window.vodSearch.library.rescanFolder(folder.id); await refreshLibrary() })

  if (removing) {
    return <SettingRow className="opacity-60" title={folder.path} description={<span role="status" className="flex items-center gap-2"><Spinner />Removing</span>} />
  }
  return (
    <SettingRow
      title={folder.path}
      description={
        <>
          <FolderStatus folder={folder} />
          {folder.scanState === "failed" && <Failure message={folder.scanError ?? "The last scan didn’t finish."} />}
        </>
      }
    >
      <label className="mr-2 flex items-center gap-2">
        Share transcripts
        <Switch checked={sharing ?? folder.publishSharedMetadata} aria-label={`Share transcripts of ${folder.path}`} onCheckedChange={(publish) => { if (sharing === null) void share(publish) }} />
      </label>
      {scanning
        ? <span className="grid size-8 place-items-center text-muted-foreground"><Spinner /></span>
        : folder.scanState === "failed"
        ? <Button variant="outline" onClick={scan}><RotateCw />Scan again</Button>
        : <Tooltip label="Scan now"><Button variant="ghost" size="icon" aria-label={`Scan ${folder.path} now`} onClick={scan}><RotateCw /></Button></Tooltip>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`More for ${folder.path}`}><Ellipsis /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void attempt("The folder didn’t open", () => window.vodSearch.library.revealFolder(folder.id))}><FolderOpen />Show in Explorer</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={onRemove}><Trash2 />Remove folder</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingRow>
  )
}

function FolderStatus({ folder }: { folder: SourceFolder }): React.JSX.Element {
  const window = useApp((state) => state.schedule.ingestion)
  const count = countVideos(folder.availableMediaCount)
  const missing = folder.missingMediaCount > 0 && <span className="text-destructive">, {folder.missingMediaCount.toLocaleString()} missing</span>
  if (folder.scanState === "scanning") return <span role="status">{folder.availableMediaCount > 0 ? `Looking for videos, ${count} so far` : "Looking for videos"}</span>
  if (folder.scanState === "queued") {
    const next = isProcessingWindowOpen(window) ? null : nextProcessingWindowStart(window)
    return <span>{count}{missing}. {next ? `The next scan ${formatNextScheduleStart(next)}.` : "Waiting to scan."}</span>
  }
  const scanned = folder.lastScanAtMs === null ? "Not scanned yet" : `Scanned ${formatRelative(folder.lastScanAtMs)}`
  return <span>{folder.availableMediaCount === 0 && !missing ? "No videos found" : count}{missing}. {scanned}.</span>
}

function SharingNote(): React.JSX.Element {
  const openSettings = useApp((state) => state.openSettings)
  const off = useSummaries((state) => state.saved?.provider === "off")
  const load = useSummaries((state) => state.load)
  useEffect(() => void load(), [load])
  return (
    <section className="max-w-[38rem] text-pretty text-muted-foreground">
      <h2 className="text-base text-foreground">Sharing transcripts</h2>
      <p className="mt-1">
        CutScout writes each finished transcript and summary to a folder named .vod-search next to your videos. On another computer, CutScout finds them there and skips the work. Speaker names are left out. Files already written stay when you turn this off.
      </p>
      <p className="mt-2">
        Only videos with an AI summary are shared.{off && <> Summaries are off. <Button variant="link" onClick={() => openSettings("summaries")}>Set them up</Button></>}
      </p>
    </section>
  )
}
