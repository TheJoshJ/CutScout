import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

export const buttonVariants = cva(
  "no-drag inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md whitespace-nowrap font-[560] transition-[background-color,border-color,color,opacity] duration-100 disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:opacity-88",
        mark: "bg-mark text-mark-foreground hover:bg-[color-mix(in_oklab,var(--mark)_88%,black)]",
        outline: "border border-input bg-card hover:border-muted-foreground",
        ghost: "text-muted-foreground hover:bg-hover hover:text-foreground data-[state=open]:bg-selected data-[state=open]:text-foreground",
        destructive: "bg-destructive text-destructive-foreground hover:opacity-88",
        link: "h-auto! px-0! text-info underline-offset-3 hover:underline"
      },
      size: {
        sm: "h-7 px-2.5 text-xs",
        default: "h-8 px-3 text-sm",
        lg: "h-10 px-4 text-base",
        icon: "size-8",
        "icon-sm": "size-7"
      }
    },
    defaultVariants: { variant: "default", size: "default" }
  }
)

export function Button({ className, variant, size, asChild = false, type, ...props }: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }): React.JSX.Element {
  const Comp = asChild ? Slot : "button"
  return <Comp data-slot="button" {...(asChild ? {} : { type: type ?? "button" })} className={cn(buttonVariants({ variant, size, className }))} {...props} />
}
