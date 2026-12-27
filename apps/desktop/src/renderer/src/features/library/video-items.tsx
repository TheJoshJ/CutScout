import { memo } from "react"
import { youtubeId, type MediaAsset } from "@vod-search/contracts"
import { Captions, Scissors } from "lucide-react"
import { coverMs, VideoFrame } from "@/components/video-frame"
import { Progress } from "@/components/ui/progress"
import { formatBytes, formatDate, formatTimestamp } from "@/lib/format"
import { canOfferClip, videoTitle } from "@/lib/library"
import { describeMedia, type MediaPipeline, type MediaStatus } from "@/lib/pipeline"
import { cleanMediaTitle } from "@/lib/search-workflow"
import { cn } from "@/lib/utils"
import { useApp } from "@/state/app-store"
import { VideoMenu } from "./video-menu"

interface VideoItemProps {
  media: MediaAsset
  pipeline: MediaPipeline | undefined
}

export const VideoCard = memo(function VideoCard({ media, pipeline }: VideoItemProps): React.JSX.Element {
  const openVideo = useApp((state) => state.openVideo)
  if (youtubeId(media.id)) return <CaptionItem media={media} grid />
  const title = cleanMediaTitle(media.displayName)
  const status = describeMedia(media, pipeline)
  return (
    <article className="group relative min-w-0">
      <VideoFrame mediaId={media.id} atMs={coverMs(media.durationMs)} className={cn("aspect-video rounded-lg ring-1 ring-border transition-shadow group-hover:ring-muted-foreground", status.state === "missing" && "opacity-50 grayscale")}>
        {media.durationMs !== null && <span className="timecode absolute right-1.5 bottom-1.5 rounded-sm bg-black/75 px-1.5 text-xs text-white">{formatTimestamp(media.durationMs)}</span>}
        {status.progress !== null && <Progress value={status.progress} aria-label={`${status.label} ${title}`} className="absolute inset-x-0 bottom-0 rounded-none bg-black/60 [&>div]:rounded-none [&>div]:bg-white" />}
      </VideoFrame>
      <div className="mt-2 flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm" title={media.relativePath}>
            {/* The link covers the whole card; the menu sits above it. */}
            <button type="button" className="line-clamp-2 text-left [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-info" onClick={() => openVideo({ mediaId: media.id, title })}>{title}</button>
          </h3>
          <p className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
            <span className="truncate">{status.state === "searchable" ? formatDate(media.createdAtMs) : <StatusText status={status} />}</span>
            {canOfferClip(media) && <ClipLabel />}
          </p>
        </div>
        <VideoMenu mediaId={media.id} title={title} disabled={media.availability === "missing"} className="relative z-10 -mt-0.5 -mr-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100" />
      </div>
    </article>
  )
})

export const VideoRow = memo(function VideoRow({ media, pipeline }: VideoItemProps): React.JSX.Element {
  const openVideo = useApp((state) => state.openVideo)
  if (youtubeId(media.id)) return <CaptionItem media={media} />
  const title = cleanMediaTitle(media.displayName)
  const status = describeMedia(media, pipeline)
  return (
    <article className="group relative -mx-2 grid grid-cols-[6rem_minmax(0,1fr)_10rem_7rem_4.5rem_4.5rem_1.75rem] items-center gap-4 rounded-lg px-2 py-1.5 hover:bg-hover max-[1100px]:grid-cols-[6rem_minmax(0,1fr)_8rem_4.5rem_1.75rem]">
      <VideoFrame mediaId={media.id} atMs={coverMs(media.durationMs)} className={cn("aspect-video rounded-md", status.state === "missing" && "opacity-50 grayscale")} />
      <div className="min-w-0">
        <h3 className="truncate text-sm font-[560]">
          <button type="button" className="max-w-full truncate text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-info" onClick={() => openVideo({ mediaId: media.id, title })}>{title}</button>
        </h3>
        <p className="flex items-center gap-2 text-xs text-muted-foreground" title={media.relativePath}>
          {canOfferClip(media) && <ClipLabel />}
          <span className="truncate">{media.relativePath}</span>
        </p>
      </div>
      <span className="truncate text-xs"><StatusText status={status} /></span>
      <span className="text-xs text-muted-foreground max-[1100px]:hidden">{formatDate(media.createdAtMs)}</span>
      <span className="timecode text-right text-xs text-muted-foreground max-[1100px]:hidden">{formatBytes(media.sizeBytes)}</span>
      <span className="timecode text-right text-xs">{media.durationMs === null ? "–" : formatTimestamp(media.durationMs)}</span>
      <VideoMenu mediaId={media.id} title={title} disabled={media.availability === "missing"} className="relative z-10 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100" />
    </article>
  )
})

function ClipLabel(): React.JSX.Element {
  return <span className="inline-flex shrink-0 items-center gap-1"><Scissors className="size-3.5" />Clip available</span>
}

/** A saved transcript has no still or file size. Give that space to its title and episode. */
function CaptionItem({ media, grid = false }: { media: MediaAsset; grid?: boolean }): React.JSX.Element {
  const openVideo = useApp((state) => state.openVideo)
  const { title, episode, name } = videoTitle(media.displayName)
  return (
    <article className={cn("group relative", grid
      ? "flex min-h-36 flex-col gap-3 rounded-lg border bg-card p-3 hover:border-input"
      : "grid grid-cols-[5rem_minmax(0,1fr)_7rem_4.5rem_1.75rem] items-center gap-4 border-b px-2 py-2.5 hover:bg-hover")}>
      <div className="flex items-center justify-between gap-2">
        {episode
          ? <span className="timecode truncate rounded-sm bg-selected px-2 py-1 text-base" title={episode}>{episode}</span>
          : <Captions className="size-5 text-muted-foreground" />}
        {grid && <VideoMenu mediaId={media.id} title={title} className="relative z-10" />}
      </div>
      <div className="min-w-0">
        <h3 className="text-base">
          <button type="button" title={title} aria-label={`Read transcript for ${title}`} className={cn("block w-full text-left after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-info", grid ? "line-clamp-3 [overflow-wrap:anywhere]" : "truncate")} onClick={() => openVideo({ mediaId: media.id, title })}>{name}</button>
        </h3>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {episode && <Captions className="size-3.5" />}YouTube · Transcript only
        </p>
      </div>
      {grid ? (
        <div className="mt-auto flex items-center justify-between text-xs text-muted-foreground">
          <span>{formatDate(media.createdAtMs)}</span>
          {media.durationMs !== null && <span className="timecode">{formatTimestamp(media.durationMs)}</span>}
        </div>
      ) : (
        <>
          <span className="text-xs text-muted-foreground">{formatDate(media.createdAtMs)}</span>
          <span className="timecode text-right">{media.durationMs === null ? "–" : formatTimestamp(media.durationMs)}</span>
          <VideoMenu mediaId={media.id} title={title} className="relative z-10" />
        </>
      )}
    </article>
  )
}

function StatusText({ status }: { status: MediaStatus }): React.JSX.Element {
  const urgent = status.state === "attention" || status.state === "missing"
  return <span className={urgent ? "text-destructive" : "text-muted-foreground"}>{status.label}{status.progress ? ` ${status.progress}%` : ""}</span>
}
