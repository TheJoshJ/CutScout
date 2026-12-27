import { readFile, rename, stat } from "node:fs/promises"
import { dirname, join, relative } from "node:path"
import { z } from "zod"
import { withSpeechAudio } from "./audio.js"
import { explainError, runProcess } from "./process.js"

const whisperOutputSchema = z.object({
  transcription: z.array(z.object({
    timestamps: z.object({ from: z.string(), to: z.string() }),
    text: z.string(),
    offsets: z.object({ from: z.number(), to: z.number() }).optional()
  })).default([])
})

export interface WhisperSegment {
  startMs: number
  endMs: number
  text: string
  confidence: number | null
}

export interface WhisperOptions {
  ffmpegPath: string
  whisperPath: string
  modelPath: string
  mediaPath: string
  threads?: number
  fast?: boolean
  fastCpuModel?: { quantizer: string; cachePath: string } | undefined
  acceleration?: { executable: string; onUnavailable: (error: unknown) => void } | undefined
  signal?: AbortSignal
  onProgress?: (progress: number) => void
}

/** Returns no segments when nobody speaks. */
export async function transcribeWithWhisper(options: WhisperOptions): Promise<WhisperSegment[]> {
  return withSpeechAudio(options, async (wavPath) => {
    // whisper-cli fails on paths outside the system code page, such as a user name
    // with accents, so it only ever sees paths relative to its working folder.
    const workingDirectory = dirname(wavPath)
    const relativeModelPath = relative(workingDirectory, options.modelPath)
    // Windows also counts the working folder, and refuses more than about 260 characters.
    const fits = workingDirectory.length + relativeModelPath.length < 250
    const model = fits ? relativeModelPath : options.modelPath
    const args = [
      "-f", "audio.wav",
      "-l", "en",
      "-oj",
      "--print-progress"
    ]
    // One candidate on the first pass. Keep Whisper's retries for uncertain passages.
    if (options.fast) args.push("--beam-size", "1")

    const recognize = async (executable: string, backend: "gpu" | "q8" | "cpu"): Promise<WhisperSegment[]> => {
      // Separate output names so the retry cannot pick up a partial GPU result.
      const output = backend === "cpu" ? "transcript" : `transcript-${backend}`
      const accelerated = backend === "gpu"
      const threads = accelerated ? Math.min(options.threads ?? 4, 4) : options.threads
      const modelPath = backend === "q8" ? await prepareFastModel(options.fastCpuModel!, workingDirectory, model, options.signal) : model
      const parameters = ["-m", modelPath, ...args, "-of", output]
      if (threads) parameters.push("-t", String(threads))
      if (!accelerated) parameters.push("--no-prints")
      // The backend name can straddle two pipe reads. Later progress can fill the stderr buffer.
      let startup = ""
      await runProcess(executable, parameters, {
        cwd: workingDirectory,
        signal: options.signal,
        onStderr: (text) => {
          if (accelerated && startup.length < 8192) startup += text
          const match = text.match(/progress\s*=\s*(\d+)%/i)
          if (match?.[1]) options.onProgress?.(Number(match[1]) / 100)
        }
      })
      const segments = parseWhisperOutput(await readFile(join(workingDirectory, `${output}.json`), "utf8"))
      // The CUDA build can silently use its own CPU backend. Keep that valid transcript.
      if (accelerated && !/using CUDA\d+ backend/.test(startup)) options.acceleration?.onUnavailable(new Error("Whisper used the CPU."))
      return segments
    }

    try {
      if (options.acceleration) {
        try {
          return await recognize(options.acceleration.executable, "gpu")
        } catch (error) {
          options.signal?.throwIfAborted()
          options.acceleration.onUnavailable(error)
        }
      }
      if (options.fast && options.fastCpuModel) {
        try {
          return await recognize(options.whisperPath, "q8")
        } catch (error) {
          options.signal?.throwIfAborted()
          console.warn("Using the original speech model because the fast CPU model was unavailable.", error)
        }
      }
      return await recognize(options.whisperPath, "cpu")
    } catch (error) {
      throw explainError("Speech recognition stopped before it finished.", error)
    }
  })
}

/** Convert once per indexer session. A cancelled conversion stays in the disposable audio directory. */
async function prepareFastModel(
  { quantizer, cachePath }: NonNullable<WhisperOptions["fastCpuModel"]>,
  cwd: string,
  model: string,
  signal?: AbortSignal
): Promise<string> {
  const relativePath = relative(cwd, cachePath)
  if (!await stat(cachePath).then((file) => file.size > 0, () => false)) {
    await runProcess(quantizer, [model, "fast.bin", "q8_0"], { cwd, signal })
    signal?.throwIfAborted()
    await rename(join(cwd, "fast.bin"), cachePath)
  }
  return relativePath
}

export function parseWhisperOutput(json: string): WhisperSegment[] {
  return whisperOutputSchema.parse(JSON.parse(json)).transcription.flatMap((segment): WhisperSegment[] => {
    const startMs = segment.offsets?.from ?? parseWhisperTimestamp(segment.timestamps.from)
    const endMs = segment.offsets?.to ?? parseWhisperTimestamp(segment.timestamps.to)
    const text = segment.text.trim()
    return text && !silenceMarker.test(text) && endMs > startMs ? [{ startMs, endMs, text, confidence: null }] : []
  })
}

/** What Whisper writes instead of words when a stretch has no speech. */
const silenceMarker = /^[[(]\s*(blank_audio|silence)\s*[\])]$/i

function parseWhisperTimestamp(value: string): number {
  const match = value.match(/(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/)
  if (!match) return 0
  return (((Number(match[1]) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000) + Number(match[4])
}
