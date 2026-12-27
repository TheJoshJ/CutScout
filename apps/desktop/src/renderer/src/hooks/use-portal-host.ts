import { useSyncExternalStore } from "react"

/** Where menus, tooltips and messages go. In full screen only the full-screen element is drawn, so they have to be inside it. */
export function usePortalHost(): HTMLElement {
  return useSyncExternalStore(subscribe, () => document.fullscreenElement as HTMLElement | null) ?? document.body
}

function subscribe(notify: () => void): () => void {
  document.addEventListener("fullscreenchange", notify)
  return () => document.removeEventListener("fullscreenchange", notify)
}
