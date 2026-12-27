import { useRef } from "react"
import { useApp, type AppStore } from "./app-store"

/**
 * Reads the store like useApp, but keeps the last answer while a video covers the
 * screen. A covered screen stays mounted, and must not redraw with every report
 * from the background work while a video plays.
 */
export function useAppUnlessCovered<T>(select: (state: AppStore) => T): T {
  const seen = useRef<AppStore | null>(null)
  return useApp((state) => {
    if (!state.openedVideo || !seen.current) seen.current = state
    return select(seen.current)
  })
}
