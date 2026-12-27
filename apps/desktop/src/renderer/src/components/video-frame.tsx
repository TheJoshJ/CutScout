import { useEffect, useState } from "react"
import { Captions, Film } from "lucide-react"
import { youtubeId } from "@vod-search/contracts"
import { cn } from "@/lib/utils"
import { useApp } from "@/state/app-store"

/** The address of one frame, which changes when the file does. */
export function useThumbnailUrl(mediaId: string, atMs: number): string {
  const version = useApp((state) => state.mediaById.get(mediaId)?.modifiedAtMs ?? 0)
  return window.vodSearch.media.thumbnailUrl(mediaId, atMs, version)
}

/** A still from a video. The previous still stays up until the next one has loaded. */
export function VideoFrame({ mediaId, atMs, className, fit = "cover", children }: {
  mediaId: string
  atMs: number
  className?: string
  fit?: "cover" | "contain"
  children?: React.ReactNode
}): React.JSX.Element {
  const src = useThumbnailUrl(mediaId, atMs)
  const [shown, setShown] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => setShown(null), [mediaId])
  if (youtubeId(mediaId)) {
    return (
      <div className={cn("relative grid place-content-center gap-1 bg-well text-center text-xs text-muted-foreground", className)}>
        <Captions className="mx-auto size-5" />YouTube
        {children}
      </div>
    )
  }
  return (
    <div className={cn("relative overflow-hidden bg-well", className)}>
      {failed === src && !shown && <Film aria-hidden="true" className="absolute top-1/2 left-1/2 size-5 -translate-1/2 text-muted-foreground/60" />}
      {shown && shown !== src && <img src={shown} alt="" className={cn("absolute inset-0 size-full", fit === "cover" ? "object-cover" : "object-contain")} />}
      {failed !== src && (
        <img
          key={src}
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setShown(src)}
          onError={() => setFailed(src)}
          className={cn("absolute inset-0 size-full transition-opacity duration-150", fit === "cover" ? "object-cover" : "object-contain", shown === src ? "opacity-100" : "opacity-0")}
        />
      )}
      {children}
    </div>
  )
}

/** A point early enough to be cheap to read and late enough to skip a black opening frame. */
export function coverMs(durationMs: number | null): number {
  return Math.round(Math.min(60_000, (durationMs ?? 0) * 0.1))
}
