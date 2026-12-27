import { Check, CircleAlert, Download, Minus } from "lucide-react"
import type { PipelineStep, StepState } from "@/lib/pipeline"
import { cn } from "@/lib/utils"

const stateNames: Record<StepState, string> = {
  done: "done", running: "in progress", waiting: "waiting", blocked: "needs setup", stranded: "waiting for the file", failed: "failed", skipped: "skipped"
}

/** A video's steps as one line, left to right. Each state has its own shape, so color is never the only sign. */
export function StepTrack({ steps, className }: { steps: PipelineStep[]; className?: string }): React.JSX.Element {
  return (
    <ol className={cn("flex gap-1", className)} aria-label="Steps">
      {steps.map((step) => (
        <li key={step.stage} title={`${step.label}: ${stateNames[step.state]}`} className={cn("min-w-0 flex-1", step.state === "running" ? "max-w-33" : "max-w-27")}>
          <span aria-hidden="true" className={cn("block h-1.5 overflow-hidden rounded-full", barClass[step.state])}>
            {step.state === "running" && <span className={cn("block h-full min-w-1.5 rounded-full bg-foreground transition-[width] duration-300", step.job.progress === 0 && "animate-pulse")} style={{ width: `${step.job.progress * 100 || 33}%` }} />}
          </span>
          <span className={cn("mt-1 flex items-center gap-0.5 text-xs text-muted-foreground", step.state === "running" && "font-[560] text-foreground", step.state === "failed" && "font-[560] text-destructive")}>
            <StepIcon state={step.state} />
            <span className="truncate">{step.label}</span>
            {step.state === "running" && step.job.progress > 0 && <span className="timecode ml-0.5">{Math.round(step.job.progress * 100)}%</span>}
            <span className="sr-only">, {stateNames[step.state]}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}

const barClass: Record<StepState, string> = {
  done: "bg-muted-foreground",
  running: "bg-selected",
  waiting: "bg-selected",
  blocked: "border border-dashed border-muted-foreground",
  stranded: "bg-selected",
  failed: "bg-destructive",
  skipped: "border border-dashed border-input"
}

function StepIcon({ state }: { state: StepState }): React.JSX.Element | null {
  const className = "size-3 shrink-0"
  if (state === "done") return <Check aria-hidden="true" className={className} />
  if (state === "failed") return <CircleAlert aria-hidden="true" className={className} />
  if (state === "blocked") return <Download aria-hidden="true" className={className} />
  if (state === "skipped") return <Minus aria-hidden="true" className={className} />
  return null
}
