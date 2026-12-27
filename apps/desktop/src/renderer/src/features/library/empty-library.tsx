import { FolderPlus, RotateCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useApp } from "@/state/app-store"
import { ContactSheet } from "./contact-sheet"
import { LibraryNotices } from "./library-notices"

export function EmptyLibrary(): React.JSX.Element {
  const folders = useApp((state) => state.folders)
  const addFolder = useApp((state) => state.addFolder)
  const attempt = useApp((state) => state.attempt)
  const connected = folders.length > 0
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full max-w-[56rem] flex-col justify-center px-8 py-10">
        <LibraryNotices />
        <div className="grid grid-cols-[minmax(0,1fr)_20rem] items-center gap-12 max-[1000px]:grid-cols-1">
          <div>
            <h1 className="text-[2.5rem] leading-[1.08] font-[700] tracking-[-0.025em] [font-stretch:116%]">{connected ? "No videos here yet" : "Find the moment you remember"}</h1>
            <p className="mt-4 max-w-[30rem] text-base text-pretty text-muted-foreground">
              {connected
                ? "CutScout looks for MP4, MKV, WebM, MOV, AVI, M4V and TS files in the folders below and everything inside them."
                : "Add a folder to search subtitles and clip moments. For videos without subtitles, you can download speech recognition after import. Your files stay where they are."}
            </p>
            <div className="mt-6 flex items-center gap-3">
              <Button size="lg" onClick={() => void addFolder()}><FolderPlus />{connected ? "Add another folder" : "Add a folder"}</Button>
              <span className="text-sm text-muted-foreground">or drop one on this window</span>
            </div>
          </div>
          <ContactSheet className="w-80 max-[1000px]:hidden" />
        </div>
        {connected && (
          <ul className="mt-10 divide-y border-y">
            {folders.map((folder) => (
              <li key={folder.id} className="flex min-h-12 items-center gap-3 py-2">
                <span className="min-w-0 flex-1 truncate" title={folder.path}>{folder.path}</span>
                {folder.scanState === "scanning" || folder.scanState === "queued"
                  ? <span className="flex items-center gap-2 text-muted-foreground"><Spinner />{folder.scanState === "scanning" ? "Looking for videos" : "Waiting to scan"}</span>
                  : <Button variant="outline" size="sm" onClick={() => void attempt("The scan didn’t start", () => window.vodSearch.library.rescanFolder(folder.id))}><RotateCw />Scan again</Button>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
