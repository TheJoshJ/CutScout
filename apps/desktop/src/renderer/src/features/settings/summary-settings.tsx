import { useEffect, useState } from "react"
import type { EnrichmentSettings } from "@vod-search/contracts"
import { RadioGroup } from "radix-ui"
import { CircleAlert, CircleCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { useApp } from "@/state/app-store"
import { Failure } from "./failure"
import { ModelPicker } from "./model-picker"
import { SettingGroup, SettingRow } from "./setting-row"
import { defaultCodexModel, describeCodex, missingStep, sameSettings, switchProvider, type CodexCondition, type SummaryProvider } from "./summary-model"
import { useSummaries } from "./summary-store"

const providers: Array<{ id: SummaryProvider; label: string; description: string }> = [
  { id: "off", label: "Off", description: "Nothing is sent anywhere." },
  { id: "codex", label: "Codex", description: "Uses your ChatGPT or OpenAI account." },
  { id: "opencode", label: "OpenCode", description: "Uses the accounts, API keys or local models you connected in OpenCode." }
]

const efforts: Record<EnrichmentSettings["reasoningEffort"], string> = {
  minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high"
}

export function SummarySettings(): React.JSX.Element {
  const saved = useSummaries((state) => state.saved)
  const settings = useSummaries((state) => state.draft ?? state.saved)
  const load = useSummaries((state) => state.load)
  const edit = useSummaries((state) => state.edit)
  const save = useSummaries((state) => state.save)
  const refreshStatus = useSummaries((state) => state.refreshStatus)
  const models = useSummaries((state) => state.models)
  const codex = useApp((state) => state.codex)
  const refreshCodex = useApp((state) => state.refreshCodex)
  const attempt = useApp((state) => state.attempt)

  useEffect(() => {
    void load()
    // People can also sign in from a terminal, which CutScout does not hear about.
    void attempt("Codex status couldn’t be loaded", refreshCodex)
    const timer = setInterval(() => void refreshStatus(), 3_000)
    return () => clearInterval(timer)
  }, [load, refreshStatus, refreshCodex, attempt])

  const missing = settings && missingStep(settings, codex, models)

  function choose(provider: SummaryProvider): void {
    if (!saved || !settings) return
    if (provider === saved.provider) edit(null)
    else if (provider === "off") void save({ ...saved, provider })
    else edit(switchProvider(saved, provider))
  }

  return (
    <SettingGroup title="AI summaries" description="Optional. A language model splits each transcript into topics, which you can browse and search. Everything else in CutScout works without it and stays on this computer.">
      {!settings || !saved
        ? <div className="flex min-h-16 items-center gap-2 text-muted-foreground"><Spinner />Loading</div>
        : <>
            <RadioGroup.Root loop={false} value={settings.provider} aria-label="Who writes the summaries" onValueChange={(value) => choose(value as SummaryProvider)} className="flex flex-col py-2">
              {providers.map(({ id, label, description }) => (
                <label key={id} className="-mx-2 flex items-start gap-3 rounded-lg px-2 py-2 hover:bg-hover">
                  <RadioGroup.Item value={id} aria-label={label} className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border border-input bg-card data-[state=checked]:border-foreground">
                    <RadioGroup.Indicator className="size-2 rounded-full bg-foreground" />
                  </RadioGroup.Item>
                  <span><span className="block font-[620]">{label}</span><span className="text-muted-foreground">{description}</span></span>
                </label>
              ))}
            </RadioGroup.Root>
            {settings.provider === "codex" && <CodexSetup settings={settings} />}
            {settings.provider === "opencode" && <OpenCodeSetup settings={settings} />}
            {settings.provider !== "off" && <TestRow settings={settings} blocked={missing !== null} />}
            {settings.provider !== "off" && <SavePanel settings={settings} saved={saved} missing={missing} />}
          </>}
    </SettingGroup>
  )
}

function CodexSetup({ settings }: { settings: EnrichmentSettings }): React.JSX.Element {
  const codex = useApp((state) => state.codex)
  const attempt = useApp((state) => state.attempt)
  const edit = useSummaries((state) => state.edit)
  const [starting, setStarting] = useState(false)
  const condition = describeCodex(codex)
  const { action } = condition

  async function run(step: "install" | "login"): Promise<void> {
    setStarting(true)
    await attempt(step === "install" ? "Codex wasn’t installed" : "Codex didn’t sign in", () => window.vodSearch.codex[step]())
    setStarting(false)
  }

  return (
    <>
      <SettingRow
        title="Codex on this computer"
        description={
          <>
            <p role="status"><Condition tone={condition.tone}>{condition.text}</Condition></p>
            {condition.detail && <Failure message={condition.detail} />}
          </>
        }
      >
        {codex.state === "signing-in" && <Button variant="outline" onClick={() => void attempt("Sign-in wasn’t cancelled", () => window.vodSearch.codex.cancelLogin())}>Cancel</Button>}
        {action && condition.tone !== "busy" && (
          <Button variant="outline" aria-disabled={starting} onClick={() => { if (!starting) void run(action.run) }}>{starting && <Spinner />}{action.label}</Button>
        )}
      </SettingRow>
      <SettingRow title="Model" description="Any model your account can use in Codex.">
        <Input aria-label="Model" value={settings.model} maxLength={180} spellCheck={false} placeholder={defaultCodexModel} onChange={(event) => edit({ ...settings, model: event.target.value })} className="w-56" />
      </SettingRow>
      <SettingRow title="Effort" description="More effort finds better topics, but takes longer and uses more of your plan.">
        <Select value={settings.reasoningEffort} onValueChange={(value) => edit({ ...settings, reasoningEffort: value as EnrichmentSettings["reasoningEffort"] })}>
          <SelectTrigger aria-label="Effort" className="w-32"><SelectValue /></SelectTrigger>
          <SelectContent>{(Object.keys(efforts) as Array<EnrichmentSettings["reasoningEffort"]>).map((key) => <SelectItem key={key} value={key}>{efforts[key]}</SelectItem>)}</SelectContent>
        </Select>
      </SettingRow>
    </>
  )
}

function OpenCodeSetup({ settings }: { settings: EnrichmentSettings }): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  const models = useSummaries((state) => state.models)
  const loading = useSummaries((state) => state.loadingModels)
  const error = useSummaries((state) => state.modelsError)
  const loadModels = useSummaries((state) => state.loadModels)
  const edit = useSummaries((state) => state.edit)
  useEffect(() => void loadModels(), [loadModels])

  const waiting = loading && !models?.length
  const usable = !waiting && models !== null && models.length > 0
  return (
    <SettingRow
      title="Model"
      description={
        <>
          {waiting ? <p role="status" className="flex items-center gap-2"><Spinner />Asking OpenCode which models you have</p>
            : error ? <Failure message={error} className="mt-0" />
            : <p>{usable ? "From the providers you connected in OpenCode." : "OpenCode has no connected provider yet. Connect one there, then check again."}</p>}
          <Button variant="link" className="mt-1" onClick={() => void attempt("The guide didn’t open", () => window.vodSearch.enrichment.openSetup())}>How to connect a provider</Button>
        </>
      }
    >
      {usable
        ? <ModelPicker models={models} value={settings.model} onChange={(model) => edit({ ...settings, model })} />
        : !waiting && <Button variant="outline" aria-disabled={loading} onClick={() => void loadModels()}>Check again</Button>}
    </SettingRow>
  )
}

