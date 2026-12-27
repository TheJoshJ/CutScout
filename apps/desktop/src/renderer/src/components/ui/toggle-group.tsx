import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui"
import { cn } from "@/lib/utils"

/** A segmented control for switching between a few options of the same view. */
export function ToggleGroup({ className, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Root>): React.JSX.Element {
  return <ToggleGroupPrimitive.Root data-slot="toggle-group" className={cn("no-drag inline-flex w-fit items-center gap-0.5 rounded-lg bg-well p-0.5 ring-1 ring-border ring-inset", className)} {...props} />
}

export function ToggleGroupItem({ className, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Item>): React.JSX.Element {
  return <ToggleGroupPrimitive.Item data-slot="toggle-group-item" className={cn("inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 text-sm font-[560] whitespace-nowrap text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-45 data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-raised [&_svg]:size-4", className)} {...props} />
}
