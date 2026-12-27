import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { createServer, type RequestListener, type Server } from "node:http"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { downloadVerifiedFile, ModelManager, type ModelPackageManifest } from "./models.js"

const contents: Record<string, Buffer> = { "model.bin": Buffer.from("small model fixture"), "config.json": Buffer.from("{}") }
let root: string
let server: Server
let manifest: ModelPackageManifest
let requests: string[]
/** Answers range requests the way Hugging Face does, including "416" for a file that is already complete. */
let respond: RequestListener

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "vod-search-model-"))
  requests = []
  respond = (request, response) => {
    const bytes = contents[request.url!.slice(1)]!
    const offset = Number(/bytes=(\d+)-/.exec(request.headers.range ?? "")?.[1] ?? 0)
    if (offset >= bytes.length) response.writeHead(416).end()
    else response.writeHead(offset > 0 ? 206 : 200).end(bytes.subarray(offset))
  }
  server = createServer((request, response) => {
    requests.push(`${request.url} ${request.headers.range ?? "all"}`)
    respond(request, response)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Fixture server failed to start")
  manifest = {
    id: "fixture", version: "1", role: "embedding", displayName: "Fixture", license: "MIT", licenseUrl: "",
    files: Object.entries(contents).map(([path, bytes]) => ({
      path, url: `http://127.0.0.1:${address.port}/${path}`, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex")
    }))
  }
})
afterEach(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  await rm(root, { recursive: true, force: true })
})

describe("downloadVerifiedFile", () => {
  const download = async (existing: Record<string, string | Buffer> = {}): Promise<string> => {
    for (const [name, content] of Object.entries(existing)) await writeFile(join(root, name), content)
    await downloadVerifiedFile(manifest.files[0]!, join(root, "model.bin"), new AbortController().signal)
    expect(await readdir(root)).toEqual(["model.bin"])
    return readFile(join(root, "model.bin"), "utf8")
  }

  it("downloads and verifies a model artifact", async () => {
    expect(await download()).toBe("small model fixture")
  })

  it("continues a download that was cut off", async () => {
    expect(await download({ "model.bin.partial": "small mo" })).toBe("small model fixture")
    expect(requests).toEqual(["/model.bin bytes=8-"])
  })

  it("only checks a download that was complete but never renamed", async () => {
    expect(await download({ "model.bin.partial": contents["model.bin"]! })).toBe("small model fixture")
    expect(requests).toEqual([])
  })

  it("starts over when the server ignores the range", async () => {
    respond = (_request, response) => { response.writeHead(200).end(contents["model.bin"]) }
    expect(await download({ "model.bin.partial": "small mo" })).toBe("small model fixture")
  })

  it("discards a damaged download so that the next attempt can succeed", async () => {
    await expect(download({ "model.bin.partial": "small mXdel fixture" })).rejects.toThrow("Checksum mismatch")
    expect(await download()).toBe("small model fixture")
  })
})

describe("ModelManager", () => {
  const status = async (manager: ModelManager) => (await manager.list())[0]!

  it.runIf(process.platform === "win32")("verifies the archive before extraction and checks the installed files after restart", async () => {
    const target = join(root, "fixture", "1")
    await mkdir(target, { recursive: true })
    await writeFile(join(root, "model.bin"), contents["model.bin"]!)
    const zip = join(target, "runtime.zip")
    execFileSync("tar.exe", ["-acf", zip, "-C", root, "model.bin"], { windowsHide: true })
    const bytes = await readFile(zip)
    manifest.files = [{ path: "runtime.zip", url: manifest.files[0]!.url, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }]
    manifest.unpack = [{ path: "model.bin", sizeBytes: contents["model.bin"]!.length }]
    const manager = new ModelManager(root, [manifest])
    await manager.install("fixture")
    expect(requests).toEqual([])
    expect((await readdir(target)).sort()).toEqual(["installed.json", "model.bin"])
    expect(await status(new ModelManager(root, [manifest]))).toMatchObject({ status: "installed" })
    await writeFile(join(target, "model.bin"), "truncated")
    expect(await status(manager)).toMatchObject({ status: "missing" })
    await writeFile(zip, bytes)
    await manager.install("fixture")
    expect(await status(manager)).toMatchObject({ status: "installed" })
  })

  it("downloads only the files that are not there yet", async () => {
    const path = join(root, "fixture", "1", "model.bin")
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, contents["model.bin"]!)
    const manager = new ModelManager(root, [manifest])
    expect(await status(manager)).toMatchObject({ status: "missing", bytesDownloaded: 19, sizeBytes: 21 })
    await manager.install("fixture")
    expect(requests).toEqual(["/config.json all"])
    expect(await status(manager)).toMatchObject({ status: "installed", bytesDownloaded: 21 })
  })

  it("does not call a package installed when one of its files is gone", async () => {
    const manager = new ModelManager(root, [manifest])
    await manager.install("fixture")
    await rm(join(root, "fixture", "1", "config.json"))
    expect(await status(manager)).toMatchObject({ status: "missing" })
  })

  it("says in plain words that a download failed, and can try again", async () => {
    const answer = respond
    respond = (_request, response) => { response.writeHead(503).end() }
    const manager = new ModelManager(root, [manifest])
    await expect(manager.install("fixture")).rejects.toThrow(/^Fixture could not be downloaded\. .+\nModel download failed with HTTP 503$/)
    expect(await status(manager)).toMatchObject({ status: "invalid" })
    respond = answer
    await manager.install("fixture")
    expect(await status(manager)).toMatchObject({ status: "installed", error: null })
  })
})
