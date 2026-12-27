import { useEffect, useMemo, useState } from "react"
import type { ProcessingScheduleGroup, ProcessingWindow, ResourceMode } from "@vod-search/contracts"
import { Pause, Play } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { summarizeProcessing } from "@/lib/processing"
import { useApp } from "@/state/app-store"
import { describeWindow, minuteToTime, timeToMinute } from "./schedule-model"
import { SettingGroup, SettingRow } from "./setting-row"
import { useSummaries } from "./summary-store"

const scheduleRows: Array<{ group: ProcessingScheduleGroup; title: string; description: string }> = [
  { group: "ingestion", title: "Finding videos", description: "Looks through your folders and reads subtitles." },
  { group: "transcription", title: "Transcribing", description: "Turns speech into text and tells voices apart." },
  { group: "summarization", title: "Summarizing", description: "Sends finished transcripts to the provider you chose." }
]

export function ProcessingSettings(): React.JSX.Element {
  const now = useNow()
  const summariesOff = useSummaries((state) => state.saved?.provider === "off")
  const loadSummaries = useSummaries((state) => state.load)
  useEffect(() => void loadSummaries(), [loadSummaries])
  return (
    <>
      <SettingGroup title="Processing" description="CutScout works in the background, also while its window is closed.">
        <PauseRow now={now} />
        <SpeedRow />
      </SettingGroup>
      <SettingGroup title="Schedule" description="Hours follow this computer’s clock and can run past midnight. Work that has started always finishes.">
        {scheduleRows.map((row) => (
          <ScheduleRow key={row.group} {...row} now={now} idle={row.group === "summarization" && summariesOff ? "AI summaries are off, so there is nothing to run." : null} />
        ))}
      </SettingGroup>
    </>
  )
}

function PauseRow({ now }: { now: Date }): React.JSX.Element {
  const pipelines = useApp((state) => state.pipelines)
  const mediaById = useApp((state) => state.mediaById)
  const processing = useApp((state) => state.processing)
  const schedule = useApp((state) => state.schedule)
  const attempt = useApp((state) => state.attempt)
  const refreshJobs = useApp((state) => state.refreshJobs)
  const summary = useMemo(() => summarizeProcessing({ pipelines, mediaById, processing, schedule, at: now }), [pipelines, mediaById, processing, schedule, now])
  const { paused } = processing

  async function toggle(): Promise<void> {
    await attempt(paused ? "Processing didn’t resume" : "Processing didn’t pause", () => paused ? window.vodSearch.jobs.resumeAll() : window.vodSearch.jobs.pauseAll())
    await attempt("Activity couldn’t be loaded", refreshJobs)
  }

  return (
    <SettingRow
      title={summary.title}
      description={paused
        ? processing.reason === "battery" ? "Continues when you plug in the computer." : "New videos still appear in your library, but wait until you resume."
        : summary.detail ?? "New videos are picked up as they appear in your folders."}
    >
      <Button variant={paused ? "default" : "outline"} onClick={() => void toggle()}>{paused ? <><Play />Resume</> : <><Pause />Pause</>}</Button>
    </SettingRow>
  )
}

const speeds: Record<ResourceMode, { label: string; description: string }> = {
  low: { label: "Light", description: "Uses the CPU for transcription and leaves most of it free." },
  normal: { label: "Balanced", description: "Uses up to half the CPU and NVIDIA acceleration if installed." },
  high: { label: "Full speed", description: "Checks fewer word choices to transcribe faster. Difficult speech may be less accurate." }
}

function SpeedRow(): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  const [mode, setMode] = useState<ResourceMode | null>(null)

  useEffect(() => {
    let active = true
    void attempt("The speed setting couldn’t be loaded", () => window.vodSearch.jobs.getResourceMode()).then((saved) => { if (active && saved) setMode(saved) })
    return () => { active = false }
  }, [attempt])

  async function choose(next: ResourceMode): Promise<void> {
    const previous = mode
    setMode(next)
    const saved = await attempt("The speed wasn’t changed", async () => { await window.vodSearch.jobs.setResourceMode(next); return true })
    if (!saved) setMode((current) => current === next ? previous : current)
  }

  return (
    <SettingRow title="Speed" description={mode && <>{speeds[mode].description} Changes apply from the next video.</>}>
      <ToggleGroup type="single" value={mode ?? ""} aria-label="Speed" onValueChange={(value) => { if (value) void choose(value as ResourceMode) }}>
        {(Object.keys(speeds) as ResourceMode[]).map((key) => <ToggleGroupItem key={key} value={key}>{speeds[key].label}</ToggleGroupItem>)}
      </ToggleGroup>
    </SettingRow>
  )
}

function ScheduleRow({ group, title, description, idle, now }: { group: ProcessingScheduleGroup; title: string; description: string; idle: string | null; now: Date }): React.JSX.Element {
  const window = useApp((state) => state.schedule[group])
  const setSchedule = useApp((state) => state.setSchedule)
  // Read at commit time: the other fields may have changed since this row was drawn.
  const change = (patch: Partial<ProcessingWindow>): void => {
    const { schedule } = useApp.getState()
    void setSchedule({ ...schedule, [group]: { ...schedule[group], ...patch } })
  }
  return (
    <SettingRow title={title} description={idle ?? <>{description}<span role="status" className="block text-foreground">{describeWindow(window, now)}</span></>}>
      <Select value={window.enabled ? "between" : "any"} onValueChange={(value) => change({ enabled: value === "between" })}>
        <SelectTrigger aria-label={`When ${title.toLocaleLowerCase()} may run`} className="w-32"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="any">Any time</SelectItem>
          <SelectItem value="between">Only between</SelectItem>
        </SelectContent>
      </Select>
      {window.enabled && (
        <>
          <TimeField label={`${title} may start at`} minute={window.startMinute} onCommit={(startMinute) => change({ startMinute })} />
          and
          <TimeField label={`${title} stops starting at`} minute={window.endMinute} onCommit={(endMinute) => change({ endMinute })} />
        </>
      )}
    </SettingRow>
  )
}

/** Typing changes only the draft. Leaving the field or pressing Enter saves it, if it is a whole time. */
function TimeField({ label, minute, onCommit }: { label: string; minute: number; onCommit: (minute: number) => void }): React.JSX.Element {
  const saved = minuteToTime(minute)
  const [draft, setDraft] = useState(saved)
  useEffect(() => setDraft(saved), [saved])

  function commit(): void {
    const next = timeToMinute(draft)
    if (next === null) setDraft(saved)
    else if (next !== minute) onCommit(next)
  }

  return (
    <Input
      type="time"
      aria-label={label}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit()
        if (event.key === "Escape") setDraft(saved)
      }}
      className="timecode w-26 px-2"
    />
  )
}

/** The current time, fresh enough for sentences about hours. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 20_000)
    return () => clearInterval(timer)
  }, [])
  return now
}
