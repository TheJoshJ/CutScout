import * as SelectPrimitive from "@radix-ui/react-select"
import { Check, ChevronDown } from "lucide-react"
import { usePortalHost } from "@/hooks/use-portal-host"
import { cn } from "@/lib/utils"

export const Select = SelectPrimitive.Root
export const SelectValue = SelectPrimitive.Value

export function SelectTrigger({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Trigger>): React.JSX.Element {
  return (
    <SelectPrimitive.Trigger data-slot="select-trigger" className={cn("no-drag flex h-8 min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-card px-2.5 text-sm hover:border-muted-foreground disabled:pointer-events-none disabled:opacity-45 data-[placeholder]:text-muted-foreground [&>span]:truncate", className)} {...props}>
      {children}<SelectPrimitive.Icon asChild><ChevronDown className="size-4 shrink-0 text-muted-foreground" /></SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}

export function SelectContent({ className, children, position = "popper", ...props }: React.ComponentProps<typeof SelectPrimitive.Content>): React.JSX.Element {
  return (
    <SelectPrimitive.Portal container={usePortalHost()}>
      <SelectPrimitive.Content data-slot="select-content" position={position} sideOffset={4} className={cn("z-[70] max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-float data-[state=open]:animate-in data-[state=open]:fade-in-0", className)} {...props}>
        <SelectPrimitive.Viewport className="p-1">{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
}

export function SelectItem({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Item>): React.JSX.Element {
  return (
    <SelectPrimitive.Item data-slot="select-item" className={cn("relative flex min-h-7 cursor-pointer items-center rounded-md py-1 pr-3 pl-7 text-sm outline-none select-none focus:bg-selected data-[disabled]:pointer-events-none data-[disabled]:opacity-45", className)} {...props}>
      <SelectPrimitive.ItemIndicator className="absolute left-2"><Check className="size-3.5" /></SelectPrimitive.ItemIndicator>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  )
}
