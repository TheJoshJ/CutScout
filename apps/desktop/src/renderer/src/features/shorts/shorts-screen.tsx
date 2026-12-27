import { useMemo, useState } from "react"
import { FolderOpen, Trash2 } from "lucide-react"
import type { ShortDraft } from "@/app-types"
import { EmptyState, Page } from "@/components/page"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Spinner } from "@/components/ui/spinner"
import { Tooltip } from "@/components/ui/tooltip"
import { formatRelative, formatTimestamp } from "@/lib/format"
import { canOfferClip } from "@/lib/library"
import { useApp } from "@/state/app-store"
import { showExport, useExports } from "./export-short"
import { ShortStill } from "./short-canvas"
import { ShortEditor } from "./short-editor"
import { UnreadableNotice } from "./unreadable-notice"

export function ShortsScreen(): React.JSX.Element {
  const open = useApp((state) => state.drafts.find((draft) => draft.id === state.openDraftId))
  return open ? <ShortEditor key={`${open.id} ${open.project.mediaId}`} draft={open} /> : <Drafts />
}

function Drafts(): React.JSX.Element {
  const drafts = useApp((state) => state.drafts)
  const deleteDraft = useApp((state) => state.deleteDraft)
  const setView = useApp((state) => state.setView)
  const addFolder = useApp((state) => state.addFolder)
  const hasSource = useApp((state) => state.media.some(canOfferClip))
  const [deleting, setDeleting] = useState<ShortDraft | null>(null)
  const newestFirst = useMemo(() => [...drafts].sort((left, right) => right.updatedAtMs - left.updatedAtMs), [drafts])
  return (
    <Page wide title="Shorts">
      <UnreadableNotice />
      {drafts.length === 0
        ? (
          <EmptyState title="No shorts yet" action={hasSource
            ? <Button onClick={() => setView("library")}>Open the library</Button>
            : <Button onClick={() => void addFolder()}><FolderOpen />Add a folder</Button>}>
            {hasSource ? "Open a local video, mark a clip, then choose Make a short to turn it into a vertical video with captions."
              : "Start with a video file on this computer. YouTube transcripts let you find moments, but making a short needs the original video."}
          </EmptyState>
        )
        : <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-x-5 gap-y-7">{newestFirst.map((draft) => <DraftCard key={draft.id} draft={draft} onDelete={() => setDeleting(draft)} />)}</div>}
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this short?"
        description={<>“{deleting?.project.title}” and its captions, framing and trim will be gone. {deleting?.exportedPath ? "The exported video stays where it is." : "It hasn’t been exported."}</>}
        confirmLabel="Delete short"
        destructive
        onConfirm={() => { if (deleting) deleteDraft(deleting.id) }}
        onOpenChange={() => setDeleting(null)}
      />
    </Page>
  )
}

function DraftCard({ draft: { id, project, updatedAtMs, exportedPath }, onDelete }: { draft: ShortDraft; onDelete: () => void }): React.JSX.Element {
  const openDraft = useApp((state) => state.openDraft)
  const exporting = useExports((state) => state.running.includes(id))
  return (
    <article className="group relative min-w-0">
      <div className="relative overflow-hidden rounded-lg bg-well ring-1 ring-border transition-shadow group-hover:ring-muted-foreground">
        <ShortStill project={project} />
        <span className="timecode absolute right-1.5 bottom-1.5 rounded-sm bg-black/75 px-1.5 text-xs text-white">{formatTimestamp(project.endMs - project.startMs)}</span>
      </div>
      <div className="mt-2 flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm text-wrap [overflow-wrap:anywhere]">
            <button type="button" title={project.title} className="line-clamp-2 w-full text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-info" onClick={() => openDraft(id)}>{project.title}</button>
          </h3>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            {exporting ? <><Spinner className="size-3" />Exporting</> : exportedPath ? <Badge variant="success">Exported</Badge> : `Edited ${formatRelative(updatedAtMs)}`}
          </p>
        </div>
        <div className="relative z-10 -mt-0.5 -mr-1 flex opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
          {exportedPath && <Tooltip label="Show in folder"><Button variant="ghost" size="icon-sm" aria-label={`Show ${project.title} in folder`} onClick={() => showExport(exportedPath)}><FolderOpen /></Button></Tooltip>}
          <Tooltip label="Delete"><Button variant="ghost" size="icon-sm" aria-label={`Delete ${project.title}`} onClick={onDelete}><Trash2 /></Button></Tooltip>
        </div>
      </div>
    </article>
  )
}
