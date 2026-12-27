import * as TabsPrimitive from "@radix-ui/react-tabs"
import { cn } from "@/lib/utils"

export function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>): React.JSX.Element {
  return <TabsPrimitive.Root data-slot="tabs" className={cn("flex min-h-0 flex-col", className)} {...props} />
}

export function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>): React.JSX.Element {
  return <TabsPrimitive.List data-slot="tabs-list" className={cn("flex shrink-0 gap-4 border-b max-[1200px]:gap-3", className)} {...props} />
}

/** An underlined text tab. Put a count in a child <span>; it is dimmed for you. */
export function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>): React.JSX.Element {
  return <TabsPrimitive.Trigger data-slot="tabs-trigger" className={cn("relative -mb-px flex h-10 items-center gap-1.5 border-b-2 border-transparent text-sm font-[560] whitespace-nowrap text-muted-foreground hover:text-foreground focus-visible:-outline-offset-2 disabled:pointer-events-none disabled:opacity-45 data-[state=active]:border-foreground data-[state=active]:text-foreground [&>span]:timecode [&>span]:text-muted-foreground", className)} {...props} />
}

export function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>): React.JSX.Element {
  return <TabsPrimitive.Content data-slot="tabs-content" className={cn("min-h-0 flex-1 outline-none", className)} {...props} />
}
