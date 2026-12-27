import { useMemo } from "react"
import { Activity, Library, Pause, Play, Settings, Smartphone, UsersRound, type LucideIcon } from "lucide-react"
import type { AppView } from "@/app-types"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Tooltip } from "@/components/ui/tooltip"
import { countVideos, summarizeProcessing } from "@/lib/processing"
import { cn } from "@/lib/utils"
import { useApp } from "@/state/app-store"

export function Navigation(): React.JSX.Element {
  const unnamedVoices = useApp((state) => state.speakerQueue.items.length)
  const drafts = useApp((state) => state.drafts.length)
  const failed = useApp((state) => state.pipelines.filter((pipeline) => pipeline.state === "failed").length)
  return (
    <nav aria-label="Main" className="flex w-52 shrink-0 flex-col gap-0.5 px-2 pb-2 max-[1100px]:w-14">
      <NavItem view="library" icon={Library} label="Library" />
      <NavItem view="shorts" icon={Smartphone} label="Shorts" count={drafts} />
      <NavItem view="speakers" icon={UsersRound} label="Speakers" count={unnamedVoices} countLabel="voices to name" />
      <NavItem view="activity" icon={Activity} label="Activity" count={failed} countLabel="need attention" urgent />
      <NavItem view="settings" icon={Settings} label="Settings" />
      <ProcessingStatus />
    </nav>
  )
}

function NavItem({ view, icon: Icon, label, count = 0, countLabel = "", urgent = false }: { view: AppView; icon: LucideIcon; label: string; count?: number; countLabel?: string; urgent?: boolean }): React.JSX.Element {
  const active = useApp((state) => state.view === view)
  const setView = useApp((state) => state.setView)
  return (
    <button
      type="button"
      title={label}
      aria-label={count > 0 ? `${label}, ${count} ${countLabel}`.trim() : label}
      aria-current={active ? "page" : undefined}
      onClick={() => setView(view)}
      className={cn("relative flex h-9 items-center gap-2.5 rounded-lg px-2.5 font-[560] text-muted-foreground hover:bg-hover hover:text-foreground max-[1100px]:justify-center max-[1100px]:px-0", active && "bg-selected text-foreground hover:bg-selected")}
    >
      <Icon className="size-4.5 shrink-0" />
      <span className="max-[1100px]:hidden">{label}</span>
      {count > 0 && (
        <span className={cn("timecode ml-auto text-xs max-[1100px]:absolute max-[1100px]:top-0.5 max-[1100px]:right-0.5 max-[1100px]:size-2 max-[1100px]:overflow-hidden max-[1100px]:rounded-full max-[1100px]:text-transparent", urgent ? "rounded-sm bg-card px-1.5 text-destructive max-[1100px]:bg-destructive max-[1100px]:px-0" : "max-[1100px]:bg-muted-foreground")}>
          {count > 99 ? "99+" : count}
        </span>
      )}
    </button>
  )
}

function ProcessingStatus(): React.JSX.Element | null {
  const pipelines = useApp((state) => state.pipelines)
  const mediaById = useApp((state) => state.mediaById)
  const processing = useApp((state) => state.processing)
  const schedule = useApp((state) => state.schedule)
  const setView = useApp((state) => state.setView)
  const attempt = useApp((state) => state.attempt)
  const refreshJobs = useApp((state) => state.refreshJobs)
  const scanning = useApp((state) => state.folders.some((folder) => folder.scanState === "scanning"))
  const summary = useMemo(() => summarizeProcessing({ pipelines, mediaById, processing, schedule }), [pipelines, mediaById, processing, schedule])
  if (summary.state === "idle" && !scanning) return null

  const title = scanning && summary.state === "idle" ? "Looking for videos" : summary.title
  const paused = summary.state === "paused"
  const toggle = async (): Promise<void> => {
    await attempt(paused ? "Processing didn’t resume" : "Processing didn’t pause", () => paused ? window.vodSearch.jobs.resumeAll() : window.vodSearch.jobs.pauseAll())
    await refreshJobs()
  }
  return (
    <div className="mt-auto flex items-center gap-1 rounded-lg bg-hover p-2 max-[1100px]:justify-center max-[1100px]:bg-transparent max-[1100px]:p-0">
      <button type="button" aria-label={`${title}. Open Activity`} onClick={() => setView("activity")} className="min-w-0 flex-1 text-left max-[1100px]:hidden">
        <span className="block truncate text-xs font-[600]">{title}</span>
        {summary.detail && <span className="block truncate text-xs text-muted-foreground" title={summary.detail}>{summary.detail}</span>}
        {summary.progress !== null && <Progress value={summary.progress || undefined} className="mt-1.5" aria-label={title} />}
      </button>
      {(paused || summary.remaining > 0) && (
        <Tooltip label={paused ? "Resume processing" : `Pause (${countVideos(summary.remaining)} left)`} side="right">
          <Button variant="ghost" size="icon-sm" aria-label={paused ? "Resume processing" : "Pause processing"} onClick={() => void toggle()}>{paused ? <Play /> : <Pause />}</Button>
        </Tooltip>
      )}
    </div>
  )
}
