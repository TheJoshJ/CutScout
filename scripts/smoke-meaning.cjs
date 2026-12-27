// Independent subtitles make it possible to check the intended video AND the
// jump point. The renderer can hide a hit even when the indexer found it.
const { join } = require("node:path")
const { mkdirSync, writeFileSync } = require("node:fs")
const execFile = require("node:util").promisify(require("node:child_process").execFile)
const { organizeSearchHits } = require("tsx/cjs/api").require("../apps/desktop/src/renderer/src/lib/search-workflow.ts", __filename)

const cases = [
  ["All our gear is gone.", "we lost everything"],
  ["The healer kept the party alive with just a sliver of health left.", "medic saves the team from dying"],
  ["My car ran out of fuel on the highway.", "stranded with an empty gas tank"],
  ["I got disconnected halfway through the match because my router restarted.", "internet outage during a game"],
  ["We finally got the rare sword after killing that boss five hundred times.", "valuable weapon drop after a long grind"],
  ["I can't afford the rent this month, and the landlord won't wait.", "struggling to pay for housing"],
  ["The fans are spinning at maximum speed and the processor is hitting one hundred degrees.", "computer overheating"],
  ["She was promoted from intern to department manager in just two years.", "moving up the career ladder"],
  ["I sold my old armor at the auction house to buy some potions.", "trading equipment for healing supplies"],
  ["I burned the lasagna because I forgot to set the oven timer.", "ruined dinner while cooking"],
  ["You can respawn right here without spending any gold if you die during practice.", "free retries for beginners"],
  ["I muted my microphone for the first hour of the stream. Nobody could hear me.", "broadcast audio problem"]
]
const unrelated = ["dental insurance claims", "a volcanic eruption in Iceland", "the history of the postal service", "hatching sea turtle eggs", "teaching a puppy to sit"]

module.exports = async function smokeMeaning({ root, resources, request, until }) {
  const path = join(root, "meaning")
  mkdirSync(path)
  const ffmpeg = join(resources, "runtime", "windows", "ffmpeg", "bin", "ffmpeg.exe")
  for (const [index, [text]] of cases.entries()) {
    const base = join(path, "clip" + index)
    await execFile(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=black:s=160x90:r=1", "-t", String(120 + index),
      "-metadata", "title=clip" + index, "-c:v", "mpeg4", base + ".mp4"], { windowsHide: true })
    writeFileSync(base + ".srt", [
      "1\n00:00:00,000 --> 00:00:36,000\nTake a look at this map, it shows how to get to the campsite.",
      "2\n00:00:50,000 --> 00:01:26,000\n" + text,
      "3\n00:01:40,000 --> 00:01:57,000\nThe weather was beautiful so I went for a walk."
    ].join("\n\n"))
  }
  const folder = await request("library:add-folder", { path })
  const media = await until("captioned clips", () => request("library:list-media", { sourceFolderId: folder.id, offset: 0, limit: 50 }), (items) => items.length === cases.length)
  const mediaIds = media.map((video) => video.id)
  await until("caption embeddings", () => request("jobs:list"), (jobs) =>
    jobs.filter((job) => mediaIds.includes(job.mediaId) && job.stage === "embed" && job.status === "succeeded").length === cases.length)
  for (const mode of ["semantic", "hybrid"]) {
    let first = 0, found = 0
    for (const [i, query] of [...cases.map((pair) => pair[1]), ...unrelated].entries()) {
      const { hits, indexedChunkCount } = await request("search:query", { query, mode, mediaIds, includeMissing: false, limit: 100 })
      if (indexedChunkCount !== cases.length * 3) throw new Error("Wrong number of searchable passages within the selection")
      const { groups } = organizeSearchHits(hits, { mode, passages: indexedChunkCount })
      if (i >= cases.length) {
        if (groups.length) throw new Error("Unexpected strong match for " + query)
        continue
      }
      const rank = groups.flatMap((group) => group.hits).findIndex((hit) => hit.title === "clip" + i + ".mp4" && hit.startMs === 50_000)
      if (rank === 0) first++
      if (rank >= 0) found++
    }
    console.log(mode, { first, found, total: cases.length, unrelatedRejected: unrelated.length })
    if (first < 10 || found !== cases.length) throw new Error("Paraphrase search regressed")
  }

  // Several subjects in one passage. The old fallback jumped to 0:00.
  const timing = join(root, "timing")
  mkdirSync(timing)
  await execFile(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=black:s=160x90:r=1", "-t", "45",
    "-c:v", "mpeg4", join(timing, "mixed.mp4")], { windowsHide: true })
  writeFileSync(join(timing, "mixed.srt"), [
    "1\n00:00:00,000 --> 00:00:05,000\nI was going to go for a walk.",
    "2\n00:00:12,000 --> 00:00:17,000\nLet me finish this last round.",
    "3\n00:00:26,500 --> 00:00:36,000\n" + cases[6][0]
  ].join("\n\n"))
  const mixed = await request("library:add-folder", { path: timing })
  const [asset] = await until("mixed clip", () => request("library:list-media", { sourceFolderId: mixed.id, offset: 0, limit: 1 }), (items) => items.length)
  await until("mixed clip indexed", () => request("jobs:list"), (jobs) => jobs.some((job) =>
    job.mediaId === asset.id && job.stage === "embed" && job.status === "succeeded"))
  const result = await request("search:query", { query: cases[6][1], mode: "semantic", mediaIds: [asset.id], includeMissing: false, limit: 1 })
  if (result.hits[0]?.startMs !== 26_500 || result.hits[0].transcriptExcerpt !== cases[6][0]) throw new Error("Wrong jump point in a mixed passage")
  console.log("PASS: found the unspoken paraphrase and its exact cue at 26.5 seconds")
}
