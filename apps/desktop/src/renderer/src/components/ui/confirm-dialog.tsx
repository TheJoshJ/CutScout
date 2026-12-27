import { useRef } from "react"
import { AlertDialog as DialogPrimitive } from "radix-ui"
import { usePortalHost } from "@/hooks/use-portal-host"
import { Button } from "./button"

export function ConfirmDialog({ open, title, description, confirmLabel, cancelLabel = "Cancel", destructive = false, onConfirm, onOpenChange }: {
  open: boolean
  title: string
  description: React.ReactNode
  confirmLabel: string
  cancelLabel?: string
  destructive?: boolean
  onConfirm: () => void
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const opener = useRef<HTMLElement | null>(null)
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal container={usePortalHost()}>
        <DialogPrimitive.Overlay className="no-drag fixed inset-0 z-50 bg-black/45 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          onOpenAutoFocus={() => { opener.current = findOpener() }}
          onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus(opener.current) }}
          className="no-drag fixed top-1/2 left-1/2 z-50 w-[26rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-popover p-5 shadow-float outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0"
        >
          <DialogPrimitive.Title className="text-lg">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Description asChild><div className="mt-1.5 text-sm break-words text-muted-foreground">{description}</div></DialogPrimitive.Description>
          <div className="mt-5 flex justify-end gap-2">
            <DialogPrimitive.Cancel asChild><Button variant="outline">{cancelLabel}</Button></DialogPrimitive.Cancel>
            <DialogPrimitive.Action asChild><Button variant={destructive ? "destructive" : "default"} onClick={onConfirm}>{confirmLabel}</Button></DialogPrimitive.Action>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

/** What had focus when the dialog opened. A menu item is gone by the time it closes, so then the menu's button. */
function findOpener(): HTMLElement | null {
  const focused = document.activeElement
  const menuButton = focused?.closest("[role='menu']")?.getAttribute("aria-labelledby")
  const opener = menuButton ? document.getElementById(menuButton) : focused
  return opener instanceof HTMLElement ? opener : null
}

/**
 * Confirming often removes the row the dialog was opened from. The page's title is the
 * next best place to go on from, without scrolling a long list back to the top.
 */
function returnFocus(opener: HTMLElement | null): void {
  const target = opener?.checkVisibility() ? opener : [...document.querySelectorAll<HTMLElement>("main h1")].find((title) => title.checkVisibility())
  target?.focus({ preventScroll: true })
}
