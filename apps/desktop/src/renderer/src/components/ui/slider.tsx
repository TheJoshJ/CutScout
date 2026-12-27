import { Slider as SliderPrimitive } from "radix-ui"
import { cn } from "@/lib/utils"

/** Pass thumbLabels when there is more than one thumb, so each can be told apart. */
export function Slider({ className, value, min = 0, max = 100, thumbLabels, "aria-label": label, ...props }: React.ComponentProps<typeof SliderPrimitive.Root> & { value: number[]; thumbLabels?: string[] }): React.JSX.Element {
  return (
    <SliderPrimitive.Root data-slot="slider" value={value} min={min} max={max} className={cn("no-drag relative flex h-5 w-full touch-none items-center select-none data-[disabled]:opacity-45", className)} {...props}>
      <SliderPrimitive.Track data-slot="slider-track" className="relative h-1 w-full grow overflow-hidden rounded-full bg-selected">
        <SliderPrimitive.Range data-slot="slider-range" className="absolute h-full bg-foreground" />
      </SliderPrimitive.Track>
      {value.map((_, index) => (
        <SliderPrimitive.Thumb key={index} data-slot="slider-thumb" aria-label={thumbLabels?.[index] ?? label} className="block size-4 cursor-grab rounded-full border-2 border-foreground bg-card shadow-raised active:cursor-grabbing" />
      ))}
    </SliderPrimitive.Root>
  )
}
