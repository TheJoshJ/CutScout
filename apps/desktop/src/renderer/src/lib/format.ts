export interface DateRange {
  createdAfterMs?: number
  createdBeforeMs?: number
}

/** From the start of one day to the end of another. Skips a date whose year is still being typed, such as 0202. */
export function dateRange(from: string, to: string): DateRange {
  return {
    ...(from >= "1971" ? { createdAfterMs: localDateStart(from) } : {}),
    ...(to >= "1971" ? { createdBeforeMs: localDateStart(to, 1) - 1 } : {})
  }
}

function localDateStart(value: string, daysLater = 0): number {
  const [year, month, day] = value.split("-").map(Number)
  return new Date(year!, month! - 1, day! + daysLater).getTime()
}

export function formatTimestamp(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = seconds % 60
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`
}

/** Like formatTimestamp, with tenths of a second for trimming. */
export function formatPreciseTimestamp(milliseconds: number): string {
  const tenths = Math.max(0, Math.round(milliseconds / 100))
  return `${formatTimestamp(Math.floor(tenths / 10) * 1000)}.${tenths % 10}`
}

export function formatDuration(milliseconds: number): string {
  const hours = milliseconds / 3_600_000
  if (hours >= 1) return hours.toLocaleString(undefined, { style: "unit", unit: "hour", unitDisplay: "long", maximumFractionDigits: 1 })
  const minutes = Math.round(milliseconds / 60_000)
  if (milliseconds >= 60_000) return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`
  const seconds = Math.round(milliseconds / 1000)
  return `${seconds} ${seconds === 1 ? "second" : "seconds"}`
}

export function formatDate(milliseconds: number): string {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(milliseconds)
}

export function formatRelative(milliseconds: number): string {
  const minutes = Math.max(0, Math.round((Date.now() - milliseconds) / 60_000))
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 1_440) return `${Math.round(minutes / 60)}h ago`
  return `${Math.round(minutes / 1_440)}d ago`
}

export function formatNextScheduleStart(next: Date, now = new Date()): string {
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const sameDay = next.toDateString() === now.toDateString()
  const nextDay = next.toDateString() === tomorrow.toDateString()
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(next)
  if (sameDay) return `starts at ${time}`
  if (nextDay) return `starts tomorrow at ${time}`
  return `starts ${new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(next)}`
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.round(bytes / 1024)} KB`
}
