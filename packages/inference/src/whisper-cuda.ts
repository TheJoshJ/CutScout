import { join } from "node:path"
import { pathExists } from "./files.js"
import type { ModelPackageManifest } from "./models.js"

/** Optional because the runtime alone is larger than both model downloads. */
export const whisperCuda: ModelPackageManifest = {
  id: "whisper-cuda",
  version: "1.9.1-12.4.0",
  role: "acceleration",
  displayName: "NVIDIA acceleration",
  license: "MIT and NVIDIA CUDA Toolkit license",
  licenseUrl: "https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.1",
  files: [{
    path: "whisper-cublas-12.4.0-bin-x64.zip",
    url: "https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.1/whisper-cublas-12.4.0-bin-x64.zip",
    sizeBytes: 677_887_125,
    sha256: "106a2030eff8998e4ef320fe72e263a78449e9040386ee27c41ea80b001b601b"
  }],
  unpack: [
    { path: "Release/cublas64_12.dll", sizeBytes: 100_033_536 },
    { path: "Release/cublasLt64_12.dll", sizeBytes: 473_551_360 },
    { path: "Release/cudart64_12.dll", sizeBytes: 553_984 },
    { path: "Release/ggml-base.dll", sizeBytes: 641_024 },
    { path: "Release/ggml-cpu-alderlake.dll", sizeBytes: 789_504 },
    { path: "Release/ggml-cpu-cannonlake.dll", sizeBytes: 833_536 },
    { path: "Release/ggml-cpu-cascadelake.dll", sizeBytes: 830_976 },
    { path: "Release/ggml-cpu-haswell.dll", sizeBytes: 790_528 },
    { path: "Release/ggml-cpu-icelake.dll", sizeBytes: 830_976 },
    { path: "Release/ggml-cpu-sandybridge.dll", sizeBytes: 763_904 },
    { path: "Release/ggml-cpu-skylakex.dll", sizeBytes: 833_536 },
    { path: "Release/ggml-cpu-sse42.dll", sizeBytes: 751_104 },
    { path: "Release/ggml-cpu-x64.dll", sizeBytes: 752_128 },
    { path: "Release/ggml-cuda.dll", sizeBytes: 564_585_984 },
    { path: "Release/ggml.dll", sizeBytes: 66_560 },
    { path: "Release/whisper-cli.exe", sizeBytes: 489_984 },
    { path: "Release/whisper.dll", sizeBytes: 1_308_160 }
  ]
}

export async function canOfferCuda(): Promise<boolean> {
  return process.platform === "win32" && process.arch === "x64" && !!process.env.SystemRoot
    && !process.env.VOD_SEARCH_WHISPER_PATH
    && await pathExists(join(process.env.SystemRoot, "System32", "nvcuda.dll"))
}
