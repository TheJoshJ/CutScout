import { useMemo, useRef, useState } from "react"
import { CalendarDays, Check, ChevronDown, ListFilter, X } from "lucide-react"
import { allVideos, type SearchFilters } from "@/app-types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip } from "@/components/ui/tooltip"
import { dateRange, formatDate } from "@/lib/format"
import { videoTitle } from "@/lib/library"
import { cn } from "@/lib/utils"
import { useApp } from "@/state/app-store"

function dateLabel(from: string, to: string): string {
  const { createdAfterMs: since, createdBeforeMs: until } = dateRange(from, to)
  return since && until ? `${formatDate(since)} – ${formatDate(until)}` : since ? `Since ${formatDate(since)}` : until ? `Until ${formatDate(until)}` : ""
}

export function useSearchScope() {
  const mediaId = useApp((state) => state.search.mediaId)
  const media = useApp((state) => mediaId ? state.mediaById.get(mediaId) : undefined)
  const dateFrom = useApp((state) => state.search.dateFrom)
  const dateTo = useApp((state) => state.search.dateTo)
  const video = media ? videoTitle(media.displayName) : null
  const name = video ? [video.episode, video.name].filter(Boolean).join(" · ") : mediaId ? "Removed video" : ""
  const dates = dateLabel(dateFrom, dateTo)
  const label = [name, dates].filter(Boolean).join(" · ")
  return { mediaId, dateFrom, dateTo, dates, label, name }
}

/** Keep the scope next to the query, including before a search and while a video is open. */
export function SearchScope({ focusSearch }: { focusSearch: () => void }): React.JSX.Element | null {
  const media = useApp((state) => state.media)
  const setFilters = useApp((state) => state.setFilters)
  const { mediaId, dateFrom, dateTo, dates, label, name } = useSearchScope()
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState("")
  const findVideo = useRef<HTMLInputElement>(null)
  const picked = useRef(false)
  const options = useMemo(() => {
    const words = filter.toLowerCase().trim().split(/\s+/)
    return open ? media.filter((item) => item.availability === "available" && words.every((word) => item.displayName.toLowerCase().includes(word))) : []
  }, [media, open, filter])
  if (!media.length) return null
  function choose(filters: Partial<SearchFilters>): void {
    picked.current = true
    setFilters(filters)
    setOpen(false)
  }
  return (
    <div className={cn("no-drag flex shrink-0 items-center rounded-md", label && "bg-selected")}>
      <Popover open={open} onOpenChange={(next) => { setOpen(next); setFilter("") }}>
        <PopoverTrigger asChild>
          <Button variant="ghost" aria-label={`Search filters, ${label || "All videos"}`} title={label || "Filter by video or date"} className={cn("px-2.5", label && "text-foreground")}>
            {dates ? <CalendarDays /> : <ListFilter />}
            <span className="max-w-48 truncate max-[1100px]:max-w-36">{name || dates || "All videos"}</span>
            <ChevronDown className="size-3.5" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end" className="w-[28rem]" aria-label="Search filters"
          onOpenAutoFocus={(event) => { event.preventDefault(); findVideo.current?.focus() }}
          onCloseAutoFocus={(event) => {
            if (!picked.current) return
            picked.current = false
            event.preventDefault()
            focusSearch()
          }}
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base">Search within</h2>
            {label && <Button variant="link" onClick={() => choose(allVideos)}>Clear filters</Button>}
          </div>
          <div className="mb-3 flex items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">Recorded from<Input type="date" value={dateFrom} max={dateTo || undefined} onChange={(event) => setFilters({ dateFrom: event.target.value })} /></label>
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">Recorded until<Input type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => setFilters({ dateTo: event.target.value })} /></label>
            {(dateFrom || dateTo) && <Button variant="ghost" onClick={() => setFilters({ dateFrom: "", dateTo: "" })}>Any date</Button>}
          </div>
          <Input ref={findVideo} type="search" placeholder="Find a video" aria-label="Find a video" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div className="mt-2 max-h-[min(18rem,40vh)] overflow-y-auto p-0.5">
            <Button variant="ghost" className="w-full justify-start aria-pressed:bg-selected aria-pressed:text-foreground" aria-pressed={!mediaId} onClick={() => choose({ mediaId: null })}>All videos{!mediaId && <Check className="ml-auto" />}</Button>
            {options.slice(0, 100).map((item) => {
              const { episode, name } = videoTitle(item.displayName)
              return (
                <Button key={item.id} variant="ghost" className="w-full justify-start gap-2 aria-pressed:bg-selected aria-pressed:text-foreground" aria-pressed={mediaId === item.id} title={item.relativePath} onClick={() => choose({ mediaId: item.id })}>
                  {episode && <span className="timecode shrink-0 text-foreground">{episode}</span>}
                  <span className="truncate">{name}</span>
                  <span className="ml-auto shrink-0 text-xs">{formatDate(item.createdAtMs)}</span>
                  {mediaId === item.id && <Check />}
                </Button>
              )
            })}
            {options.length === 0 && <p className="p-2 text-muted-foreground">No videos match this name.</p>}
            {options.length > 100 && <p className="p-2 text-muted-foreground">Showing the first 100. Type to narrow the list.</p>}
          </div>
        </PopoverContent>
      </Popover>
      {label && <Tooltip label="Clear search filters"><Button variant="ghost" size="icon-sm" aria-label="Clear search filters" onClick={() => { setFilters(allVideos); focusSearch() }}><X /></Button></Tooltip>}
    </div>
  )
}
