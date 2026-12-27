import type { CodexStatus, EnrichmentSettings } from "@vod-search/contracts"
import { describe, expect, it } from "vitest"
import { defaultCodexModel, describeCodex, missingStep, sameSettings, switchProvider } from "./summary-model"

const off: EnrichmentSettings = { provider: "off", model: "", reasoningEffort: "low" }
const ready: CodexStatus = { state: "ready", installed: true, authenticated: true, version: "1.2.3", managed: true, error: null }
const models = [{ id: "local/llama", name: "Llama", provider: "Local" }]

describe("switchProvider", () => {
  it("never carries a model over to a provider that cannot have it", () => {
    expect(switchProvider(off, "codex").model).toBe(defaultCodexModel)
    expect(switchProvider({ ...off, model: "my-model" }, "codex").model).toBe("my-model")
    expect(switchProvider({ ...off, model: "my-model" }, "opencode").model).toBe("")
    expect(switchProvider({ ...off, model: "local/llama" }, "opencode").model).toBe("local/llama")
    expect(switchProvider({ ...off, model: "local/llama" }, "codex").model).toBe(defaultCodexModel)
  })

  it("ignores stray spaces when comparing", () => {
    expect(sameSettings({ ...off, model: "a " }, { ...off, model: "a" })).toBe(true)
    expect(sameSettings(off, { ...off, reasoningEffort: "high" })).toBe(false)
  })
})

describe("missingStep", () => {
  const codex = switchProvider(off, "codex")
  const opencode = switchProvider(off, "opencode")

  it("names the first thing that is missing", () => {
    expect(missingStep(codex, { ...ready, state: "missing", installed: false, authenticated: false }, null)).toBe("Install Codex first.")
    expect(missingStep(codex, { ...ready, state: "signed-out", authenticated: false }, null)).toBe("Sign in to Codex first.")
    expect(missingStep({ ...codex, model: " " }, ready, null)).toBe("Choose a model first.")
    expect(missingStep(codex, ready, null)).toBeNull()
  })

  it("accepts only models that OpenCode offers, once it has answered", () => {
    expect(missingStep(opencode, ready, models)).toBe("Choose a model first.")
    expect(missingStep({ ...opencode, model: "local/llama" }, ready, models)).toBeNull()
    expect(missingStep({ ...opencode, model: "gone/model" }, ready, null)).toBeNull()
    expect(missingStep({ ...opencode, model: "gone/model" }, ready, models)).toMatch(/Choose another/)
  })

  it("lets a signed-in Codex work after a failed update", () => {
    expect(missingStep(codex, { ...ready, state: "error", error: "offline" }, null)).toBeNull()
  })
})

describe("describeCodex", () => {
  it("retries the step that failed", () => {
    expect(describeCodex({ ...ready, state: "error", installed: false, authenticated: false, error: "x" }).action?.run).toBe("install")
    expect(describeCodex({ ...ready, state: "error", authenticated: false, error: "x" }).action?.run).toBe("login")
  })

  it("offers updates only for the copy CutScout installed", () => {
    expect(describeCodex(ready).action?.label).toBe("Update")
    expect(describeCodex({ ...ready, managed: false }).action).toBeNull()
  })
})
