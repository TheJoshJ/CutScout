import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { CircleAlert, CircleCheck, Info, X } from "lucide-react"
import type { Toast } from "@/app-types"
import { Button } from "@/components/ui/button"
import { usePortalHost } from "@/hooks/use-portal-host"
import { cn } from "@/lib/utils"
import { useApp } from "@/state/app-store"

const icons = {
  success: <CircleCheck className="size-4 shrink-0 text-success" />,
  error: <CircleAlert className="size-4 shrink-0 text-destructive" />,
  info: <Info className="size-4 shrink-0 text-info" />
}

/**
 * Narrow enough to stay over the side column of a video or a short, whose own
 * controls sit left of it. In full screen, which has no column, at the top.
 */
export function Toaster(): React.JSX.Element {
  const toasts = useApp((state) => state.toasts)
  const host = usePortalHost()
  return createPortal(
    <section aria-label="Notifications" className={cn("pointer-events-none fixed right-4 z-60 flex w-[19rem] flex-col gap-2 max-[1200px]:w-[15rem]", host === document.body ? "bottom-4" : "top-4")}>
      {toasts.map((toast) => <ToastCard key={toast.id} toast={toast} />)}
    </section>,
    host
  )
}

function ToastCard({ toast }: { toast: Toast }): React.JSX.Element {
  const dismissToast = useApp((state) => state.dismissToast)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const held = hovered || focused
  // Something to read twice or to click needs longer than "Saved".
  const lifetimeMs = toast.tone === "error" || toast.action ? 12_000 : 5_000
  useEffect(() => {
    if (held) return
    const timer = setTimeout(() => dismissToast(toast.id), lifetimeMs)
    return () => clearTimeout(timer)
  }, [held, lifetimeMs, dismissToast, toast.id])
  return (
    <div
      role={toast.tone === "error" ? "alert" : "status"}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      className="pointer-events-auto flex animate-in gap-2.5 rounded-lg bg-popover py-2.5 pr-2 pl-3 shadow-float duration-150 fade-in-0 slide-in-from-bottom-2"
    >
      <span className="mt-0.5">{icons[toast.tone]}</span>
      <div className="min-w-0 flex-1 self-center">
        <p className="font-[560]">{toast.title}</p>
        {toast.detail && <p className="max-h-24 overflow-y-auto text-muted-foreground [overflow-wrap:anywhere]">{toast.detail}</p>}
        {toast.action && <Button variant="link" className="mt-1" onClick={() => { toast.action?.run(); dismissToast(toast.id) }}>{toast.action.label}</Button>}
      </div>
      <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => dismissToast(toast.id)}><X /></Button>
    </div>
  )
}
