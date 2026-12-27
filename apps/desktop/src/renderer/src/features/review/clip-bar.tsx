import { useEffect, useState } from "react"
import { Download, Play, Smartphone, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Spinner } from "@/components/ui/spinner"
import { Tooltip } from "@/components/ui/tooltip"
import { formatPreciseTimestamp } from "@/lib/format"
import { useApp } from "@/state/app-store"
import { minClipMs, moveEdge } from "./review-model"
import type { Player, TimeRange } from "./use-player"

const stepMs = 100

/** Trims and exports the clip marked on the timeline. The slider is zoomed in around it. */
export function ClipBar({ mediaId, player, range, onRangeChange, onMakeShort, onClose }: {
  mediaId: string
  player: Player
  range: TimeRange
  onRangeChange: (range: TimeRange) => void
  onMakeShort: () => void
  onClose: () => void
}): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  const notify = useApp((state) => state.notify)
  const [exporting, setExporting] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [zoom, setZoom] = useState(() => zoomAround(range, player.durationMs))
  // The scale holds still during a drag, then recentres on the result.
  useEffect(() => { if (!dragging) setZoom(zoomAround(range, player.durationMs)) }, [dragging, range, player.durationMs])

  async function exportClip(): Promise<void> {
    setExporting(true)
    const result = await attempt("The clip wasn’t exported", () => window.vodSearch.media.exportClip(mediaId, range.startMs, range.endMs))
    setExporting(false)
    const path = result?.path
    if (!path) return
    notify({
      tone: "success",
      title: "Clip exported",
      detail: path.split(/[\\/]/).at(-1)!,
      action: { label: "Show in folder", run: () => void attempt("The clip couldn’t be shown", () => window.vodSearch.clips.revealFile(path)) }
    })
  }

  return (
    <section aria-label="Clip" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-card p-2 pl-3">
      <div className="flex min-w-72 flex-1 items-center gap-3">
        <span className="timecode w-16 text-right">{formatPreciseTimestamp(range.startMs)}</span>
        <Slider
          value={[range.startMs, range.endMs]}
          min={zoom.startMs}
          max={zoom.endMs}
          step={stepMs}
          minStepsBetweenThumbs={minClipMs / stepMs}
          thumbLabels={["Clip start", "Clip end"]}
          className="[&_[data-slot=slider-range]]:bg-mark [&_[data-slot=slider-thumb]]:h-5 [&_[data-slot=slider-thumb]]:w-2.5 [&_[data-slot=slider-thumb]]:rounded-sm [&_[data-slot=slider-thumb]]:border-mark [&_[data-slot=slider-thumb]]:bg-mark"
          onValueChange={([startMs = range.startMs, endMs = range.endMs]) => {
            const edge = startMs !== range.startMs ? "start" : "end"
            onRangeChange(moveEdge(range, edge, edge === "start" ? startMs : endMs, player.durationMs))
            player.seek(edge === "start" ? startMs : endMs)
          }}
          onPointerDown={() => setDragging(true)}
          onPointerUp={() => setDragging(false)}
          onLostPointerCapture={() => setDragging(false)}
        />
        <span className="timecode w-16">{formatPreciseTimestamp(range.endMs)}</span>
      </div>
      <span className="timecode text-muted-foreground">{((range.endMs - range.startMs) / 1000).toFixed(1)}s long</span>
      <div className="ml-auto flex items-center gap-1.5">
        <Tooltip label="Play the clip" keys="Enter"><Button variant="ghost" disabled={player.failed} onClick={() => player.playRange(range)}><Play />Preview</Button></Tooltip>
        <Button variant="outline" onClick={onMakeShort}><Smartphone />Make a short</Button>
        <Button disabled={exporting} onClick={() => void exportClip()}>{exporting ? <Spinner /> : <Download />}{exporting ? "Exporting" : "Export MP4"}</Button>
        <Tooltip label="Discard clip" keys="Esc"><Button variant="ghost" size="icon" aria-label="Discard clip" onClick={onClose}><X /></Button></Tooltip>
      </div>
    </section>
  )
}

function zoomAround(range: TimeRange, durationMs: number): TimeRange {
  const padding = Math.max(5_000, (range.endMs - range.startMs) * 0.4)
  return {
    // The slider counts its steps from here, so a whole one keeps every key press the same size.
    startMs: Math.max(0, Math.floor((range.startMs - padding) / stepMs) * stepMs),
    endMs: Math.min(durationMs, range.endMs + padding)
  }
}
