import { useId, useRef } from "react"
import type { NormalizedVideoRect, ShortFormLayout } from "@vod-search/contracts"
import { cn } from "@/lib/utils"
import { cropAspect, moveCrop, resizeCrop, visibleCrop } from "./short-form-project"

export type CropSource = "contentRect" | "faceRect"

/** The recording, with a box around each part that goes into the short. */
export function SourceStage({ layout, sourceAspect, onChange, children }: {
  layout: ShortFormLayout
  /** Width over height of the recording. */
  sourceAspect: number
  onChange: (source: CropSource, rect: NormalizedVideoRect) => void
  children: React.ReactNode
}): React.JSX.Element {
  const maskId = useId()
  const sources: CropSource[] = layout.mode === "single" ? ["contentRect"] : ["contentRect", "faceRect"]
  const crops = sources
    .map((source) => {
      const aspect = cropAspect(layout, source, sourceAspect)
      const label = layout.mode === "single" ? null : (source === "faceRect") === layout.faceFirst ? "Top" : "Bottom"
      return { source, aspect, label, rect: visibleCrop(layout[source], aspect) }
    })
    // The smaller box goes on top, so a box inside another can still be grabbed.
    .sort((left, right) => right.rect.width * right.rect.height - left.rect.width * left.rect.height)
  return (
    <div className="relative mx-auto overflow-hidden rounded-lg bg-black" style={{ aspectRatio: sourceAspect, width: `min(100%, ${sourceAspect * 55}cqh)` }}>
      {children}
      <svg aria-hidden="true" viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full">
        <mask id={maskId}>
          <rect width="1" height="1" fill="white" />
          {crops.map(({ source, rect }) => <rect key={source} {...rect} fill="black" />)}
        </mask>
        <rect width="1" height="1" fill="black" fillOpacity="0.62" mask={`url(#${maskId})`} />
      </svg>
      {crops.map((crop) => <CropBox key={crop.source} {...crop} onChange={(rect) => onChange(crop.source, rect)} />)}
    </div>
  )
}

const corners = [
  { x: 0, y: 0, className: "-top-0.5 -left-0.5 cursor-nwse-resize border-t-5 border-l-5" },
  { x: 1, y: 0, className: "-top-0.5 -right-0.5 cursor-nesw-resize border-t-5 border-r-5" },
  { x: 0, y: 1, className: "-bottom-0.5 -left-0.5 cursor-nesw-resize border-b-5 border-l-5" },
  { x: 1, y: 1, className: "-right-0.5 -bottom-0.5 cursor-nwse-resize border-r-5 border-b-5" }
]

function CropBox({ rect, aspect, label, onChange }: { rect: NormalizedVideoRect; aspect: number; label: string | null; onChange: (rect: NormalizedVideoRect) => void }): React.JSX.Element {
  const drag = useRef<{ x: number; y: number; stage: DOMRect; rect: NormalizedVideoRect; corner: typeof corners[number] | undefined } | null>(null)

  function begin(event: React.PointerEvent<HTMLElement>, corner?: typeof corners[number]): void {
    if (event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.clientX, y: event.clientY, stage: event.currentTarget.closest("[data-crop]")!.parentElement!.getBoundingClientRect(), rect, corner }
  }

  function move(event: React.PointerEvent): void {
    if (!drag.current) return
    event.stopPropagation()
    const { x, y, stage, rect: from, corner } = drag.current
    const byX = (event.clientX - x) / stage.width
    const byY = (event.clientY - y) / stage.height
    if (!corner) { onChange(moveCrop(from, byX, byY)); return }
    // Follow whichever direction the pointer moved further, but stop at the picture's edge.
    const grown = from.height + Math.max((corner.x ? byX : -byX) / aspect, corner.y ? byY : -byY)
    const room = Math.min((corner.x ? 1 - from.x : from.x + from.width) / aspect, corner.y ? 1 - from.y : from.y + from.height)
    onChange(resizeCrop(from, Math.min(grown, room), aspect, { x: 1 - corner.x, y: 1 - corner.y }))
  }

  function handleKeys(event: React.KeyboardEvent): void {
    const step = event.shiftKey ? 0.05 : 0.01
    const next = event.key === "ArrowLeft" ? moveCrop(rect, -step, 0)
      : event.key === "ArrowRight" ? moveCrop(rect, step, 0)
      : event.key === "ArrowUp" ? moveCrop(rect, 0, -step)
      : event.key === "ArrowDown" ? moveCrop(rect, 0, step)
      : event.key === "+" || event.key === "=" ? resizeCrop(rect, rect.height + 0.04, aspect)
      : event.key === "-" ? resizeCrop(rect, rect.height - 0.04, aspect)
      : null
    if (!next) return
    event.preventDefault()
    onChange(next)
  }

  return (
    <div
      data-crop
      role="group"
      tabIndex={0}
      aria-label={label ? `${label} picture` : "Picture area"}
      aria-roledescription="crop box"
      aria-description="Arrow keys move it, plus and minus resize it"
      className="group absolute cursor-move touch-none border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.5),inset_0_0_0_1px_rgb(0_0_0/0.35)]"
      style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` }}
      onKeyDown={handleKeys}
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={() => { drag.current = null }}
      onPointerCancel={() => { drag.current = null }}
    >
      {label && <span className="pointer-events-none absolute top-1/2 left-1/2 -translate-1/2 rounded-sm bg-black/75 px-1.5 text-xs text-white">{label}</span>}
      {corners.map((corner) => (
        <span key={corner.className} aria-hidden="true" onPointerDown={(event) => begin(event, corner)} className={cn("absolute size-4 border-white after:absolute after:-inset-2", corner.className)} />
      ))}
    </div>
  )
}
