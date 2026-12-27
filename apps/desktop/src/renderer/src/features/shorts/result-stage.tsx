import { useCallback, useMemo, useRef } from "react"
import { shortFormFrame, shortFormPanels, type ShortFormProject } from "@vod-search/contracts"
import { useClock, type Player } from "@/features/review/use-player"
import { cn } from "@/lib/utils"
import { ShortCanvas } from "./short-canvas"
import { captionAt, captionBounds, drawShort, type Picture } from "./short-form-canvas"

/** The finished short, drawn live. The caption and the seam between two pictures can be dragged. */
export function ResultStage({ project, player, getPicture, onCaptionMove, onSeamMove }: {
  project: ShortFormProject
  player: Player
  /** The frame to draw from right now. Changes identity when a new still arrives. */
  getPicture: () => Picture | null
  onCaptionMove: (positionY: number) => void
  onSeamMove: (contentFraction: number) => void
}): React.JSX.Element {
  const { clock } = player
  const draw = useCallback((canvas: HTMLCanvasElement) => drawShort(canvas, getPicture(), project, clock.getState().ms), [getPicture, project, clock])
  return (
    <div className="relative aspect-9/16 shrink-0 self-start overflow-hidden rounded-lg bg-black ring-1 ring-border" style={{ width: "min(54cqw, 56.25cqh)" }}>
      <ShortCanvas draw={draw} subscribe={clock.subscribe} label="Preview of the short" className="size-full" />
      <CaptionHandle project={project} player={player} onMove={onCaptionMove} />
      {project.layout.mode === "split" && <SeamHandle project={project} onMove={onSeamMove} />}
    </div>
  )
}

function CaptionHandle({ project, player, onMove }: { project: ShortFormProject; player: Player; onMove: (positionY: number) => void }): React.JSX.Element | null {
  const shownId = useClock(player, (ms) => captionAt(project, ms)?.id)
  const bounds = useMemo(() => {
    const cue = project.captions.find((item) => item.id === shownId)
    return cue ? captionBounds(cue, project.captionStyle) : null
  }, [project.captions, project.captionStyle, shownId])
  if (!bounds) return null
  return (
    <VerticalHandle
      label="Caption position"
      value={project.captionStyle.positionY}
      min={0.12}
      max={0.9}
      onMove={onMove}
      className="inset-x-[3%] rounded-md outline-2 -outline-offset-1 outline-transparent outline-dashed hover:outline-white/80 active:outline-white"
      style={{ top: `${bounds.top * 100}%`, height: `${bounds.height * 100}%` }}
    />
  )
}

function SeamHandle({ project, onMove }: { project: ShortFormProject; onMove: (contentFraction: number) => void }): React.JSX.Element {
  const { faceFirst } = project.layout
  const seam = shortFormPanels(project.layout)[0]!.height / shortFormFrame.height
  return (
    <VerticalHandle
      label="Height of the top picture"
      value={seam}
      min={faceFirst ? 0.18 : 0.4}
      max={faceFirst ? 0.6 : 0.82}
      // Rounded again: 1 - 0.18 is a little more than 0.82, the most a short may have.
      onMove={(value) => onMove(faceFirst ? Math.round((1 - value) * 1_000) / 1_000 : value)}
      className="right-2 h-7 w-10 -translate-y-1/2"
      style={{ top: `${seam * 100}%` }}
    >
      <span className="absolute top-1/2 left-1/2 h-2 w-8 -translate-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" />
    </VerticalHandle>
  )
}

/** Something on the preview that slides up and down. `value` is a share of the frame's height. */
function VerticalHandle({ label, value, min, max, onMove, className, style, children }: {
  label: string
  value: number
  min: number
  max: number
  onMove: (value: number) => void
  className: string
  style: React.CSSProperties
  children?: React.ReactNode
}): React.JSX.Element {
  const drag = useRef<{ y: number; value: number; height: number } | null>(null)
  const move = (next: number): void => onMove(Math.round(Math.max(min, Math.min(max, next)) * 1_000) / 1_000)
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={Math.round(min * 100)}
      aria-valuemax={Math.round(max * 100)}
      aria-valuenow={Math.round(value * 100)}
      aria-valuetext={`${Math.round(value * 100)}% from the top`}
      className={cn("absolute cursor-ns-resize touch-none", className)}
      style={style}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { y: event.clientY, value, height: event.currentTarget.parentElement!.clientHeight }
      }}
      onPointerMove={(event) => { if (drag.current) move(drag.current.value + (event.clientY - drag.current.y) / drag.current.height) }}
      onPointerUp={() => { drag.current = null }}
      onPointerCancel={() => { drag.current = null }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 0.05 : 0.01
        if (event.key === "ArrowUp" || event.key === "ArrowLeft") move(value - step)
        else if (event.key === "ArrowDown" || event.key === "ArrowRight") move(value + step)
        else return
        event.preventDefault()
      }}
    >
      {children}
    </div>
  )
}
