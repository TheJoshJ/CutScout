import { useEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { youtubeId, type SearchHit, type SearchMode } from "@vod-search/contracts"
import { Captions, ChevronDown, RotateCw, Scissors } from "lucide-react"
import { allVideos } from "@/app-types"
import { Highlight } from "@/components/highlight"
import { useSearchScope } from "@/components/shell/search-scope"
import { MomentStrip } from "@/components/moment-strip"
import { EmptyState, Page } from "@/components/page"
import { VideoFrame } from "@/components/video-frame"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { dateRange, formatDate, formatTimestamp } from "@/lib/format"
import { canOfferClip, matchTitles, videoTitle } from "@/lib/library"
import { countVideos } from "@/lib/processing"
import { getSearchResultCopy, matchLabel, momentHeading } from "@/lib/search-presentation"
import { cleanMediaTitle, groupByVideo, organizeSearchHits, splitQueryMatches, type SearchVideoGroup } from "@/lib/search-workflow"
import { cn } from "@/lib/utils"
import { useApp } from "@/state/app-store"
import { SearchSetup } from "./search-setup"
import { VideoCard } from "./video-items"
import { VideoMenu } from "./video-menu"

export function SearchResults(): React.JSX.Element {
  const { hits, passages, searching, error, submitted, mode, mediaId, dateFrom, dateTo } = useApp((state) => state.search)
  const media = useApp((state) => state.media)
  const pipelines = useApp((state) => state.pipelineByMedia)
  const setFilters = useApp((state) => state.setFilters)
  const runSearch = useApp((state) => state.runSearch)
  const repeatSearch = useApp((state) => state.repeatSearch)
  const meaning = useApp((state) => state.models.find((model) => model.role === "embedding"))
  const coverage = useApp((state) => state.stats.meaning)
  const learning = useApp((state) => state.pipelines.some(({ steps }) => steps.some((step) => step.stage === "embed" && (step.state === "waiting" || step.state === "running"))))
  const learned = useApp((state) => state.pipelines.filter(({ steps }) => steps.some((step) => step.stage === "embed" && step.state === "done")).length)
  const query = submitted ?? ""
  const scope = useSearchScope()
  const available = useApp((state) => state.stats.availableMedia)
  const [extra, setExtra] = useState(0)
  const [showAllTitles, setShowAllTitles] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { setExtra(0); setShowAllTitles(false) }, [query, mode, mediaId, dateFrom, dateTo])

  const results = useMemo(() => organizeSearchHits(hits, { mode, passages }), [hits, mode, passages])
  const more = useMemo(() => groupByVideo(results.weaker.slice(0, extra)), [results, extra])
  const titles = useMemo(() => mediaId ? [] : matchTitles(media, query, dateRange(dateFrom, dateTo)), [mediaId, media, query, dateFrom, dateTo])
  const needsMeaning = meaning !== undefined && meaning.status !== "installed" && error === null && mode !== "keyword" && (mode === "semantic" || results.outcome === "none")
  // Re-run when more videos are ready for meaning search or transcription finishes.
  const comparable = meaning?.status === "installed" && !learning ? coverage?.ready ?? learned : null
  const chunks = useApp((state) => state.stats.searchableChunks)
  const previousChunks = useRef(chunks)
  const compared = useRef(comparable)
  useEffect(() => {
    const indexed = chunks !== previousChunks.current
    const meaningsChanged = comparable !== null && comparable !== compared.current
    previousChunks.current = chunks
    if (comparable !== null) compared.current = comparable
    if ((indexed && mode !== "semantic") || (meaningsChanged && mode !== "keyword")) void repeatSearch()
  }, [comparable, chunks, mode, repeatSearch])
  const needsSetup = needsMeaning && mode === "semantic"
  const unavailable = mode === "semantic" && coverage?.available === false && meaning?.status === "installed"
  const empty = !searching && !error && !needsSetup && !unavailable && results.outcome === "none"
  const heading = searching ? "Searching" : error ? "Search interrupted"
    : needsSetup ? "Set up search by meaning" : unavailable ? "Meaning search unavailable"
    : empty && titles.length ? "Matches in names or folders" : empty && learning && mode !== "keyword" ? "No matches yet"
    : empty && (needsMeaning || mode === "keyword") ? "No word matches"
    : momentHeading(results)
  const reset = scope.label && <Button variant={empty ? "default" : "link"} onClick={() => setFilters(allVideos)}>
    {available > 1 ? `Search all ${countVideos(available)}` : "Clear filters"}
  </Button>

  function moveFocus(event: React.KeyboardEvent): void {
    if (event.defaultPrevented || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return
    // Counted from where focus is, so it also works from a video's picture or its marks.
    const rows = [...list.current?.querySelectorAll<HTMLElement>("[data-hit]") ?? []]
    const isAt = (row: HTMLElement, side: number): boolean => ((event.target as Node).compareDocumentPosition(row) & side) !== 0
    const next = event.key === "ArrowDown" ? rows.find((row) => isAt(row, Node.DOCUMENT_POSITION_FOLLOWING)) : rows.findLast((row) => isAt(row, Node.DOCUMENT_POSITION_PRECEDING))
    if (!next) return
    event.preventDefault()
    next.focus()
  }

  return (
    <Page
      wide
      title={heading}
      description={<span role="status" className="block max-w-[36rem] [overflow-wrap:anywhere]">
        {searching && <Spinner className="mr-2 inline-block" />}
        <span className="sr-only">{heading} </span>
        {results.groups.length > 1 && `Across ${countVideos(results.groups.length)} · `}“{query}”
      </span>}
      aside={
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup type="single" value={mode} aria-label="Match by" onValueChange={(value) => { if (value) setFilters({ mode: value as SearchMode }) }}>
            <ToggleGroupItem value="hybrid" title="Combines exact words with similar meaning">Best match</ToggleGroupItem>
            <ToggleGroupItem value="keyword">Exact words</ToggleGroupItem>
            <ToggleGroupItem value="semantic">Similar meaning</ToggleGroupItem>
          </ToggleGroup>
        </div>
      }
    >
      {scope.label && (
        <div className="flex items-center justify-between gap-4 border-b pb-3 mb-4">
          <p className="min-w-0 [overflow-wrap:anywhere]"><span className="mr-2 text-muted-foreground">{scope.name ? "Searching only in" : "Recording date"}</span>{scope.label}</p>
          {reset}
        </div>
      )}
      {mode !== "keyword" && meaning?.status === "installed" && coverage && !error && (
        !coverage.available ? <p className="mb-4 text-muted-foreground">{mode === "semantic" ? "Switch to Exact words to search the transcript." : "Search by meaning is unavailable. Showing word matches only."}</p>
          : coverage.ready < coverage.total && <p className="mb-4 text-muted-foreground">Search by meaning is ready for {coverage.ready.toLocaleString()} of {coverage.total.toLocaleString()} passages. Check Activity for progress.</p>
      )}
      {titles.length > 0 && (
        <section aria-label="Videos with this name" className="mb-8">
          <div className="flex items-baseline gap-3 [&:not(:empty)]:mb-3">
            {!empty && <h2 className="text-base">In the name or folder</h2>}
            {titles.length > 4 && <Button variant="link" onClick={() => setShowAllTitles((current) => !current)}>{showAllTitles ? "Show fewer" : `Show all ${titles.length}`}</Button>}
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-x-5 gap-y-5">
            {(showAllTitles ? titles : titles.slice(0, 4)).map((item) => <VideoCard key={item.id} media={item} pipeline={pipelines.get(item.id)} />)}
          </div>
        </section>
      )}

      {!searching && error !== null && (
        <EmptyState title="Your videos weren’t searched" className={titles.length > 0 ? "border-t" : ""} action={<Button variant="outline" onClick={() => void runSearch()}><RotateCw />Try again</Button>}>{error}</EmptyState>
      )}
      {empty && !titles.length && (
        <div className="mb-6 text-muted-foreground">
          {learning && mode !== "keyword" ? "CutScout is still preparing search by meaning. New matches will appear here."
            : needsMeaning ? "Best match searched the words in your transcripts. Add search by meaning to find other ways of saying it."
            : scope.label ? "Try searching the whole library or changing the filters."
            : mode === "semantic" ? "Try another way of saying it, or search for exact words."
            : mode === "keyword" ? "Try fewer words or switch to Best match."
            : "Try fewer words or another way of saying it."}
        </div>
      )}
      {!searching && !error && (needsMeaning || empty) && <SearchSetup context={needsMeaning ? "meaning" : "words"} />}

      {/* Arrow keys move between moments. */}
      <div ref={list} role="presentation" onKeyDown={moveFocus} className={searching ? "opacity-50" : undefined}>
        {results.groups.length > 0 && titles.length > 0 && <h2 className="mb-1 text-base">In the transcript</h2>}
        {results.groups.map((group) => <ResultGroup key={group.mediaId} group={group} query={query} />)}
        {more.length > 0 && (
          <section className="mt-3 border-t pt-5" aria-label="Other possibilities">
            <h2 className="text-base">Other possibilities</h2>
            <p className="text-muted-foreground">These lines are less likely to match your search.</p>
            {more.map((group) => <ResultGroup expandAll key={group.mediaId} group={group} query={query} />)}
          </section>
        )}
      </div>
      {!searching && results.weaker.length > 0 && (
        <div className="mt-5 flex justify-center gap-3">
          {extra < results.weaker.length && (
            <Button variant="outline" onClick={() => {
              const previous = new Set(list.current?.querySelectorAll("[data-hit]"))
              flushSync(() => setExtra((count) => count + 5))
              const added = [...list.current?.querySelectorAll<HTMLElement>("[data-hit]") ?? []].find((row) => !previous.has(row))
              added?.focus()
            }}><ChevronDown />{extra ? "Show more" : "Explore other possibilities"}</Button>
          )}
          {extra > 0 && <Button variant="ghost" onClick={() => setExtra(0)}>Hide other possibilities</Button>}
        </div>
      )}
    </Page>
  )
}

const collapsedMoments = 4

function ResultGroup({ group, query, expandAll = false }: { group: SearchVideoGroup; query: string; expandAll?: boolean }): React.JSX.Element {
  const openVideo = useApp((state) => state.openVideo)
  const media = useApp((state) => state.mediaById.get(group.mediaId))
  const durationMs = media?.durationMs ?? 0
  const captions = !!youtubeId(group.mediaId)
  const { name, episode } = videoTitle(group.title)
  const best = group.hits[0]!.startMs
  const section = useRef<HTMLElement>(null)
  const [pointedMs, setPointedMs] = useState<number | null>(null)
  // Another match mode or date can leave the pointed hit out of the results.
  const activeMs = group.hits.some((hit) => hit.startMs === pointedMs) ? pointedMs : null
  const [expanded, setExpanded] = useState(false)
  const shown = expanded || expandAll ? group.hits : group.hits.slice(0, collapsedMoments)
  const hidden = group.hits.length - shown.length

  function open(startMs: number): void {
    // Closing the video goes back to the line, also when its picture or mark was clicked.
    const line = section.current?.querySelector(`[data-hit="${startMs}"]`)
    openVideo({ mediaId: group.mediaId, title: group.title, initialMs: startMs, markers: group.hits, query }, line ?? undefined)
  }

  function showRest(): void {
    flushSync(() => setExpanded(true))
    section.current?.querySelectorAll<HTMLElement>("[data-hit]")[collapsedMoments]?.focus()
  }

  return (
    <section ref={section} aria-label={group.title} className={cn("border-b py-5 last:border-b-0", !captions && "grid grid-cols-[14rem_minmax(0,1fr)] gap-6 max-[1100px]:grid-cols-[10rem_minmax(0,1fr)] max-[1100px]:gap-4")}>
      {!captions && <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => open(activeMs ?? best)} className="self-start">
        <VideoFrame mediaId={group.mediaId} atMs={activeMs ?? best} className="aspect-video rounded-lg ring-1 ring-border">
          <span className="timecode absolute right-1.5 bottom-1.5 rounded-sm bg-black/75 px-1.5 text-xs text-white">{formatTimestamp(activeMs ?? best)}</span>
        </VideoFrame>
      </button>}
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          {episode && <span className="timecode shrink-0 rounded-sm bg-selected px-2 py-0.5">{episode}</span>}
          <h3 className="min-w-0 truncate text-base" title={group.title}>{name}</h3>
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            {captions ? <><Captions className="size-4" />YouTube · Transcript only</> : media && canOfferClip(media) && <><Scissors className="size-3.5" />Clip available</>}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">{formatDate(group.createdAtMs)}</span>
        </div>
        <MomentStrip
          className="my-1.5"
          durationMs={durationMs}
          activeMs={activeMs}
          moments={group.hits.map((hit) => ({ startMs: hit.startMs, label: hit.transcriptExcerpt }))}
          onOpen={open}
          onHover={setPointedMs}
        />
        <ul>
          {shown.map((hit) => <ResultLine key={hit.startMs} hit={hit} query={query} active={activeMs === hit.startMs} onActive={setPointedMs} onOpen={() => open(hit.startMs)} />)}
        </ul>
        {hidden > 0 && <Button variant="link" className="mt-1 ml-2" onClick={showRest}>{hidden} more in this video</Button>}
      </div>
    </section>
  )
}

