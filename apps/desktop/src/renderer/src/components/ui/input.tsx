import { cn } from "@/lib/utils"

export function Input({ className, type, ...props }: React.ComponentProps<"input">): React.JSX.Element {
  return (
    <input
      data-slot="input"
      type={type}
      className={cn(
        "no-drag h-8 w-full min-w-0 rounded-md border border-input bg-card px-2.5 text-sm placeholder:text-muted-foreground hover:border-muted-foreground focus-visible:border-info focus-visible:outline-1 focus-visible:outline-offset-0 disabled:pointer-events-none disabled:opacity-45 aria-invalid:border-destructive",
        className
      )}
      {...props}
    />
  )
}
