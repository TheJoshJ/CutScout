// Run after pnpm build and the desktop predev native rebuild. Uses only generated media.
// CUTSCOUT_SMOKE_MODELS: folder with downloaded models. CUTSCOUT_SMOKE_BUILD: another build than apps/desktop/out.
const { createRequire } = require("node:module")
const { join, resolve } = require("node:path")
const { existsSync, mkdirSync, mkdtempSync, writeFileSync } = require("node:fs")
const { cp, lstat, rm } = require("node:fs/promises")
const { promisify } = require("node:util")
const execFile = promisify(require("node:child_process").execFile)
const desktopRequire = createRequire(join(__dirname, "..", "apps", "desktop", "package.json"))
const { app, utilityProcess } = desktopRequire("electron")
const project = resolve(__dirname, "..")
mkdirSync(join(project, ".cache"), { recursive: true })
const root = mkdtempSync(join(project, ".cache", "ingestion-smoke-"))
const source = join(root, "source")
mkdirSync(source)
const build = resolve(process.env.CUTSCOUT_SMOKE_BUILD ?? join(project, "apps", "desktop", "out"))
const resources = resolve(process.env.CUTSCOUT_SMOKE_RESOURCES ?? join(project, "resources"))
const existingModels = process.env.CUTSCOUT_SMOKE_MODELS
const benchmark = process.argv.includes("--benchmark")
let child
const pending = new Map()
let nextId = 0

// The indexer clears the work directory next to its models. Give it private files, never a junction.
async function copyModels(names) {
  if (!existingModels) return
  for (const name of names) {
    const from = resolve(existingModels, name)
    if (existsSync(from)) await cp(from, join(root, "models", name), {
      recursive: true, filter: async (path) => !(await lstat(path)).isSymbolicLink()
    })
  }
}

