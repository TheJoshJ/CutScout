import { ExternalLink, FolderOpen, MoreVertical } from "lucide-react"
import { youtubeId } from "@vod-search/contracts"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { formatTimestamp } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useApp } from "@/state/app-store"

/** Things to do with the source file. With `atMs`, opens the player at that time. */
export function VideoMenu({ mediaId, title, atMs, disabled = false, className }: { mediaId: string; title: string; atMs?: number; disabled?: boolean; className?: string }): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  const { media } = window.vodSearch
  if (youtubeId(mediaId)) {
    const label = `Open ${title} on YouTube`
    return <Button variant="ghost" size="icon-sm" aria-label={label} title={label} className={className} onClick={() => void attempt("YouTube didn’t open", () => media.openExternalAt(mediaId, atMs ?? 0))}><ExternalLink /></Button>
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" disabled={disabled} aria-label={`More for ${title}`} className={cn("data-[state=open]:opacity-100", className)}><MoreVertical /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {atMs === undefined
          ? <DropdownMenuItem onSelect={() => void attempt("The video didn’t open", () => media.openExternal(mediaId))}><ExternalLink />Open in your player</DropdownMenuItem>
          : <DropdownMenuItem onSelect={() => void attempt("The video didn’t open", () => media.openExternalAt(mediaId, atMs))}><ExternalLink />Open in your player at {formatTimestamp(atMs)}</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => void attempt("The file couldn’t be shown", () => media.revealInExplorer(mediaId))}><FolderOpen />Show in Explorer</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
