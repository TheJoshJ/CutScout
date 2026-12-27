# CutScout

CutScout finds moments in long videos. Point it at the folders where you keep
your streams and recordings, search for what was said, jump to that second, and
cut a clip or a vertical short from it. It runs on Windows.

Everything happens on your computer. Your videos are read where they are and are
never changed or uploaded. AI summaries are the one optional feature that sends
anything about your videos away, and they are off until you turn them on.

## Download

[Download the latest Windows installer](https://github.com/TheJoshJ/CutScout/releases/latest).
You do not need anything else to install it. It is not code-signed yet, so Windows
SmartScreen may ask you to confirm it.

## What it does

- **Library.** Watches your folders, including subfolders, for `.mp4`, `.mkv`,
  `.webm`, `.mov`, `.avi`, `.m4v` and `.ts` files. A video that is renamed or
  moved keeps its transcript. One that is still being copied appears when that
  is done.
- **Transcripts.** Uses `.srt`, `.vtt` or `.ass` files next to a video, or
  subtitles inside it. Other videos are transcribed with Whisper small.en, which
  understands English.
- **Search.** Finds exact words, similar meaning, or the best mix of both, and
  opens the video at that moment. Choose **All videos** beside the search field
  to pick a recording or a date range before or after searching. Use the × beside
  the active filters to search the whole library again. The recording date
  comes from a date at the start of the file name, such as `2026-11-04`, or else
  from the file itself.
- **Review.** Plays the video next to its transcript, matches, topics and
  speakers. Press `?` for the keyboard shortcuts.
- **Saved YouTube transcripts.** Read the highlighted line offline or open
  YouTube at that time. A transcript-only library opens in list view unless
  you’ve chosen a layout. Clips and shorts require a local video file.
- **Speakers.** Tells voices apart. Name a voice once and CutScout recognizes it
  in your other videos.
- **Clips and shorts.** Exports a part of a video as MP4, or turns it into a
  1080 × 1920 short with one or two crops and captions from the transcript.
- **Activity.** Shows what is being processed, what waits and why, and what
  failed. Work goes on while the window is closed and after a restart, and pauses
  on battery.

CutScout only knows what is said. It cannot find something that is only visible.

## First run

1. Choose **Add folder** in the Library, or drop a folder on the window. Videos
   with subtitles can be searched as soon as they are read.
2. In **Set up search**, choose **Speech recognition** (465 MB) for recordings
   without subtitles or **Search by meaning** (128 MB) to find related lines.
   When both are available, you can download them together.
3. Choose **Later** to keep browsing. Reopen **Set up search** in the library
   whenever you’re ready.

**Activity** shows transcription progress and any videos waiting for setup.
**Settings → Speech and search** lists all downloads. CutScout verifies each
download against a pinned SHA-256 hash.

The search model indexes passages as they become available. **Settings →
Speech and search** shows how many are ready. An interrupted job resumes with
the remaining passages. For a paraphrase, CutScout compares short stretches of
speech in the leading results to find a more precise starting time. It shows
up to four related moments per video and ten overall by default. Choose
**Explore other possibilities** to see lower-ranked lines five at a time.
They stay separate from the main result count. Word matches have no such cap.

On Windows PCs with an NVIDIA driver, **NVIDIA acceleration** is an optional
download for speech recognition. It uses the same Whisper model. Allow 2 GB of
free space during installation and about 1.1 GB afterwards. The driver can take
extra time to prepare the first video. If acceleration fails, CutScout retries
on the CPU and stays on the CPU until you restart it.

## Settings

| Section | What is there |
| --- | --- |
| Folders | Add, scan, share or remove folders |
| Speech and search | Speech recognition, search by meaning, speaker recognition |
| Processing | Pause, speed, and the hours in which work may run |
| AI summaries | Off, Codex or OpenCode |
| Exports | Where clips and shorts are saved |
| Appearance and about | Theme, version, and where the library index is |

Finding videos, transcribing and summarizing each have their own hours, and
those can run past midnight. Work that has started always finishes. **Scan now**
on a folder ignores the hours. Preparing search by meaning is quick and has no
hours of its own.

Under **Settings → Processing**, **Balanced** keeps Whisper's normal accuracy
settings. **Full speed** checks fewer candidate words, which can reduce accuracy
on difficult speech. For CPU transcription of videos at least a minute long,
Full speed also prepares a temporary 8-bit copy of Whisper (about 252 MB) once
per session. Both modes use NVIDIA acceleration when installed. **Light**
leaves the graphics card free and limits speech recognition to two CPU threads.
Changing speed affects new jobs and keeps completed transcripts.

## AI summaries

Summaries split each transcript into topics that you can browse and search. They
are optional. Transcripts, search, speakers, clips and shorts all work without
them.

Under **Settings → AI summaries**, choose who writes them:

- **Codex** uses your ChatGPT or OpenAI account. CutScout can install Codex with
  OpenAI's installer and start the sign-in. The default model is `gpt-5.4-mini`
  with low effort, and you can change both.
- **OpenCode** uses the accounts, API keys or local models you connected there.
  [Install OpenCode](https://opencode.ai/docs/),
  [connect a provider](https://opencode.ai/docs/providers/), then choose one of
  its models in CutScout. Credentials stay in OpenCode.

**Test connection** sends one made-up sentence and may use a little of your plan.
**Turn on summaries** starts sending transcripts. Changing the model later
summarizes every video again. The old topics stay until the new ones are ready.

## What leaves your computer

- With AI summaries on, the words spoken in your local videos go to the provider
  you chose. Imported YouTube captions stay local. **Open on YouTube** opens
  the video ID and timestamp in your browser.
- Installed copies ask GitHub for a newer version 15 seconds after they start
  and every four hours. Updates install when you agree to restart or next quit.
- Speech recognition, NVIDIA acceleration, search by meaning and Codex are downloaded when you ask.

## Shared transcripts

If several computers use the same video folder, one of them can do the work for
all. Turn on **Share transcripts** for the folder, and CutScout writes each
finished transcript with its topics to `.vod-search/<fingerprint>.json` in that
folder. Other copies of CutScout find the file by the video's fingerprint and
size, whatever its name or path, and skip transcribing and summarizing. If you
change the subtitle file next to a video later, your change wins over the shared
file.

Only videos with an AI summary are shared. The files hold the transcript, the
topics and the video's path inside the folder. They do not hold the video, full
paths, credentials, voices, speaker names or search vectors. Every copy reads
shared files, also when sharing is off. Files stay when you turn sharing off.

## Where your data is

Everything is in `%LOCALAPPDATA%\CutScout`: the library index, downloads and
thumbnails. If that folder does not exist and the older `VOD Search` folder does,
CutScout keeps using the older one.

If a different build made an incompatible index, CutScout leaves it intact
and keeps its own index, `cutscout.db`, in the same folder. You can see both
paths under **Settings → Appearance and about**. Add local video folders again
to search them in the new library.

### Captions saved by VOD Search

When the older index has supported YouTube captions, **Settings → Folders →
Import captions** copies the saved text, video IDs, titles and timing details
to CutScout. Repeating the import skips videos already copied. The original
index stays unchanged. The copy is a snapshot, with no channel sync or video
download. **Remove captions** removes the copy from CutScout.

Search these transcripts offline, select a line, then choose **Open on YouTube**
to watch from that point in your browser. The link uses the saved video ID and
time. Clips and shorts require a local video file.

## Development

You need Windows, Node.js 24 and pnpm:

```bash
npm install --global pnpm@11.15.1
pnpm install
pnpm prepare:runtimes:win
pnpm dev
```

`prepare:runtimes:win` downloads checksum-pinned builds of FFmpeg, `whisper.cpp`
and the speaker models into `resources/runtime/windows`, which git ignores.

To work on the interface alone, run
`pnpm --filter @vod-search/desktop dev:renderer` and open the address it prints in
a browser. It uses made-up data from `src/renderer/src/dev-mock.ts`.

Check your work with:

```bash
pnpm typecheck
pnpm test
pnpm build
```

`pnpm test settings` runs only the test files with "settings" in their path.
`better-sqlite3` is compiled for one runtime at a time: for Node after
`pnpm install`, for Electron after `pnpm dev`. `pnpm test` uses whichever one can
load it, so you never have to rebuild it for tests.

`pnpm test:ingestion` tests generated speech and subtitles, including 12
paraphrases, five unrelated queries and the timestamp of a line inside a longer
passage.
Run `pnpm build` and `pnpm --filter @vod-search/desktop predev` first. It
downloads the speech and search models into a new folder under `.cache`; set
`CUTSCOUT_SMOKE_MODELS` to a folder that already has them to skip that.

After the same build steps, `pnpm benchmark:ingestion` times the import and
rescan of 80 generated, captioned videos in an isolated index. To time speech
recognition too, set `CUTSCOUT_SMOKE_MODELS` to the models folder containing
`whisper-small-en`. The benchmark uses a private copy of that model and the
optional NVIDIA runtime if present. It checks that the last phrase is searchable.
Set `CUTSCOUT_BENCH_MODE` to `low`, `normal` (default) or `high`. The timer
excludes fixture generation, model copying, speaker detection and embeddings.

These variables point CutScout at other programs and models:
`VOD_SEARCH_FFMPEG_PATH`, `VOD_SEARCH_FFPROBE_PATH`, `VOD_SEARCH_WHISPER_PATH`,
`VOD_SEARCH_CODEX_PATH`, `VOD_SEARCH_SHERPA_SEGMENTATION_MODEL_PATH` and
`VOD_SEARCH_SHERPA_EMBEDDING_MODEL_PATH`.

[The architecture guide](docs/architecture.md) explains the processes and where
code belongs. [CONTRIBUTING.md](CONTRIBUTING.md) has the working conventions.

## Releasing

```bash
pnpm package:win
```

This writes the installer to `release/` and publishes nothing. It has to run on
Windows, because the native modules are built there. The `Windows installer`
workflow does the same on GitHub for every push to `main`.

To publish an update:

1. Set the same version in `package.json` and `apps/desktop/package.json`.
2. Run `pnpm typecheck`, `pnpm test` and `pnpm build`.
3. Commit and push the change to `main`.
4. Create and push a matching tag:

   ```bash
   git tag -a vX.Y.Z -m "CutScout vX.Y.Z"
   git push origin vX.Y.Z
   ```

The workflow stops if the tag and the desktop version differ. Otherwise it
creates a public GitHub release with the installer, its blockmap and `latest.yml`,
which installed copies read to find updates.
