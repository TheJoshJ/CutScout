import { diarizeWithSherpa, type SherpaOptions } from "../../../../packages/inference/src/sherpa.js"
import type { SpeakerProcessMessage } from "./speaker-process.js"

process.once("message", (options: SherpaOptions) => {
  try {
    finish({ type: "result", result: diarizeWithSherpa(options, (progress) => send({ type: "progress", progress })) })
  } catch (error) {
    console.error(error)
    finish({
      type: "error",
      error: `The voices in this video could not be told apart.\n${error instanceof Error ? error.message : String(error)}`
    })
  }
})

function send(message: SpeakerProcessMessage, sent?: () => void): void {
  process.send?.(message, undefined, undefined, sent)
}

/** Disconnecting before a long result is written out would lose it. */
function finish(message: SpeakerProcessMessage): void {
  send(message, () => process.disconnect?.())
}
