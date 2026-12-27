import { describe, expect, it, vi } from "vitest"
import { FilePresence } from "./file-presence.js"

describe("FilePresence", () => {
  it("answers for files that are there and files that are not", async () => {
    const presence = new FilePresence(() => undefined)
    expect(await presence.isThere(import.meta.filename)).toBe(true)
    expect(await presence.isThere(`${import.meta.filename}.gone`)).toBe(false)
  })

  it("does not wait for a share that is switched off, and remembers the answer once it comes", async () => {
    let giveUp = (): void => undefined
    const onCorrection = vi.fn()
    const open = vi.fn(() => new Promise((_resolve, reject) => { giveUp = () => reject(new Error("ENOENT")) }))
    const presence = new FilePresence(onCorrection, 20, open)
    expect(await presence.isThere("//nas/video.mp4")).toBe(true)
    expect(await presence.isThere("//nas/video.mp4")).toBe(true)
    expect(open).toHaveBeenCalledTimes(1)
    expect(onCorrection).not.toHaveBeenCalled()
    giveUp()
    await vi.waitFor(() => expect(onCorrection).toHaveBeenCalled())
    onCorrection.mockClear()
    expect(await presence.isThere("//nas/video.mp4")).toBe(false)
    giveUp()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(onCorrection).not.toHaveBeenCalled()
  })

  it("says so when a file that was gone is back on a disk that is slow to wake", async () => {
    let answer = (): void => undefined
    const onCorrection = vi.fn()
    const open = vi.fn<(path: string) => Promise<unknown>>().mockRejectedValueOnce(new Error("ENOENT"))
      .mockImplementation(() => new Promise((resolve) => { answer = () => resolve(undefined) }))
    const presence = new FilePresence(onCorrection, 20, open)
    expect(await presence.isThere("E:/video.mp4")).toBe(false)
    expect(await presence.isThere("E:/video.mp4")).toBe(false)
    answer()
    await vi.waitFor(() => expect(onCorrection).toHaveBeenCalledTimes(1))
  })
})
