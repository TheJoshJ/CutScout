import { describe, expect, it } from "vitest"
import type { ModelInstallation } from "@vod-search/contracts"
import { searchDownloads, selectedDownloads } from "./search-setup"

function model(role: ModelInstallation["role"], sizeBytes: number, status: ModelInstallation["status"] = "missing"): ModelInstallation {
  return { role, modelId: role, sizeBytes, status, version: "1", bytesDownloaded: 0, path: null, error: null }
}
const speech = model("transcription", 465)
const meaning = model("embedding", 128)
const available = [model("acceleration", 1100), meaning, speech]

describe("search setup", () => {
  it("offers only downloads that fit the library and leaves acceleration in Settings", () => {
    expect(searchDownloads(available, 0, false, "library")).toEqual([])
    expect(searchDownloads(available, 0, true, "library")).toEqual([meaning])
    expect(searchDownloads(available, 1, false, "library")).toEqual([speech, meaning])
    expect(searchDownloads(available, 1, true, "words")).toEqual([speech])
    expect(searchDownloads(available, 0, false, "meaning")).toEqual([meaning])
    expect(searchDownloads([{ ...speech, status: "installed" }, { ...meaning, status: "installed" }], 1, true, "library")).toEqual([])
  })

  it("accounts for selections and never restarts an active download", () => {
    expect(selectedDownloads([speech, meaning], [])).toEqual({ selected: [speech, meaning], bytes: 593 })
    expect(selectedDownloads([speech, meaning], ["embedding"])).toEqual({ selected: [speech], bytes: 465 })
    expect(selectedDownloads([speech, meaning], ["embedding", "transcription"])).toEqual({ selected: [], bytes: 0 })
    const busy = model("transcription", 465, "downloading")
    const failed = model("embedding", 128, "invalid")
    expect(searchDownloads([busy, failed], 0, true, "library")).toEqual([busy, failed])
    expect(selectedDownloads([busy, failed], [])).toEqual({ selected: [failed], bytes: 128 })
  })
})
