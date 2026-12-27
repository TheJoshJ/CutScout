import { useEffect, useSyncExternalStore } from "react"
import { useApp } from "@/state/app-store"

const systemDark = matchMedia("(prefers-color-scheme: dark)")

function useSystemDark(): boolean {
  return useSyncExternalStore((notify) => {
    systemDark.addEventListener("change", notify)
    return () => systemDark.removeEventListener("change", notify)
  }, () => systemDark.matches)
}

/** Applies the chosen theme to the page and to the native window buttons. */
export function useTheme(): void {
  const choice = useApp((state) => state.theme)
  const prefersDark = useSystemDark()
  const dark = choice === "dark" || (choice === "system" && prefersDark)
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark)
    void window.vodSearch.app.setTheme(dark ? "dark" : "light").catch(() => undefined)
  }, [dark])
}
