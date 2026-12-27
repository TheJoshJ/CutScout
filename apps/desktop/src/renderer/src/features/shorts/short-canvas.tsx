import { useCallback, useEffect, useRef, useState } from "react"
import type { ShortFormProject } from "@vod-search/contracts"
import { useThumbnailUrl } from "@/components/video-frame"
import { cn } from "@/lib/utils"
import { drawShort, type Picture } from "./short-form-canvas"

/** Loads one frame of a recording. The previous one is kept until the next has loaded. */
export function useStill(mediaId: string, atMs: number): Picture | null {
  const src = useThumbnailUrl(mediaId, atMs)
  const [picture, setPicture] = useState<Picture | null>(null)
  useEffect(() => {
    const image = new Image()
    image.onload = () => setPicture({ image, width: image.naturalWidth, height: image.naturalHeight })
    image.src = src
    return () => { image.onload = null }
  }, [src])
  return picture
}

/**
 * A canvas as sharp as the screen it is on. It draws again whenever `draw`
 * changes, it is resized, or `subscribe` reports something new.
 */
export function ShortCanvas({ draw, subscribe, label, className }: {
  draw: (canvas: HTMLCanvasElement) => void
  subscribe?: (listener: () => void) => () => void
  label: string
  className?: string
}): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const paint = (): void => {
      const width = Math.round(canvas.clientWidth * window.devicePixelRatio)
      const height = Math.round(canvas.clientHeight * window.devicePixelRatio)
      if (width === 0 || height === 0) return
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      draw(canvas)
    }
    paint()
    const observer = new ResizeObserver(paint)
    observer.observe(canvas)
    const stop = subscribe?.(paint)
    return () => { observer.disconnect(); stop?.() }
  }, [draw, subscribe])
  return <canvas ref={ref} role="img" aria-label={label} className={className} />
}

/** The opening frame of a short, with its first caption. */
export function ShortStill({ project, className }: { project: ShortFormProject; className?: string }): React.JSX.Element {
  const picture = useStill(project.mediaId, project.startMs)
  const draw = useCallback((canvas: HTMLCanvasElement) => {
    const firstCaption = project.captions.find((cue) => cue.text.trim() && cue.endMs > project.startMs && cue.startMs < project.endMs)
    drawShort(canvas, picture, project, Math.max(project.startMs, firstCaption?.startMs ?? 0))
  }, [project, picture])
  return <ShortCanvas draw={draw} label={`Opening frame of ${project.title}`} className={cn("aspect-9/16 w-full", className)} />
}
