// better-sqlite3 is compiled for one runtime at a time: system Node right after
// `pnpm install`, Electron after `pnpm dev`. Run Vitest on whichever one can
// load it, so tests never need a rebuild.
import { spawn, spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"

const root = new URL("..", import.meta.url)
const databasePackage = fileURLToPath(new URL("packages/database/package.json", root))
const probe = `const D=require("node:module").createRequire(${JSON.stringify(databasePackage)})("better-sqlite3");new D(":memory:").close()`
const runsDatabase = (runtime) => spawnSync(runtime.path, ["-e", probe], { env: runtime.env, stdio: "ignore" }).status === 0

const runtimes = [{ path: process.execPath, env: process.env }]
try {
  const electron = createRequire(new URL("apps/desktop/package.json", root))("electron")
  runtimes.unshift({ path: electron, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } })
} catch { /* Electron's binary is not downloaded yet; system Node can still run the suite. */ }

const runtime = runtimes.find(runsDatabase)
if (!runtime) {
  console.error("better-sqlite3 is not built for Node or Electron. Run: pnpm --filter @vod-search/desktop predev")
  process.exit(1)
}

const child = spawn(runtime.path, [fileURLToPath(new URL("node_modules/vitest/vitest.mjs", root)), ...process.argv.slice(2)], {
  cwd: fileURLToPath(root),
  env: runtime.env,
  stdio: "inherit"
})
child.on("exit", (code) => process.exit(code ?? 1))
