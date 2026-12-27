import type { SearchRequest } from "@vod-search/contracts"
import { beforeEach, describe, expect, it, vi } from "vitest"

const query = vi.fn<(request: SearchRequest) => Promise<unknown>>()
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined })
vi.stubGlobal("window", { vodSearch: { search: { query } } })
const { coalesce, useApp } = await import("./app-store")
const search = (): ReturnType<typeof useApp.getState>["search"] => useApp.getState().search

describe("search", () => {
  beforeEach(async () => {
    query.mockReset().mockResolvedValue({ hits: [], indexedChunkCount: 40, elapsedMs: 1 })
    useApp.getState().clearSearch()
    useApp.getState().setQuery("dragon")
    await useApp.getState().runSearch()
  })

  it("says why it failed instead of showing no matches, and recovers", async () => {
    query.mockRejectedValueOnce(new Error("The index is busy.\nSQLITE_BUSY"))
    await useApp.getState().runSearch()
    expect(search()).toMatchObject({ error: "The index is busy.", hits: [], searching: false })
    await useApp.getState().runSearch()
    expect(search()).toMatchObject({ error: null, passages: 40 })
  })

  it("waits for a whole date before searching again", () => {
    for (const typed of ["0002-01-01", "0020-01-01", "0202-01-01"]) useApp.getState().setFilters({ dateFrom: typed })
    expect(query).toHaveBeenCalledTimes(1)
    useApp.getState().setFilters({ dateFrom: "2026-01-01" })
    expect(query).toHaveBeenCalledTimes(2)
    expect(query.mock.lastCall![0]).toMatchObject({ createdAfterMs: new Date(2026, 0, 1).getTime() })
  })

  it("limits retrieval to a selected video until the search is cleared", () => {
    useApp.getState().setFilters({ mediaId: "one", mode: "semantic", dateFrom: "2026-01-01", dateTo: "2026-02-01" })
    expect(query.mock.lastCall![0]).toMatchObject({ mediaIds: ["one"], mode: "semantic" })
    useApp.getState().clearSearch()
    expect(search()).toMatchObject({ mediaId: null, dateFrom: "", dateTo: "", mode: "hybrid", query: "", submitted: null })
  })

  it("can choose a scope before submitting and broaden without changing the query or mode", async () => {
    const { clearSearch, setFilters, setQuery, runSearch } = useApp.getState()
    clearSearch()
    setFilters({ mediaId: "one", dateFrom: "2026-01-01", mode: "semantic" })
    expect(query).toHaveBeenCalledTimes(1)
    setQuery("gems")
    await runSearch()
    expect(query.mock.lastCall![0]).toMatchObject({ query: "gems", mediaIds: ["one"], mode: "semantic" })
    setFilters({ mediaId: null, dateFrom: "", dateTo: "" })
    expect(query.mock.lastCall![0]).toMatchObject({ query: "gems", mediaIds: [], mode: "semantic" })
    expect(query.mock.lastCall![0]).not.toHaveProperty("createdAfterMs")
  })

  it("does not submit a draft or close the video when changing the scope", () => {
    const { setQuery, openVideo, setFilters } = useApp.getState()
    openVideo({ mediaId: "one", title: "Day 31" }, null)
    setQuery("draft")
    setFilters({ mediaId: "one" })
    expect(useApp.getState().openedVideo?.mediaId).toBe("one")
    expect(search()).toMatchObject({ submitted: "dragon", query: "draft" })
    expect(query.mock.lastCall![0]).toMatchObject({ query: "dragon", mediaIds: ["one"] })
  })
})

describe("coalesce", () => {
  it("folds a burst into one run now and one afterwards", async () => {
    vi.useFakeTimers()
    const task = vi.fn(async () => undefined)
    const run = coalesce(task, 3_000)
    for (let count = 0; count < 60; count += 1) run()
    expect(task).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(task).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })
})
