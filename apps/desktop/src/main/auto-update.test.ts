import { EventEmitter } from "node:events"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { registerAutoUpdates } from "./auto-update.js"

const { updater, showMessageBox } = vi.hoisted(() => ({
  updater: {} as EventEmitter & { checkForUpdates: ReturnType<typeof vi.fn>; quitAndInstall: ReturnType<typeof vi.fn> },
  showMessageBox: vi.fn(async () => ({ response: 0 }))
}))
vi.mock("electron", () => ({ dialog: { showMessageBox } }))
vi.mock("electron-updater", () => ({ default: { autoUpdater: updater } }))

describe("auto-update", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    Object.assign(updater, { checkForUpdates: vi.fn(), quitAndInstall: vi.fn() })
    Object.setPrototypeOf(updater, new EventEmitter())
    showMessageBox.mockClear()
  })
  afterEach(() => { vi.useRealTimers() })

  it("survives a missing connection and a download that breaks off, and checks again later", async () => {
    updater.checkForUpdates
      .mockRejectedValueOnce(new Error("net::ERR_INTERNET_DISCONNECTED"))
      .mockImplementationOnce(async () => ({ downloadPromise: Promise.reject(new Error("net::ERR_NETWORK_CHANGED")) }))
      .mockResolvedValue(null)
    const stop = registerAutoUpdates(true, () => null, async () => true)
    // Vitest fails the run on an unhandled rejection.
    await vi.advanceTimersByTimeAsync(13 * 60 * 60_000)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(4)
    stop()
  })

  it("offers each version once and leaves a running export alone", async () => {
    const confirmQuit = vi.fn(async () => false)
    const stop = registerAutoUpdates(true, () => null, confirmQuit)
    updater.emit("update-downloaded", { version: "0.3.0" })
    updater.emit("update-downloaded", { version: "0.3.0" })
    await vi.advanceTimersByTimeAsync(0)
    expect(showMessageBox).toHaveBeenCalledTimes(1)
    expect(confirmQuit).toHaveBeenCalledTimes(1)
    expect(updater.quitAndInstall).not.toHaveBeenCalled()

    confirmQuit.mockResolvedValue(true)
    updater.emit("update-downloaded", { version: "0.4.0" })
    await vi.advanceTimersByTimeAsync(0)
    expect(updater.quitAndInstall).toHaveBeenCalledOnce()
    stop()
  })
})
