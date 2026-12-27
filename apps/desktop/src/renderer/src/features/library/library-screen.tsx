import { useMemo, useState } from "react"
import { FolderPlus, LayoutGrid, List } from "lucide-react"
import { EmptyState, Page } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useIncremental } from "@/hooks/use-incremental"
import { formatDuration } from "@/lib/format"
import { arrangeLibrary, countByFilter, libraryLayout, type LibraryFilter, type LibrarySort } from "@/lib/library"
import { countVideos } from "@/lib/processing"
import { useApp } from "@/state/app-store"
import { EmptyLibrary } from "./empty-library"
import { LibraryNotices } from "./library-notices"
import { SearchResults } from "./search-results"
import { VideoCard, VideoRow } from "./video-items"

export function LibraryScreen(): React.JSX.Element {
  const loaded = useApp((state) => state.loaded)
  const empty = useApp((state) => state.media.length === 0)
  const submitted = useApp((state) => state.search.submitted)
  if (!loaded) return <Opening />
  if (empty) return <EmptyLibrary />
  return (
    <>
      <div className="h-full" hidden={submitted !== null}><Browse /></div>
      {/* Each search starts at the top. */}
      {submitted !== null && <SearchResults key={submitted} />}
    </>
  )
}

/** Appears only when opening takes a moment, such as while an old library is upgraded. */
function Opening(): React.JSX.Element {
  return (
    <div role="status" className="grid h-full animate-in place-items-center delay-500 duration-300 fill-mode-backwards fade-in-0">
      <p className="flex items-center gap-2 text-muted-foreground"><Spinner />Opening your library</p>
    </div>
  )
}

const filterLabels: Record<LibraryFilter, string> = { all: "All videos", searchable: "Searchable", working: "In progress", attention: "Need attention" }
const sortLabels: Record<LibrarySort, string> = { newest: "Newest first", oldest: "Oldest first", title: "By title", longest: "Longest first" }
const layoutKey = "cutscout-library-layout"
const sortKey = "cutscout-library-sort"

function Browse(): React.JSX.Element {
  const media = useApp((state) => state.media)
  const folders = useApp((state) => state.folders)
  const pipelines = useApp((state) => state.pipelineByMedia)
  const totalDurationMs = useApp((state) => state.stats.totalDurationMs)
  const addFolder = useApp((state) => state.addFolder)
  const [preference, setPreference] = useState(() => localStorage.getItem(layoutKey))
  const [sort, setSort] = useState<LibrarySort>(() => { const saved = localStorage.getItem(sortKey); return saved && saved in sortLabels ? saved as LibrarySort : "newest" })
  const [filter, setFilter] = useState<LibraryFilter>("all")
  const [folderId, setFolderId] = useState<string | null>(null)

  const folder = folders.some((item) => item.id === folderId) ? folderId : null
  const counts = useMemo(() => countByFilter(media, pipelines), [media, pipelines])
  const arranged = useMemo(() => arrangeLibrary(media, pipelines, { sort, filter, folderId: folder }), [media, pipelines, sort, filter, folder])
  const layout = libraryLayout(arranged, preference)
  const { visible, sentinel } = useIncremental(arranged, 60, `${sort}:${filter}:${folder}:${layout}`)
  const mixedStates = counts.working + counts.attention > 0

  return (
    <Page
      wide
      title="Library"
      description={[countVideos(media.length), totalDurationMs > 0 && formatDuration(totalDurationMs), counts.searchable < media.length && `${counts.searchable.toLocaleString()} searchable`].filter(Boolean).join(" · ")}
      aside={<Button onClick={() => void addFolder()}><FolderPlus />Add folder</Button>}
    >
      <LibraryNotices />
      <div className="mb-5 flex flex-wrap items-center gap-2">
        {(mixedStates || filter !== "all") && (
          <Select value={filter} onValueChange={(value) => setFilter(value as LibraryFilter)}>
            <SelectTrigger aria-label="Show"><SelectValue /></SelectTrigger>
            <SelectContent>{(Object.keys(filterLabels) as LibraryFilter[]).map((key) => <SelectItem key={key} value={key} disabled={counts[key] === 0}>{filterLabels[key]} ({counts[key].toLocaleString()})</SelectItem>)}</SelectContent>
          </Select>
        )}
        {folders.length > 1 && (
          <Select value={folder ?? "all"} onValueChange={(value) => setFolderId(value === "all" ? null : value)}>
            <SelectTrigger aria-label="Folder" className="max-w-64"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All folders</SelectItem>
              {folders.map((item) => <SelectItem key={item.id} value={item.id}>{folderName(item.path)}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Select value={sort} onValueChange={(value) => { setSort(value as LibrarySort); localStorage.setItem(sortKey, value) }}>
          <SelectTrigger aria-label="Sort"><SelectValue /></SelectTrigger>
          <SelectContent>{(Object.keys(sortLabels) as LibrarySort[]).map((key) => <SelectItem key={key} value={key}>{sortLabels[key]}</SelectItem>)}</SelectContent>
        </Select>
        <ToggleGroup type="single" value={layout} aria-label="Layout" className="ml-auto" onValueChange={(value) => { if (value) { setPreference(value); localStorage.setItem(layoutKey, value) } }}>
          <ToggleGroupItem value="grid" aria-label="Grid" title="Grid"><LayoutGrid /></ToggleGroupItem>
          <ToggleGroupItem value="list" aria-label="List" title="List"><List /></ToggleGroupItem>
        </ToggleGroup>
      </div>

      {arranged.length === 0
        ? <EmptyState title="No videos match" action={<Button variant="outline" onClick={() => { setFilter("all"); setFolderId(null) }}>Show all videos</Button>} />
        : layout === "grid"
          ? <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-5 gap-y-6">{visible.map((item) => <VideoCard key={item.id} media={item} pipeline={pipelines.get(item.id)} />)}</div>
          : <div>{visible.map((item) => <VideoRow key={item.id} media={item} pipeline={pipelines.get(item.id)} />)}</div>}
      {visible.length < arranged.length && <div ref={sentinel} className="h-px" />}
    </Page>
  )
}

function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}
