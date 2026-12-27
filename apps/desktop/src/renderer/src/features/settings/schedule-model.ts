import { nextProcessingWindowStart, type ProcessingWindow } from "@vod-search/contracts"
import { formatNextScheduleStart } from "@/lib/format"

export function minuteToTime(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`
}

/** Null while a time field is empty or only partly filled in. */
export function timeToMinute(value: string): number | null {
  const parts = /^(\d{2}):(\d{2})$/.exec(value)
  return parts ? Number(parts[1]) * 60 + Number(parts[2]) : null
}

/** One sentence saying when this kind of work may run next. Null when it may always run. */
export function describeWindow(window: ProcessingWindow, at: Date): string | null {
  if (!window.enabled) return null
  if (window.startMinute === window.endMinute) return "Both times are the same, so this runs at any time."
  const next = nextProcessingWindowStart(window, at)
  if (next) {
    const text = formatNextScheduleStart(next, at)
    return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`
  }
  const end = new Date(at)
  end.setHours(Math.floor(window.endMinute / 60), window.endMinute % 60, 0, 0)
  return `Can run now, until ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(end)}.`
}
