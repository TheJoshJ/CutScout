/** Older dates come from clocks that were never set, and older numbers in names are not dates. */
const firstYear = 1990

/** "20261104", "2026-11-04" or "2026_11_04", and a time such as "20-15-33" when one follows. */
const leadingDate = /^(\d{4})([-_]?)(\d{2})\2(\d{2})(?:[ T_-]*(\d{2})[-_.:]?(\d{2})[-_.:]?(\d{2}))?(?!\d)/

/**
 * When a video was recorded. Windows gives a copied file a new creation time and
 * an edited one a new change time, so a date in the name wins, then the earlier
 * of the two.
 */
export function recordedAt(fileName: string, times: { birthtimeMs: number; mtimeMs: number }): number {
  const named = dateInName(fileName)
  if (named !== null) return named
  const known = [times.birthtimeMs, times.mtimeMs].filter((time) => new Date(time).getFullYear() >= firstYear)
  return Math.round(known.length > 0 ? Math.min(...known) : times.mtimeMs)
}

function dateInName(fileName: string): number | null {
  const match = leadingDate.exec(fileName)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[3]), Number(match[4])]
  const date = new Date(year, month - 1, day)
  // JavaScript turns February 30 into March 2.
  if (year < firstYear || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  const [hours, minutes, seconds] = [Number(match[5] ?? 0), Number(match[6] ?? 0), Number(match[7] ?? 0)]
  if (hours < 24 && minutes < 60 && seconds < 60) date.setHours(hours, minutes, seconds)
  return date.getTime()
}
