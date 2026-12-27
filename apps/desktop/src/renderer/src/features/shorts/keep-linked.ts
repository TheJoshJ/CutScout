import { relinkDrafts } from "@/state/drafts"
import { useApp } from "@/state/app-store"

/**
 * Keeps drafts tied to their recordings while the app is open. Drafts are watched
 * too, because undo can bring an old id back. Returns a cleanup function.
 */
export function keepDraftsLinked(): () => void {
  return useApp.subscribe(({ drafts, mediaById }, previous) => {
    if (drafts === previous.drafts && mediaById === previous.mediaById) return
    const linked = relinkDrafts(drafts, mediaById)
    if (linked !== drafts) useApp.setState({ drafts: linked })
  })
}
