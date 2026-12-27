# Architecture guide

CutScout is an Electron app in a small pnpm workspace. The packages hold logic
that does not need Electron. `apps/desktop` holds the app itself.

## Processes

| Process | Code | Owns |
| --- | --- | --- |
| Main | `apps/desktop/src/main` | Windows, tray, dialogs, updates, playback, thumbnails, exports, Codex setup |
| Preload | `apps/desktop/src/preload` | The `VodSearchApi` that the renderer sees as `window.vodSearch` |
| Renderer | `apps/desktop/src/renderer` | Everything on screen |
| Indexer | `apps/desktop/src/indexer` | The database, folder scans, jobs, search and AI models |

The renderer is sandboxed. It never opens the database or starts a program. It
calls the preload, which sends an IPC message to the main process. Main answers
it, or passes it on to the indexer. The indexer is an Electron utility process,
so slow work never blocks a window. Main restarts it after a crash.

Speaker detection blocks its thread for minutes, so the indexer runs it in one
more process (`speaker-process.ts` starts `sherpa-worker.ts`).

## Packages

- `packages/contracts`: Zod schemas, types and IPC channels that processes share.
- `packages/database`: the SQLite schema and queries, with FTS5 and `sqlite-vec`.
- `packages/search`: subtitle parsing, chunking, and how results are ranked.
- `packages/inference`: FFmpeg, Whisper, Sherpa ONNX, BGE, Codex and OpenCode, and
  verified downloads.

```text
renderer -> preload -> main -> indexer -> database, search, inference
                  all of them -> contracts
```

Packages must not import from `apps/desktop`. The renderer must not import
`database` or `inference`.

## Main process

`index.ts` starts the app and registers the IPC handlers. The work is in the
files beside it:

- `indexer-client.ts`: starts, restarts and stops the indexer, and matches answers
  to requests.
- `media-protocol.ts`: serves videos to the player with byte ranges, under
  `vod-media://`.
- `thumbnails.ts`: extracts frames with FFmpeg and keeps them on disk.
- `external-media.ts` and `short-form-export.ts`: clips, shorts, and opening a video
  in another player.
- `export-file.ts`: writes every export to a temporary file first, so a failed
  export never replaces a good file or touches the source.
- `codex-manager.ts`, `auto-update.ts`, `tray-lifecycle.ts`: what their names say.

## Indexer

- `index.ts`: answers requests and decides which kinds of job can run now.
- `library-folders.ts`: watches folders and starts scans. `scanner.ts` does a scan.
  A file that another program holds, such as a video still being copied, is left
  out and scanned once it is free. A connected folder keeps fingerprints in
  memory. A file event, a change in identity or timestamps, or a disconnected
  folder invalidates them. Captions and shared metadata are checked on each scan.
- `recording-date.ts`: when a video was recorded, from its file name or its file
  times.
- `scheduler.ts`: runs up to one, four or six file probes together at Light,
  Balanced or Full speed. Model jobs run one at a time. Each running job has
  its own cancellation signal so removing a folder stops only that folder's work.
- `job-runners.ts` prepares search by meaning one passage at a time. Each
  vector and version are saved together. On startup CutScout clears version
  markers for missing vectors, then schedules only the work still needed.
- `thread-counts.ts`: how many processor threads each model gets at each speed.
- `packages/inference/src/whisper-cuda.ts`: optional verified Windows runtime.
  Whisper reuses the same temporary audio for a CPU retry if CUDA fails.
  An explicit `VOD_SEARCH_WHISPER_PATH` takes precedence over both bundled and
  downloaded executables.
- `job-readiness.ts`: why a waiting job cannot start.
- `shared-metadata.ts`: reads and writes the `.vod-search` files. Captions next to
  a video win if they changed after the shared file was written.
- `temporary-files.ts`: keeps extracted audio in one folder that is emptied at every
  start.

A video goes through these jobs. A job that has nothing to do is skipped or
cancelled.

| Job | Result | Needs |
| --- | --- | --- |
| `probe` | Length, tracks, embedded subtitles | FFmpeg, included |
| `transcribe` | Transcript, if there were no subtitles | The Whisper download |
| `diarize` | Who speaks when | Sherpa ONNX, included |
| `enrich` | Topics | AI summaries turned on |
| `embed` | Vectors for search by meaning | The BGE download |

Jobs are stored in the database. A job that was running when the app closed goes
back to the queue. The result of a job is dropped if the video, its transcript or
the summary settings changed in the meantime.

## Database

`repository.ts` is the only way in for the indexer and the search service. It hands
some work to `job-repository.ts` (jobs, settings and library totals) and
`search-repository.ts` (search queries). `repository-helpers.ts` maps rows and does
the math on voice vectors.

`migrations.ts` holds the schema. Never change a migration that was released; add
one. `openLibraryDatabase` in `database.ts` compares the migrations in an index with
the ones this build knows. If the index has others, this build leaves it
read-only and keeps its own `cutscout.db` in the same folder.

`caption-library.ts` recognizes the VOD Search YouTube schema. On request it
copies saved captions to a separate, unwatched library source in one transaction.
Only the local embedding job runs for these entries. The main process builds a
YouTube link from the validated ID and the selected time when the user asks.

## Finding moments

The vector search and full-text search both apply date and video filters before
ranking. `SearchService.searchMoments` uses the local BGE model to compare
short timed extracts within up to seven leading meaning-only passages. A small
in-memory cache avoids repeating model work. A nearby related passage adds
support, and overlapping hits collapse after the jump times are chosen.
Exact word matches keep their original timing. The renderer can reveal
lower-scoring hits without another query.

## AI summaries

`TranscriptEnricher` in `packages/inference/src/topic-analysis.ts` is what a provider
has to do: take the transcript text, return topics. The answer is checked against a
schema and the transcript before it replaces anything. `codex.ts` and `opencode.ts`
implement it.

Codex runs as a program with its own sign-in. For OpenCode, CutScout starts a
server on `127.0.0.1`. Its sessions may only use the structured output tool.
OpenCode keeps the credentials. CutScout's settings only hold the provider, the
model and the effort. New libraries start with summaries off.

## Renderer

`App.tsx` draws the frame and the current screen, and nothing else.

- `state/app-store.ts`: the state that several screens share, and the actions on it.
  It reloads when the indexer reports a change. Use narrow selectors, so a
  progress update does not redraw every screen.
- `features/<name>`: one folder for each screen: `library`, `review` (one video),
  `shorts`, `speakers`, `activity` and `settings`.
- `components/ui`: buttons, inputs, menus and other basic parts.
  `components/shell`: title bar, navigation and the drop target. `components`:
  parts that more than one feature uses.
- `lib`: functions without React, such as formatting, search and job descriptions.
- `dev-mock.ts`: made-up data for running the interface in a browser.

Keep a component in its feature until a second feature needs it. Put decisions in
plain functions next to the component, such as `features/settings/schedule-model.ts`,
so they can be tested without a browser. The look and the wording follow
[the design system](../.interface-design/system.md).

Wrap calls to `window.vodSearch` in `attempt("What didn’t happen", …)`. It shows a
message when they fail.

## Errors

An error that can reach a person starts with a sentence for that person: what
happened and what to do. The technical cause follows on the next lines.
`explainError` in `packages/inference/src/process.ts` builds these.

## Adding a feature

1. If data crosses a process boundary, add its Zod schema, IPC channel and API method
   in `packages/contracts`.
2. Do the work in the process that owns it, and add the method to the preload.
3. Put the interface in a feature folder.
4. Test plain logic next to it, and test process code where it meets files, programs
   or the database.
