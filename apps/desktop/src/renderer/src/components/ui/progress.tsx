import { cn } from "@/lib/utils"

/** value is 0-100. Leave it undefined for work whose length is unknown. */
export function Progress({ value, className, "aria-label": label, ...props }: React.ComponentProps<"div"> & { value?: number | undefined }): React.JSX.Element {
  const bounded = value === undefined ? undefined : Math.max(0, Math.min(100, value))
  return (
    <div data-slot="progress" role="progressbar" aria-label={label ?? "Progress"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={bounded === undefined ? undefined : Math.round(bounded)} className={cn("h-1 w-full overflow-hidden rounded-full bg-selected", className)} {...props}>
      <div className={cn("h-full rounded-full bg-foreground transition-[width] duration-300", bounded === undefined && "w-1/3 animate-pulse")} style={bounded === undefined ? undefined : { width: `${bounded}%` }} />
    </div>
  )
}
