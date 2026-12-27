import { execFile } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { promisify } from "node:util"
import {
  shortFormCaptionLook,
  shortFormCaptionLooks,
  shortFormCaptionMargin,
  shortFormCaptionWords,
  shortFormFrame,
  shortFormLineDirection,
  shortFormPanels,
  shortFormWordStarts,
  shownShortFormCaptions,
  type NormalizedVideoRect,
  type ShortFormProject
} from "@vod-search/contracts"
import { exportSafely } from "./export-file.js"
import { ffmpegPath, runFfmpeg } from "./ffmpeg.js"

const captionsFile = "captions.ass"
/**
 * Seconds decoded before the clip and thrown away. FFmpeg lands between keyframes
 * in formats such as .ts, and shows nothing until the next one.
 */
const leadIn = 12

export interface ShortFormExportInput {
  project: ShortFormProject
  sourcePath: string
  outputPath: string
  resourcesPath: string
  execute?: (executablePath: string, args: string[], cwd: string) => Promise<void>
}

export async function exportShortFormVideo(input: ShortFormExportInput): Promise<void> {
  const execute = input.execute ?? runFfmpeg
  const ffmpeg = ffmpegPath(input.resourcesPath)
  const missingColors = await findMissingColors(ffmpeg, input.sourcePath)
  // FFmpeg runs inside this folder and reads the captions by bare file name: its
  // filter syntax cannot express every Windows path, such as one with an apostrophe.
  const workingDirectory = await mkdtemp(join(tmpdir(), "cutscout-short-"))
  try {
    const captions = buildAssCaptions(input.project)
    if (captions) await writeFile(join(workingDirectory, captionsFile), captions, "utf8")
    await exportSafely(input.sourcePath, input.outputPath, (temporaryPath) => execute(
      ffmpeg,
      buildShortFormArguments(input.sourcePath, temporaryPath, input.project, captions !== null, missingColors),
      workingDirectory
    ))
  } finally {
    await rm(workingDirectory, { recursive: true, force: true })
  }
}

type ColorSpace = "bt709" | "smpte170m"

/**
 * Many recordings do not say how their colors are stored. Players then go by the
 * height of the picture, but FFmpeg does not. Returns null for those that do say.
 */
async function findMissingColors(ffmpeg: string, sourcePath: string): Promise<ColorSpace | null> {
  const { stdout } = await promisify(execFile)(
    join(dirname(ffmpeg), "ffprobe.exe"),
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=height,color_space", "-of", "json", sourcePath],
    { windowsHide: true }
  ).catch(() => ({ stdout: "{}" }))
  const { streams: [video] = [] } = JSON.parse(stdout) as { streams?: Array<{ height?: number; color_space?: string }> }
  if (video?.color_space) return null
  return (video?.height ?? 720) < 720 ? "smpte170m" : "bt709"
}

export function buildShortFormArguments(
  sourcePath: string,
  outputPath: string,
  project: ShortFormProject,
  withCaptions: boolean,
  missingColors: ColorSpace | null = null
): string[] {
  const lead = leadInSeconds(project)
  return [
    "-hide_banner",
    "-loglevel", "error",
    "-y",
    "-abort_on", "empty_output",
    "-ss", seconds(project.startMs - lead * 1000),
    "-i", sourcePath,
    "-t", seconds(project.endMs - project.startMs),
    "-filter_complex", buildShortFormFilter(project, withCaptions, missingColors),
    "-map", "[short]",
    "-map", "0:a:0?",
    "-c:v", "libopenh264",
    "-b:v", "8M",
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-b:a", "192k",
    "-af", `atrim=start=${lead},asetpts=PTS-${lead}/TB,aresample=async=1:first_pts=0`,
    "-movflags", "+faststart",
    outputPath
  ]
}

export function buildShortFormFilter(project: ShortFormProject, withCaptions: boolean, missingColors: ColorSpace | null = null): string {
  const panels = shortFormPanels(project.layout)
  const labels = (name: string): string => panels.map((_, index) => `[${name}${index}]`).join("")
  return [
    // An even frame rate first: a slow or uneven recording may have no frame of its own where the clip or a caption starts.
    `[0:v]fps=30:start_time=0,trim=start=${leadInSeconds(project)},setpts=PTS-STARTPTS`
      // Square pixels next, so crops mean the same here as in the preview, and the colors players expect of HD video.
      + `${missingColors ? `,setparams=colorspace=${missingColors}` : ""},scale=iw*sar:ih:out_color_matrix=bt709,setsar=1,split=${panels.length}${labels("source")}`,
    ...panels.map((panel, index) => `[source${index}]${cropFilter(project.layout[panel.source], panel.height)}[panel${index}]`),
    `${labels("panel")}${[panels.length > 1 && `vstack=inputs=${panels.length}`, withCaptions && `ass=${captionsFile}`].filter(Boolean).join() || "null"}[short]`
  ].join(";")
}

/** Whole seconds, so that a frame falls exactly on the start of the clip. */
function leadInSeconds(project: ShortFormProject): number {
  return Math.min(leadIn, Math.floor(project.startMs / 1000))
}

