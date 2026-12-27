import { describe, expect, it } from "vitest"
import { errorMessage } from "./errors"

describe("errorMessage", () => {
  it("removes the prefix Electron adds to rejected calls", () => {
    expect(errorMessage(new Error("Error invoking remote method 'media:export-clip': Error: The source video is currently unavailable")))
      .toBe("The source video is currently unavailable")
  })

  it("shows the first validation message instead of raw JSON", () => {
    expect(errorMessage(new Error(`Error invoking remote method 'x': ZodError: [{"code":"custom","path":["model"],"message":"Choose a model for AI summaries"}]`)))
      .toBe("Choose a model for AI summaries")
  })

  it("never returns an empty message", () => {
    expect(errorMessage("")).not.toBe("")
    expect(errorMessage("[not json")).toBe("[not json")
  })
})