function request(method, payload, timeoutMs = 30000) {
  return new Promise((resolveRequest, reject) => {
    const id = String(++nextId)
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timed out: ${method}`)) }, timeoutMs)
    pending.set(id, { resolve: resolveRequest, reject, timer })
    child.postMessage({ type: "request", id, method, payload })
  })
}

async function until(label, read, matches, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs
  let latest
  while (Date.now() < deadline) {
    latest = await read()
    if (matches(latest)) return latest
    await new Promise((resolveWait) => setTimeout(resolveWait, benchmark ? 50 : 300))
  }
  throw new Error(`${label}: ${JSON.stringify(latest)}`)
}

async function generateSmokeFixtures() {
  const wav = join(root, "voice.wav")
  const escapedWav = wav.replaceAll("'", "''")
  await execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    `Add-Type -AssemblyName System.Speech; $speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer; $speaker.SetOutputToWaveFile('${escapedWav}'); $speaker.Speak('The blue shield protects the knight from the dragon.'); $speaker.Dispose()`], { windowsHide: true })
  const ffmpeg = join(resources, "runtime", "windows", "ffmpeg", "bin", "ffmpeg.exe")
  for (const name of ["captioned", "speech"]) {
    await execFile(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=black:s=160x90:r=10", "-i", wav,
      "-shortest", "-c:v", "mpeg4", "-q:v", "5", "-c:a", "aac", join(source, `${name}.mp4`)], { windowsHide: true })
  }
  await execFile(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=black:s=160x90:r=10", "-t", "2",
    "-c:v", "mpeg4", join(source, "mute.mp4")], { windowsHide: true })
  writeFileSync(join(source, "captioned.srt"), "1\n00:00:00,000 --> 00:00:03,000\nThe sapphire shield protects the knight from the dragon.\n")
}

app.whenReady().then(async () => {
  try {
    if (!benchmark) await generateSmokeFixtures()
    const env = { ...process.env }
    for (const key of Object.keys(env)) if (["path", "temp", "tmp"].includes(key.toLowerCase())) delete env[key]
    env.Path = join(process.env.SystemRoot, "System32")
    // The indexer clears old leftovers from the temporary folder it is given.
    env.TEMP = env.TMP = join(root, "temp")
    mkdirSync(env.TEMP)
    Object.assign(env, {
      VOD_SEARCH_DB_PATH: join(root, "index.db"), VOD_SEARCH_MODELS_PATH: join(root, "models"),
      VOD_SEARCH_RESOURCES_PATH: resources, VOD_SEARCH_CODEX_PATH: join(root, "no-codex.exe"),
      VOD_SEARCH_CODEX_MANAGED_PATH: join(root, "no-managed-codex.exe"), VOD_SEARCH_CODEX_PREFIX_ARGS: "[]",
      VOD_SEARCH_SHERPA_SEGMENTATION_MODEL_PATH: join(root, "no-speaker-model.onnx")
    })
    await new Promise((ready, reject) => {
      child = utilityProcess.fork(join(build, "main", "indexer.js"), [], { env, stdio: "pipe" })
      child.stderr.on("data", (chunk) => process.stderr.write(String(chunk)))
      child.on("exit", (code) => reject(new Error(`Indexer exited ${code}`)))
      child.on("message", (message) => {
        if (message.type === "event" && message.name === "ready") ready()
        if (message.type !== "response") return
        const waiting = pending.get(message.id)
        if (!waiting) return
        pending.delete(message.id)
        clearTimeout(waiting.timer)
        if (message.error) waiting.reject(new Error(message.error))
        else waiting.resolve(message.result)
      })
    })
    if (benchmark) {
      await copyModels(["whisper-small-en", "whisper-cuda"])
      await require("./benchmark-ingestion.cjs")({ root, resources, request, until })
    } else {
      await smoke()
    }
    await new Promise((resolveExit, reject) => {
      const timer = setTimeout(() => reject(new Error("Indexer did not shut down gracefully")), 5000)
      child.once("exit", () => { clearTimeout(timer); resolveExit() })
      child.postMessage({ type: "shutdown" })
    })
    child = null
    if (benchmark) await rm(root, { recursive: true, force: true, maxRetries: 5 })
    else if (existingModels) await rm(join(root, "models"), { recursive: true, force: true, maxRetries: 5 })
    console.log("PASS: graceful indexer shutdown")
    app.exit(0)
  } catch (error) {
    child?.kill()
    console.error(error)
    app.exit(1)
  }
})

async function smoke() {
  const folder = await request("library:add-folder", { path: source })
  await until("scan", () => request("library:list-folders"), (folders) => folders.find((item) => item.id === folder.id)?.lastScanAtMs)
  const keyword = await request("search:query", { query: "sapphire shield", mode: "keyword", includeMissing: false, limit: 10 })
  if (!keyword.hits.length) throw new Error("Captions were not searchable without models or Codex")
  console.log("PASS: subtitle ingestion and keyword search without any model or account")
  await until("missing-model explanation", () => request("jobs:list"), (jobs) => jobs.some((job) => job.stage === "transcribe" && job.blockedReason?.includes("Speech recognition needs")))
  console.log("PASS: missing speech model has an actionable blocked reason")
  await request("jobs:pause-all", "manual")
  await copyModels(["whisper-small-en", "bge-small-en-v1.5", "whisper-cuda"])
  for (const modelId of ["bge-small-en-v1.5", "whisper-small-en"]) {
    if ((await request("models:list")).some((model) => model.modelId === modelId && model.status === "installed")) continue
    console.log(`Preparing ${modelId} for local smoke test`)
    await request("models:download", modelId, 600000)
  }
  await new Promise((resolveWait) => setTimeout(resolveWait, 2000))
  if ((await request("jobs:list")).some((job) => job.stage !== "probe" && job.status !== "queued" && job.status !== "cancelled")) throw new Error("A job started while processing was paused")
  await request("jobs:resume-all")
  console.log("PASS: nothing starts while processing is paused")
  const jobs = await until("local transcription and embeddings", () => request("jobs:list"), (items) =>
    items.some((job) => job.stage === "transcribe" && job.status === "succeeded") &&
    items.filter((job) => job.stage === "embed" && job.status === "succeeded").length === 2)
  if (jobs.some((job) => job.stage === "enrich" && job.status === "succeeded")) throw new Error("Unexpected external enrichment")
  const media = await request("library:list-media", { offset: 0, limit: 10 })
  const mute = media.find((item) => item.displayName === "mute.mp4")
  if (mute?.hasAudio !== false || jobs.some((job) => job.mediaId === mute.id && job.stage !== "probe")) throw new Error("A video without sound was queued for more than reading its file")
  console.log("PASS: a video without sound is only read")
  const semantic = await request("search:query", { query: "a knight protected from a dragon", mode: "semantic", includeMissing: false, limit: 10 })
  if (!semantic.hits.length) throw new Error("Semantic search had no results without Codex")
  console.log("PASS: real Whisper transcription, BGE embeddings, and semantic search without Codex")
  await require("./smoke-meaning.cjs")({ root, resources, request, until })
  const unavailable = join(root, "unavailable")
  const failed = await request("library:add-folder", { path: unavailable })
  await until("scan failure", () => request("library:get-folder", failed.id), (item) => item.scanState === "failed" && item.scanError)
  mkdirSync(unavailable)
  await request("library:rescan", failed.id)
  await until("scan recovery", () => request("library:get-folder", failed.id), (item) => item.scanState === "idle" && item.scanError === null && item.lastScanAtMs)
  console.log("PASS: failed source scan recovers with Rescan now")
  console.log(`Generated fixtures and index: ${root}`)
}
