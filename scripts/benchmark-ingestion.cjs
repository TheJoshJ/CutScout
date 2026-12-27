// Runs inside the same isolated Electron utility process harness as the ingestion smoke test.
const { execFile } = require("node:child_process")
const { appendFile, copyFile, mkdir, writeFile } = require("node:fs/promises")
const { join } = require("node:path")
const run = require("node:util").promisify(execFile)

const count = 80
const speech = [
  "The first thing we need to do today is bring the team back together. We lost our map after we crossed the river and there is a storm coming over the hills.",
  "If you look carefully you can see the blue shield on the table next to the window. Pick that up and bring it with you.",
  "Good morning everybody, thanks for joining the stream. I hope you all had a wonderful weekend.",
  "Yesterday we spent a couple of hours looking for a better way to get through the castle. There are three entrances and the easiest one is probably the tunnel under the bridge.",
  "Watch out for the dragon. It comes around the corner without warning. That was close. I really thought we were going to lose everything this time.",
  "Can you see the other players on the left side of the screen? Wait until the timer reaches zero before you try the next jump. There we go.",
  "The next round starts in about ten minutes. While we wait, let me show you how to change the camera angle and adjust the volume on your microphone.",
  "The menu is hidden behind the little green button at the top. I will put a link in the description later this afternoon.",
  "Thanks again to everyone who helped us get here. Before we finish I want to check the final score and save a copy of the recording. The golden key opens the last door."
].join(" ")

async function fixtures(resources, root) {
  const wav = join(root, "voice.wav")
  const clips = join(root, "clips")
  const source = join(root, "source")
  const video = join(source, "speech.mp4")
  await mkdir(clips)
  await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    `Add-Type -AssemblyName System.Speech; $voice = New-Object System.Speech.Synthesis.SpeechSynthesizer; $voice.SetOutputToWaveFile('${wav.replaceAll("'", "''")}'); $voice.Speak('${speech.replaceAll("'", "''")}'); $voice.Dispose()`], { windowsHide: true })
  await run(join(resources, "runtime/windows/ffmpeg/bin/ffmpeg.exe"), [
    "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=15", "-i", wav,
    "-shortest", "-c:v", "mpeg4", "-q:v", "5", "-c:a", "aac", "-ar", "48000", video
  ], { windowsHide: true })
  const stamp = (ms) => new Date(ms).toISOString().slice(11, 23).replace(".", ",")
  for (let i = 0; i < count; i++) {
    const name = join(clips, `video-${i}`)
    await copyFile(video, name + ".mp4")
    await appendFile(name + ".mp4", String(i)) // Give each recording a distinct fingerprint.
    await writeFile(name + ".srt", Array.from({ length: 40 }, (_, j) =>
      `${j + 1}\n${stamp(j * 2000)} --> ${stamp(j * 2000 + 1800)}\nThe camera followed the dragon across the valley for round ${i} at checkpoint ${j}.\n`
    ).join("\n"))
  }
  return { clips, source }
}

module.exports = async function benchmark({ root, resources, request, until }) {
  const mode = process.env.CUTSCOUT_BENCH_MODE || "normal"
  await request("jobs:set-resource-mode", mode)
  const { clips, source } = await fixtures(resources, root)
  const jobs = async () => {
    const rows = await request("jobs:list")
    const failed = rows.find((job) => job.status === "failed")
    if (failed) throw new Error(failed.error)
    return rows
  }
  const start = Date.now()
  const folder = await request("library:add-folder", { path: clips })
  const scan = await until("scan", () => request("library:get-folder", folder.id), (item) => item.lastScanAtMs)
  const probes = await until("inspection", jobs, (rows) => rows.filter((job) => job.stage === "probe" && job.status === "succeeded").length === count)
  const ready = Math.max(scan.lastScanAtMs, ...probes.filter((job) => job.stage === "probe").map((job) => job.updatedAtMs))
  const rescanStart = Date.now()
  await request("library:rescan", folder.id)
  const rescan = await until("rescan", () => request("library:get-folder", folder.id), (item) => item.lastScanAtMs > scan.lastScanAtMs)
  console.log({ mode, videos: count, scanMs: scan.lastScanAtMs - start, importMs: ready - start, rescanMs: rescan.lastScanAtMs - rescanStart })
  if (!(await request("models:list")).some((model) => model.role === "transcription" && model.status === "installed")) {
    console.log("For speech timings, set CUTSCOUT_SMOKE_MODELS to a folder containing the installed speech model.")
    return
  }
  const speechStart = Date.now()
  await request("library:add-folder", { path: source })
  const finished = await until("speech", jobs, (rows) => rows.some((job) => job.stage === "transcribe" && job.status === "succeeded"), 300000)
  const job = finished.find((row) => row.stage === "transcribe" && row.status === "succeeded")
  const { media, transcript } = await request("media:detail", job.mediaId)
  const hit = await request("search:query", { query: "golden key", mode: "keyword", mediaIds: [job.mediaId] })
  if (!hit.hits.length) throw new Error("The final phrase was not searchable")
  const gpu = (await request("models:list")).find((model) => model.role === "acceleration")
  const elapsedMs = job.updatedAtMs - speechStart
  console.log({ device: mode !== "low" && gpu?.status === "installed" && !gpu.error ? "NVIDIA" : "CPU",
    durationMs: media.durationMs, elapsedMs, realtime: (media.durationMs / elapsedMs).toFixed(1) + "x", lines: transcript.length, finalPhraseMs: hit.hits[0].startMs })
}
