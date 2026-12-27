import { formatTimestamp } from "@/lib/format"
import { cn } from "@/lib/utils"

export interface Moment {
  startMs: number
  label: string
}

/**
 * A whole video drawn as one line, with a grease-pencil tick at each moment.
 * Shows at a glance whether matches are spread out or packed together.
 */
export function MomentStrip({ moments, durationMs, activeMs, onOpen, onHover, className }: {
  moments: Moment[]
  durationMs: number
  activeMs?: number | null
  onOpen: (startMs: number) => void
  onHover?: (startMs: number | null) => void
  className?: string
}): React.JSX.Element {
  const length = Math.max(1, durationMs, ...moments.map((moment) => moment.startMs))
  return (
    <div className={cn("relative h-5", className)}>
      <div aria-hidden="true" className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-selected" />
      {moments.map((moment) => (
        <button
          key={moment.startMs}
          type="button"
          tabIndex={-1}
          title={`${formatTimestamp(moment.startMs)}  ${moment.label}`}
          aria-label={`Open at ${formatTimestamp(moment.startMs)}`}
          onClick={() => onOpen(moment.startMs)}
          onPointerEnter={() => onHover?.(moment.startMs)}
          onPointerLeave={() => onHover?.(null)}
          className="group absolute inset-y-0 w-3 -translate-x-1/2"
          style={{ left: `${moment.startMs / length * 100}%` }}
        >
          <span className={cn("absolute inset-y-0.5 left-1/2 w-1 -translate-x-1/2 -skew-x-12 rounded-full bg-mark ring-1 ring-background transition-transform group-hover:scale-y-125", activeMs === moment.startMs && "scale-125")} />
        </button>
      ))}
    </div>
  )
}
