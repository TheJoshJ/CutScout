import { env, pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers"

const queryInstruction = "Represent this sentence for searching relevant passages: "
export const BGE_EMBEDDING_VERSION = "bge-small-en-v1.5:v4"

export function buildSemanticPassage(input: {
  summary: string | null
  transcript: string
  metadata: string[]
}): string {
  const summary = input.summary?.trim()
  const transcript = input.transcript.trim()
  return [
    summary ? `Summary: ${summary}` : transcript ? `Transcript: ${transcript}` : "",
    ...input.metadata.map((value) => value.trim()).filter(Boolean)
  ].filter(Boolean).join("\n")
}

export class BgeEmbedder {
  private extractor: FeatureExtractionPipeline | null = null
  private extractorThreads = 0
  private lastCall: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly modelPath: string,
    /** Asked before every call, so that a new speed setting applies at once. Zero uses every processor core. */
    private readonly threads: () => number = () => 0
  ) {}

  async start(): Promise<void> {
    await this.inTurn(() => this.load())
  }

  async embedPassages(texts: string[]): Promise<Float32Array[]> {
    return this.embed(texts)
  }

  async embedQuery(text: string): Promise<Float32Array> {
    return (await this.embed([`${queryInstruction}${text}`]))[0]!
  }

  async close(): Promise<void> {
    await this.inTurn(() => this.unload())
  }

  /** The model cannot be replaced while it is working. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const call = this.lastCall.then(work)
    this.lastCall = call.catch(() => undefined)
    return call
  }

  private async load(): Promise<FeatureExtractionPipeline> {
    const threads = this.threads()
    if (this.extractor && this.extractorThreads === threads) return this.extractor
    await this.unload()
    env.allowRemoteModels = false
    this.extractorThreads = threads
    this.extractor = await pipeline("feature-extraction", this.modelPath, {
      local_files_only: true,
      device: "cpu",
      dtype: "fp32",
      session_options: { intraOpNumThreads: threads }
    })
    return this.extractor
  }

  private async unload(): Promise<void> {
    await this.extractor?.dispose()
    this.extractor = null
  }

  private async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return []
    const output = await this.inTurn(async () => (await this.load())(texts, { pooling: "mean", normalize: true }))
    if (output.dims.length !== 2 || output.dims[1] !== 384) {
      throw new Error(`Expected 384-dimensional BGE embeddings, received [${output.dims.join(", ")}]`)
    }
    const values = output.data
    if (!(values instanceof Float32Array)) throw new Error(`Expected float32 embeddings, received ${output.type}`)
    return Array.from({ length: texts.length }, (_, index) =>
      values.slice(index * 384, (index + 1) * 384))
  }
}