function TestRow({ settings, blocked }: { settings: EnrichmentSettings; blocked: boolean }): React.JSX.Element {
  const test = useSummaries((state) => state.test)
  const runTest = useSummaries((state) => state.runTest)
  const running = test?.state === "running"
  return (
    <SettingRow
      title="Try it"
      description={
        <>
          <p>Sends one made-up sentence, not your transcripts. It may use a little of your plan.</p>
          <div role="status">
            {running && <p className="mt-1">Waiting for an answer. This can take a minute.</p>}
            {test?.state === "passed" && <p className="mt-1 flex items-center gap-1.5 text-success"><CircleCheck className="size-4" />It works.</p>}
          </div>
          {test?.state === "failed" && <Failure message={test.message} />}
        </>
      }
    >
      <Button variant="outline" disabled={blocked} aria-disabled={running} onClick={() => { if (!running) void runTest(settings) }}>{running && <Spinner />}Test connection</Button>
    </SettingRow>
  )
}

/** Says whether summaries work, and asks before any transcript leaves this computer. */
function SavePanel({ settings, saved, missing }: { settings: EnrichmentSettings; saved: EnrichmentSettings; missing: string | null }): React.JSX.Element {
  const status = useSummaries((state) => state.status)
  const saving = useSummaries((state) => state.saving)
  const save = useSummaries((state) => state.save)
  const edit = useSummaries((state) => state.edit)
  const signedOut = useApp((state) => settings.provider === "codex" && !state.codex.authenticated && state.codex.state !== "checking")
  const on = saved.provider !== "off"
  const changed = !sameSettings(settings, saved)
  const receiver = settings.provider === "codex" ? "OpenAI" : "the provider of the model you chose"
  const heading = !on ? "What leaves this computer"
    : changed ? "What changes"
    : signedOut ? <Condition tone="bad">Summaries wait until Codex is signed in</Condition>
    : status?.state === "error" ? <Condition tone="bad">Summaries are on, but they don’t work now</Condition>
    : status?.state === "ready" ? <Condition tone="good">Summaries are on</Condition>
    : <Condition tone="busy">Connecting</Condition>

  return (
    <div className="pt-5">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 rounded-lg border bg-card p-4">
        <div className="min-w-0 flex-[1_1_20rem]">
          <h3 role="status" className="text-sm">{heading}</h3>
          {on && !changed && !signedOut && status?.state === "error" && <Failure message={status.message} className="mt-0.5 mb-1.5" />}
          <p className="mt-0.5 text-pretty text-muted-foreground">
            {on && changed && "All videos are summarized again with the new settings. "}
            The words spoken in your videos go to {receiver}. Videos, audio, file names and speaker names stay here.
          </p>
          {changed && missing && <p className="mt-1.5">{missing}</p>}
        </div>
        {changed && (
          <div className="flex items-center gap-2">
            {on && <Button variant="ghost" onClick={() => edit(null)}>Undo changes</Button>}
            <Button disabled={missing !== null} aria-disabled={saving} onClick={() => { if (!saving) void save(settings) }}>{saving && <Spinner />}{on ? "Save changes" : "Turn on summaries"}</Button>
          </div>
        )}
      </div>
    </div>
  )
}

function Condition({ tone, children }: { tone: CodexCondition["tone"]; children: React.ReactNode }): React.JSX.Element {
  return (
    <span className="flex items-center gap-2">
      {tone === "busy" && <Spinner />}
      {tone === "good" && <CircleCheck className="size-4 shrink-0 text-success" />}
      {tone === "bad" && <CircleAlert className="size-4 shrink-0 text-destructive" />}
      {children}
    </span>
  )
}
