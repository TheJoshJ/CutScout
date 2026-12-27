import { cn } from "@/lib/utils"

export function Kbd({ className, ...props }: React.ComponentProps<"kbd">): React.JSX.Element {
  return <kbd className={cn("timecode inline-flex h-5 min-w-5 items-center justify-center rounded-sm border bg-well px-1 font-sans text-xs text-muted-foreground", className)} {...props} />
}
