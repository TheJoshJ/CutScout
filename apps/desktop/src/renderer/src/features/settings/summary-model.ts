import type { CodexStatus, EnrichmentModel, EnrichmentSettings } from "@vod-search/contracts"

export type SummaryProvider = EnrichmentSettings["provider"]

export const defaultCodexModel = "gpt-5.4-mini"

/** Settings for another provider. The model is kept only if it can belong to that provider. */
export function switchProvider(settings: EnrichmentSettings, provider: Exclude<SummaryProvider, "off">): EnrichmentSettings {
  const isOpenCodeModel = settings.model.includes("/")
  const model = provider === "opencode"
    ? isOpenCodeModel ? settings.model : ""
    : isOpenCodeModel ? "" : settings.model
  return { ...settings, provider, model: model || (provider === "codex" ? defaultCodexModel : "") }
}

export function sameSettings(left: EnrichmentSettings, right: EnrichmentSettings): boolean {
  return left.provider === right.provider && left.model.trim() === right.model.trim() && left.reasoningEffort === right.reasoningEffort
}

/** What still has to happen before these settings can work, or null when nothing does. */
export function missingStep(settings: EnrichmentSettings, codex: CodexStatus, models: EnrichmentModel[] | null): string | null {
  if (settings.provider === "off") return null
  if (settings.provider === "codex" && !codex.authenticated) {
    if (codex.state === "checking") return "Checking Codex."
    return codex.installed ? "Sign in to Codex first." : "Install Codex first."
  }
  if (!settings.model.trim()) return "Choose a model first."
  if (settings.provider === "opencode" && models && !models.some((model) => model.id === settings.model)) {
    return "OpenCode can’t reach this model now. Choose another one."
  }
  return null
}

export interface CodexCondition {
  text: string
  tone: "busy" | "good" | "neutral" | "bad"
  /** Raw output of the step that failed. */
  detail: string | null
  action: { label: string; run: "install" | "login" } | null
}

export function describeCodex(codex: CodexStatus): CodexCondition {
  const base = { detail: null, action: null }
  const update = codex.managed ? { label: "Update", run: "install" as const } : null
  const version = codex.version ? `, version ${codex.version}` : ""
  switch (codex.state) {
    case "checking": return { ...base, tone: "busy", text: "Checking" }
    case "installing": return { ...base, tone: "busy", text: "Installing. This can take a few minutes." }
    case "updating": return { ...base, tone: "busy", text: "Updating. This can take a few minutes." }
    case "signing-in": return { ...base, tone: "busy", text: "Finish signing in in your browser." }
    case "missing": return { ...base, tone: "neutral", text: "Not installed. CutScout downloads it from OpenAI for you.", action: { label: "Install", run: "install" } }
    case "signed-out": return { ...base, tone: "neutral", text: "Installed. Sign in with your ChatGPT or OpenAI account.", action: { label: "Sign in", run: "login" } }
    case "ready": return { ...base, tone: "good", text: `Signed in${version}`, action: update }
    case "unsupported": return { ...base, tone: "neutral", text: codex.error ?? "Install Codex yourself, then come back here." }
    case "error": return {
      tone: "bad",
      detail: codex.error,
      text: codex.authenticated ? "Signed in, but the last update didn’t finish." : codex.installed ? "Signing in didn’t finish." : "Installing didn’t finish.",
      action: codex.authenticated ? update : { label: "Try again", run: codex.installed ? "login" : "install" }
    }
  }
}
