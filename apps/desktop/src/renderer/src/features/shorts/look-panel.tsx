import { useCallback, useId } from "react"
import { ArrowDownUp, RectangleVertical, Rows2 } from "lucide-react"
import { shortFormFrame, type ShortFormCaptionPreset, type ShortFormCaptionStyle, type ShortFormProject } from "@vod-search/contracts"
import { RadioGroup } from "radix-ui"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip } from "@/components/ui/tooltip"
import { ShortCanvas } from "./short-canvas"
import { drawCaption, type Picture } from "./short-form-canvas"

const presets: Array<{ value: ShortFormCaptionPreset; label: string }> = [
  { value: "impact", label: "Bold" },
  { value: "clean", label: "Boxed" },
  { value: "minimal", label: "Plain" }
]

/** How the picture is framed. */
export function FramingControls({ layout, onChange }: { layout: ShortFormProject["layout"]; onChange: (patch: Partial<ShortFormProject["layout"]>) => void }): React.JSX.Element {
  return (
    <div className="flex items-center gap-2">
      <ToggleGroup type="single" value={layout.mode} aria-label="Framing" onValueChange={(mode) => { if (mode === "single" || mode === "split") onChange({ mode }) }}>
        <ToggleGroupItem value="single"><RectangleVertical />One picture</ToggleGroupItem>
        <ToggleGroupItem value="split"><Rows2 />Two pictures</ToggleGroupItem>
      </ToggleGroup>
      {layout.mode === "split" && <Tooltip label="Swap top and bottom"><Button variant="ghost" size="icon" aria-label="Swap top and bottom" onClick={() => onChange({ faceFirst: !layout.faceFirst })}><ArrowDownUp /></Button></Tooltip>}
    </div>
  )
}

/** How the captions look. */
export function CaptionControls({ style, still, onChange }: { style: ShortFormCaptionStyle; still: Picture | null; onChange: (patch: Partial<ShortFormCaptionStyle>) => void }): React.JSX.Element {
  const switchId = useId()
  return (
    <section aria-label="Captions" className="max-w-[32rem]">
      <div className="flex h-8 items-center gap-3">
        <h2 className="text-base"><label htmlFor={switchId}>Captions</label></h2>
        <Switch id={switchId} checked={style.enabled} onCheckedChange={(enabled) => onChange({ enabled })} />
      </div>
      {style.enabled && (
        <div className="mt-2 grid gap-3">
          <RadioGroup.Root value={style.preset} onValueChange={(value) => onChange({ preset: value as ShortFormCaptionPreset })} aria-label="Caption style" className="grid grid-cols-3 gap-2">
            {presets.map(({ value, label }) => (
              <RadioGroup.Item key={value} value={value} className="group rounded-lg text-left">
                <PresetSample style={{ ...style, preset: value }} still={still} />
                <span className="mt-1 block text-xs text-muted-foreground group-data-[state=checked]:font-[560] group-data-[state=checked]:text-foreground">{label}</span>
              </RadioGroup.Item>
            ))}
          </RadioGroup.Root>
          <StyleSlider label="Size" value={style.fontSize} min={36} max={140} onChange={(fontSize) => onChange({ fontSize })} />
          <StyleSlider label="Position" value={Math.round(style.positionY * 100)} min={12} max={90} suffix="%" onChange={(percent) => onChange({ positionY: percent / 100 })} />
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <ColorField label="Text" value={style.textColor} onChange={(textColor) => onChange({ textColor })} />
            {style.preset === "impact" && <ColorField label="Spoken word" value={style.highlightColor} onChange={(highlightColor) => onChange({ highlightColor })} />}
            <label className="flex h-8 items-center gap-2"><Switch checked={style.uppercase} onCheckedChange={(uppercase) => onChange({ uppercase })} />Capitals</label>
          </div>
        </div>
      )}
    </section>
  )
}

/** Drawn by the same code as the short itself, cropped to one caption. */
function PresetSample({ style, still }: { style: ShortFormCaptionStyle; still: Picture | null }): React.JSX.Element {
  const { preset, textColor, highlightColor, uppercase } = style
  const draw = useCallback((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext("2d")
    if (!context) return
    const shownWidth = 420
    const scale = canvas.width / shownWidth
    const top = shortFormFrame.height / 2 - canvas.height / scale / 2
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.fillStyle = "#3b3d44"
    context.fillRect(0, 0, canvas.width, canvas.height)
    if (still) context.drawImage(still.image, 0, 0, canvas.width, canvas.width * still.height / still.width)
    context.setTransform(scale, 0, 0, scale, -(shortFormFrame.width - shownWidth) / 2 * scale, -top * scale)
    drawCaption(context, { id: "sample", startMs: 0, endMs: 2, text: "Like this" }, { enabled: true, preset, textColor, highlightColor, uppercase, fontSize: 64, positionY: 0.5 }, 1.5)
  }, [preset, textColor, highlightColor, uppercase, still])
  return <ShortCanvas draw={draw} label="" className="block aspect-2/1 w-full rounded-lg ring-1 ring-border group-hover:ring-muted-foreground group-data-[state=checked]:ring-2 group-data-[state=checked]:ring-foreground" />
}

function StyleSlider({ label, value, min, max, suffix = "", onChange }: { label: string; value: number; min: number; max: number; suffix?: string; onChange: (value: number) => void }): React.JSX.Element {
  return (
    <div className="flex items-center gap-3">
      <span className="w-14 shrink-0">{label}</span>
      <Slider aria-label={label} min={min} max={max} value={[value]} onValueChange={([next = value]) => onChange(next)} />
      <span className="timecode w-9 shrink-0 text-right text-muted-foreground">{value}{suffix}</span>
    </div>
  )
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }): React.JSX.Element {
  return (
    <label className="flex h-8 items-center gap-2">
      <input type="color" value={value} onChange={(event) => onChange(event.target.value)} className="size-6 cursor-pointer appearance-none rounded-md border border-input bg-transparent p-0 [&::-webkit-color-swatch]:rounded-[5px] [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0" />
      {label}
    </label>
  )
}
