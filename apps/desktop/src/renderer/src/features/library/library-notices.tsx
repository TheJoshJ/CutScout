import { useState } from "react"
import { captionLibraryId } from "@vod-search/contracts"
import { CircleAlert, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SearchSetup } from "./search-setup"
import { cn } from "@/lib/utils"
import { useApp } from "@/state/app-store"

/** Resolve import problems and choose the downloads for this library. */
export function LibraryNotices(): React.JSX.Element | null {
  const folders = useApp((state) => state.folders)
  const hasVideos = useApp((state) => state.media.length > 0)
  const skippedIndex = useApp((state) => state.info?.skippedIndexPath ?? null)
  const available = useApp((state) => state.info?.legacyCaptions ?? 0)
  const openSettings = useApp((state) => state.openSettings)
  const attempt = useApp((state) => state.attempt)
  const failedFolders = folders.filter((folder) => folder.scanState === "failed")

  return (
    <div className="flex flex-col gap-2 empty:hidden [&:not(:empty)]:mb-6">
      {available > (folders.find((folder) => folder.id === captionLibraryId)?.availableMediaCount ?? 0) && (
        <Notice id="legacy-captions" title="YouTube captions are available" action={<Button variant="outline" onClick={() => openSettings("folders")}>Review import</Button>}>
          Search transcripts saved in your older library. The original stays untouched.
        </Notice>
      )}
      {skippedIndex && !available && (
        <Notice id={`skipped:${skippedIndex}`} title="This library starts fresh">
          A different CutScout build made the index at <span className="[overflow-wrap:anywhere]">{skippedIndex}</span>. It uses a newer format, so it was left untouched. Add your folders here to index them again.
        </Notice>
      )}
      {failedFolders.map((folder) => (
        <Notice key={folder.id} urgent title={`Couldn’t scan ${folder.path}`} action={<Button variant="outline" onClick={() => void attempt("The scan didn’t start", () => window.vodSearch.library.rescanFolder(folder.id))}>Try again</Button>}>
          {folder.scanError?.split("\n")[0]}
        </Notice>
      ))}
      {hasVideos && <SearchSetup context="library" />}
    </div>
  )
}

/** With an `id`, people can hide the notice for good. */
function Notice({ id, title, urgent = false, action, children }: { id?: string; title: string; urgent?: boolean; action?: React.ReactNode; children?: React.ReactNode }): React.JSX.Element | null {
  const key = id && `cutscout-dismissed:${id}`
  const [dismissed, setDismissed] = useState(() => key ? localStorage.getItem(key) !== null : false)
  if (dismissed) return null
  return (
    <section className={cn("flex items-center gap-4 rounded-lg border bg-card py-3 pr-3 pl-4", urgent && "border-destructive/50")}>
      {urgent && <CircleAlert className="size-4 shrink-0 text-destructive" />}
      <div className="min-w-0 flex-1">
        <h2 className="text-sm [overflow-wrap:anywhere]">{title}</h2>
        {children && <p className="max-w-[44rem] text-sm text-pretty text-muted-foreground">{children}</p>}
      </div>
      {action}
      {key && <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => { localStorage.setItem(key, "1"); setDismissed(true) }}><X /></Button>}
    </section>
  )
}
