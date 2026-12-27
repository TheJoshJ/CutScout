import { Readable } from "node:stream"
import { describe, expect, it } from "vitest"
import { explainError, runProcess } from "./process.js"

const node = (script: string, options = {}) => runProcess(process.execPath, ["-e", script], options)

describe("runProcess", () => {
  it("returns the output, and reports a failure with the program's own words", async () => {
    expect(await node("console.log('ok')")).toMatchObject({ stdout: "ok\n", exitCode: 0 })
    await expect(node("console.error('bad input'); process.exit(3)")).rejects.toThrow(/exited with code 3: bad input$/)
  })

  it("rejects when the program does not exist", async () => {
    await expect(runProcess("no-such-program.exe", [])).rejects.toThrow("ENOENT")
  })

  it("rejects when it is stopped, before and after the start", async () => {
    await expect(node("", { signal: AbortSignal.abort() })).rejects.toThrow("aborted")
    await expect(node("setInterval(() => {}, 1000)", { signal: AbortSignal.timeout(300) })).rejects.toThrow("timeout")
  })

  it("survives a program that exits without reading its input", async () => {
    await expect(node("process.exit(2)", { stdin: Readable.from(["x".repeat(5_000_000)]) })).rejects.toThrow("exited with code 2")
  })
})

it("explains an error in plain words first", () => {
  expect(explainError("It did not work.", new Error("EBUSY")).message).toBe("It did not work.\nEBUSY")
})
