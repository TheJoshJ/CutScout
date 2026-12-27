import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center gap-1 rounded-sm px-1.5 text-xs font-[560] whitespace-nowrap [&_svg]:size-3",
  {
    variants: {
      variant: {
        neutral: "bg-selected text-foreground",
        mark: "bg-mark text-mark-foreground",
        success: "bg-success/14 text-success",
        info: "bg-info/14 text-info",
        destructive: "bg-destructive/14 text-destructive"
      }
    },
    defaultVariants: { variant: "neutral" }
  }
)

export function Badge({ className, variant, ...props }: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>): React.JSX.Element {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />
}
