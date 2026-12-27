import { useCallback, useEffect, useRef, useState } from "react"

/** Renders a long list in steps as the end of it scrolls near. `resetKey` starts over. */
export function useIncremental<T>(items: T[], step: number, resetKey: unknown): { visible: T[]; sentinel: (node: HTMLElement | null) => void } {
  const [count, setCount] = useState(step)
  const observer = useRef<IntersectionObserver | null>(null)
  useEffect(() => setCount(step), [resetKey, step])
  const sentinel = useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect()
    if (!node) return
    observer.current = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setCount((current) => current + step)
    }, { rootMargin: "800px" })
    observer.current.observe(node)
  }, [step])
  return { visible: items.length > count ? items.slice(0, count) : items, sentinel }
}
