import { Tooltip as TooltipPrimitive } from "radix-ui"
import { usePortalHost } from "@/hooks/use-portal-host"
import { Kbd } from "./kbd"

export const TooltipProvider = TooltipPrimitive.Provider

/** Names an icon-only control. `label` is also applied as its accessible name by the caller. */
export function Tooltip({ label, keys, side = "bottom", children }: { label: string; keys?: string; side?: "top" | "right" | "bottom" | "left"; children: React.ReactNode }): React.JSX.Element {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal container={usePortalHost()}>
        <TooltipPrimitive.Content side={side} sideOffset={6} collisionPadding={8} className="z-[80] flex items-center gap-2 rounded-md bg-popover px-2 py-1 text-xs shadow-float data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0">
          {label}{keys && <Kbd>{keys}</Kbd>}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}
