import { useState } from "react"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { useApp } from "@/state/app-store"
import { deleteUnreadableDrafts, unreadableDrafts } from "@/state/drafts"

/** Says that some saved shorts are missing from the list, and that they are kept. */
export function UnreadableNotice(): React.JSX.Element | null {
  const [titles, setTitles] = useState(unreadableDrafts)
  const [deleting, setDeleting] = useState(false)
  if (titles.length === 0) return null
  const one = titles.length === 1
  const shorts = one ? "1 short" : `${titles.length} shorts`
  const names = titles.filter((title) => title !== null).map((title) => `“${title}”`).join(", ")
  return (
    <section className="mb-6 flex items-center gap-4 rounded-lg border bg-card py-3 pr-3 pl-4">
      <div className="min-w-0 flex-1">
        <h2 className="text-sm">{shorts} can’t be opened</h2>
        <p className="max-w-[44rem] text-pretty text-muted-foreground [overflow-wrap:anywhere]">
          {names && `${names}. `}This version of CutScout can’t read {one ? "it" : "them"}. {one ? "It is" : "They are"} kept, and CutScout tries again each time it starts.
        </p>
      </div>
      <Button variant="outline" onClick={() => setDeleting(true)}>Delete</Button>
      <ConfirmDialog
        open={deleting}
        destructive
        title={`Delete ${shorts} for good?`}
        description={`A later version of CutScout may be able to open ${one ? "it" : "them"}. Exported videos stay where they are.`}
        confirmLabel={`Delete ${shorts}`}
        onConfirm={() => { deleteUnreadableDrafts(useApp.getState().drafts); setTitles([]) }}
        onOpenChange={setDeleting}
      />
    </section>
  )
}