/** Captions as an ASS file, or null when there are none to draw. */
export function buildAssCaptions(project: ShortFormProject): string | null {
  const style = project.captionStyle
  const cues = shownShortFormCaptions(project.captions)
    .filter((cue) => cue.endMs > project.startMs && cue.startMs < project.endMs)
  if (!style.enabled || cues.length === 0) return null

  const { width, height } = shortFormFrame
  const presetLook = shortFormCaptionLooks[style.preset]
  const position = `\\an5\\pos(${width / 2},${Math.round(height * style.positionY)})`
  const primary = assColor(style.textColor)
  const events = cues.flatMap((cue) => {
    const words = shortFormCaptionWords(cue, style)
    const look = shortFormCaptionLook(words, style)
    const direction = shortFormLineDirection(words)
    // An invisible right-to-left letter in front makes libass read a line from the right.
    const lineStart = direction === "rtl" ? "\u200F" : ""
    const size = style.fontSize * (cue.fit?.scale ?? 1)
    const tags = [
      position,
      // ASS sizes text by the height of a line, not by the em.
      `\\fs${decimal(size * (look.ascent + look.descent))}\\bord${decimal(size * look.outline)}`,
      look.box ? `\\xshad${decimal(size * look.box.paddingX)}\\yshad${decimal(size * look.box.paddingY)}` : "",
      // With line breaks from the preview, libass must not add its own.
      cue.fit ? "\\q2" : "",
      look.font === presetLook.font ? "" : `\\fn${look.font}\\b${look.weight}`,
      // Lets the first letter of a line decide which side it starts from.
      direction === "rtl" ? "\\fe-1" : ""
    ].join("")
    const line = (startMs: number, endMs: number, spoken: number): string => dialogue(project, startMs, endMs, `{${tags}}${words.map((word, index) => {
      const gap = index === 0 ? lineStart : cue.fit?.lineStarts.includes(index) ? `\\N${lineStart}` : " "
      const text = escapeAssText(word)
      return gap + (index === spoken ? `{\\c${assColor(style.highlightColor)}}${text}{\\c${primary}}` : text)
    }).join("")}`)
    if (!look.followsSpeech || words.length === 1) return line(cue.startMs, cue.endMs, -1)
    const starts = shortFormWordStarts(words, cue)
    return starts.map((startMs, spoken) => line(startMs, starts[spoken + 1] ?? cue.endMs, spoken))
  }).filter(Boolean).join("\n")

  // BorderStyle 4 draws one box behind the whole caption, in the shadow's color.
  const boxColor = assColor("#000000", presetLook.box?.opacity ?? 1)
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes
WrapStyle: 0
Kerning: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${presetLook.font},${style.fontSize},${primary},${primary},&H00000000,${boxColor},0,0,0,0,100,100,0,0,${presetLook.box ? 4 : 1},0,0,5,${shortFormCaptionMargin},${shortFormCaptionMargin},0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events}
`
}

/** Fills 1080 x height with the middle of the chosen part of the picture. */
function cropFilter(rect: NormalizedVideoRect, height: number): string {
  const { width } = shortFormFrame
  const crop = [
    `w='max(2,trunc(iw*${decimal(rect.width)}/2)*2)'`,
    `h='max(2,trunc(ih*${decimal(rect.height)}/2)*2)'`,
    `x='trunc(iw*${decimal(rect.x)})'`,
    `y='trunc(ih*${decimal(rect.y)})'`
  ].join(":")
  return `crop=${crop},scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height},setsar=1`
}

/** One line of the captions file, or an empty string when it falls outside the clip. */
function dialogue(project: ShortFormProject, startMs: number, endMs: number, text: string): string {
  const start = assTimestamp(Math.max(startMs, project.startMs) - project.startMs)
  const end = assTimestamp(Math.min(endMs, project.endMs) - project.startMs)
  return start < end ? `Dialogue: 0,${start},${end},Default,,0,0,0,,${text}` : ""
}

function assTimestamp(milliseconds: number): string {
  const centiseconds = Math.max(0, Math.round(milliseconds / 10))
  const hours = Math.floor(centiseconds / 360_000)
  const minutes = Math.floor(centiseconds % 360_000 / 6_000)
  const seconds = Math.floor(centiseconds % 6_000 / 100)
  const remainder = centiseconds % 100
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(remainder).padStart(2, "0")}`
}

/** ASS colors are blue-green-red, and their alpha counts up to transparent. */
function assColor(hex: string, opacity = 1): string {
  const alpha = Math.round((1 - opacity) * 255).toString(16).padStart(2, "0")
  return `&H${alpha}${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase()
}

/** ASS has no escape for a backslash, so an invisible joiner keeps it from starting a command. */
function escapeAssText(value: string): string {
  return value.replace(/\\/g, "\\\u2060").replace(/([{}])/g, "\\$1")
}

function seconds(milliseconds: number): string {
  return (milliseconds / 1000).toFixed(3)
}

function decimal(value: number): string {
  return value.toFixed(6)
}
