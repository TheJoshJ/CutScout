import { useMemo, useRef, useState } from "react"
import type { EnrichmentModel } from "@vod-search/contracts"
import { Check, ChevronDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

/** A searchable list, because connected providers can offer hundreds of models. */
export function ModelPicker({ models, value, onChange }: { models: EnrichmentModel[]; value: string; onChange: (id: string) => void }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState("")
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const chosen = models.find((model) => model.id === value)
  const matching = useMemo(() => {
    const words = filter.toLocaleLowerCase().split(/\s+/).filter(Boolean)
    return models.filter((model) => {
      const text = `${model.name} ${model.provider} ${model.id}`.toLocaleLowerCase()
      return words.every((word) => text.includes(word))
    })
  }, [models, filter])

  function move(step: number): void {
    const next = Math.max(0, Math.min(matching.length - 1, active + step))
    setActive(next)
    list.current?.children[next]?.scrollIntoView({ block: "nearest" })
  }

  function choose(model: EnrichmentModel | undefined): void {
    if (!model) return
    onChange(model.id)
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); setFilter(""); setActive(Math.max(0, models.findIndex((model) => model.id === value))) }}>
      <PopoverTrigger asChild>
        <Button variant="outline" className="max-w-72 font-[430]">
          <span className="truncate">{chosen?.name ?? (value || "Choose a model")}</span><ChevronDown className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80 p-0"
        aria-label="Choose a model"
        onOpenAutoFocus={() => requestAnimationFrame(() => list.current?.children[active]?.scrollIntoView({ block: "nearest" }))}
      >
        <div className="p-2">
          <Input
            value={filter}
            placeholder="Find a model"
            aria-label="Find a model"
            role="combobox"
            aria-expanded="true"
            aria-controls="summary-models"
            aria-activedescendant={matching[active] ? `summary-model-${active}` : undefined}
            onChange={(event) => { setFilter(event.target.value); setActive(0) }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); move(event.key === "ArrowDown" ? 1 : -1) }
              if (event.key === "Enter") { event.preventDefault(); choose(matching[active]) }
            }}
          />
        </div>
        <div ref={list} id="summary-models" role="listbox" aria-label="Models" className="max-h-72 overflow-y-auto px-1 pb-1">
          {matching.length === 0 && <p className="px-2 pt-1 pb-2 text-muted-foreground">No model matches.</p>}
          {matching.map((model, index) => (
            <button
              key={model.id}
              id={`summary-model-${index}`}
              type="button"
              role="option"
              aria-selected={model.id === value}
              tabIndex={-1}
              title={model.id}
              onPointerMove={() => setActive(index)}
              onClick={() => choose(model)}
              className={cn("flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-left", index === active && "bg-selected")}
            >
              <span className="min-w-0 flex-1 truncate">{model.name}</span>
              <span className="max-w-32 shrink-0 truncate text-xs text-muted-foreground">{model.provider}</span>
              {model.id === value && <Check className="size-4 shrink-0" />}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
