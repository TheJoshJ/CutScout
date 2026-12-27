import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CodexManager } from "./codex-manager.js"

describe.runIf(process.platform === "win32")("CodexManager", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

  it("runs one install at a time and recovers when there is no network", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    // Stands in for Codex, so the test never runs the copy installed on this computer.
    vi.stubEnv("VOD_SEARCH_CODEX_PATH", process.execPath)
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed") }))
    const codex = new CodexManager("C:\\missing", () => undefined)

    const install = codex.install()
    await expect(codex.install()).rejects.toThrow("Codex is already installing")
    await expect(codex.login()).rejects.toThrow("Codex is already")
    await expect(install).rejects.toThrow("Check your internet connection")
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(await codex.status()).toMatchObject({ state: "error", error: expect.stringContaining("internet connection") })
  })

  it("stops waiting for the browser when sign-in is cancelled", async () => {
    const folder = await mkdtemp(join(tmpdir(), "cutscout-codex-"))
    try {
      // A command that never answers "login", and is signed out.
      await writeFile(join(folder, "codex.cjs"), `
        const args = process.argv.slice(2).join(" ")
        if (args === "--version") console.log("codex-cli 1.2.3")
        else if (args === "login status") process.exitCode = 1
        else setInterval(() => undefined, 1000)`)
      const codex = new CodexManager("C:\\missing", () => undefined)
      vi.spyOn(codex as unknown as { resolveCommand: () => Promise<unknown> }, "resolveCommand")
        .mockResolvedValue({ executablePath: process.execPath, prefixArgs: [join(folder, "codex.cjs")] })
      vi.stubEnv("ELECTRON_RUN_AS_NODE", "1")

      const login = codex.login()
      await vi.waitFor(async () => expect((await codex.status()).state).toBe("signing-in"))
      codex.cancelLogin()
      expect(await login).toMatchObject({ state: "signed-out", installed: true, error: null })

      // Cancelled before the sign-in process has even started.
      const early = codex.login()
      codex.cancelLogin()
      expect(await early).toMatchObject({ state: "signed-out", error: null })
    } finally {
      await rm(folder, { recursive: true, force: true, maxRetries: 5 })
    }
  })
})