function ResultLine({ hit, query, active, onActive, onOpen }: { hit: SearchHit; query: string; active: boolean; onActive: (startMs: number | null) => void; onOpen: () => void }): React.JSX.Element {
  const copy = getSearchResultCopy(hit.transcriptExcerpt, hit.summary)
  const note = matchLabel(hit.matchReasons)
  const wordsMatch = splitQueryMatches(copy.transcript, query).some((part) => part.match)
  return (
    <li className="group relative -mx-2 flex items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-hover" onPointerEnter={() => onActive(hit.startMs)} onPointerLeave={() => onActive(null)}>
      <button type="button" data-hit={hit.startMs} onClick={onOpen} onFocus={() => onActive(hit.startMs)} className="grid min-w-0 flex-1 grid-cols-[3.75rem_minmax(0,1fr)] text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-info">
        <span className="timecode">{formatTimestamp(hit.startMs)}</span>
        <span className="line-clamp-2 text-pretty"><Highlight text={copy.transcript} query={query} /></span>
        {!wordsMatch && copy.summary && <span className="col-start-2 mt-0.5 line-clamp-1 text-muted-foreground"><Highlight text={copy.summary} query={query} /></span>}
      </button>
      {note && <Badge className="mt-0.5">{note}</Badge>}
      <VideoMenu mediaId={hit.mediaId} title={`${cleanMediaTitle(hit.title)} at ${formatTimestamp(hit.startMs)}`} atMs={hit.startMs} className={active || youtubeId(hit.mediaId) ? "relative z-10 -my-1" : "relative z-10 -my-1 opacity-0 focus-visible:opacity-100"} />
    </li>
  )
}
