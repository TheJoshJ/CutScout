export interface TranscriptFollowGeometry {
  containerTop: number
  containerHeight: number
  rowTop: number
  rowHeight: number
  scrollTop: number
}

export function getTranscriptFollowScrollTop({
  containerTop,
  containerHeight,
  rowTop,
  rowHeight,
  scrollTop
}: TranscriptFollowGeometry): number | null {
  const rowBottom = rowTop + rowHeight
  const safeTop = containerTop + containerHeight * 0.18
  const safeBottom = containerTop + containerHeight * 0.82

  if (rowTop >= safeTop && rowBottom <= safeBottom) return null

  const preferredCenter = containerTop + containerHeight * 0.35
  const rowCenter = rowTop + rowHeight / 2
  return Math.max(0, scrollTop + rowCenter - preferredCenter)
}
