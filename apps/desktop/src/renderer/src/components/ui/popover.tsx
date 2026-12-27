import { Popover as PopoverPrimitive } from "radix-ui"
import { usePortalHost } from "@/hooks/use-portal-host"
import { cn } from "@/lib/utils"

export const Popover = PopoverPrimitive.Root
export const PopoverTrigger = PopoverPrimitive.Trigger
export const PopoverAnchor = PopoverPrimitive.Anchor
export const PopoverClose = PopoverPrimitive.Close

export function PopoverContent({ className, align = "center", sideOffset = 6, ...props }: React.ComponentProps<typeof PopoverPrimitive.Content>): React.JSX.Element {
  return (
    <PopoverPrimitive.Portal container={usePortalHost()}>
      <PopoverPrimitive.Content data-slot="popover-content" align={align} sideOffset={sideOffset} collisionPadding={8} className={cn("no-drag z-50 w-72 origin-(--radix-popover-content-transform-origin) rounded-lg bg-popover p-3 text-popover-foreground shadow-float outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-98", className)} {...props} />
    </PopoverPrimitive.Portal>
  )
}

export function PopoverTitle({ className, ...props }: React.ComponentProps<"h2">): React.JSX.Element {
  return <h2 data-slot="popover-title" className={cn("text-base", className)} {...props} />
}

export function PopoverDescription({ className, ...props }: React.ComponentProps<"p">): React.JSX.Element {
  return <p data-slot="popover-description" className={cn("mt-0.5 text-sm text-muted-foreground", className)} {...props} />
}
