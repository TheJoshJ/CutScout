import type { ModelInstallation } from "@vod-search/contracts"
import { Download, RotateCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { formatBytes } from "@/lib/format"
import { useApp } from "@/state/app-store"

/** Download button that turns into progress with a cancel button. */
export function ModelDownload({ model, label }: { model: ModelInstallation; label: string }): React.JSX.Element | null {
  const downloadModel = useApp((state) => state.downloadModel)
  const attempt = useApp((state) => state.attempt)
  if (model.status === "installed") return null
  if (model.status === "downloading") {
    return (
      <div className="flex w-64 shrink-0 items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="timecode text-xs">{formatBytes(model.bytesDownloaded)} of {formatBytes(model.sizeBytes)}</p>
          <Progress className="mt-1" aria-label="Download progress" value={model.bytesDownloaded / Math.max(1, model.sizeBytes) * 100} />
        </div>
        <Button variant="outline" size="sm" onClick={() => void attempt("The download didn’t stop", () => window.vodSearch.models.cancelDownload(model.modelId))}>Cancel</Button>
      </div>
    )
  }
  return (
    <Button onClick={() => void downloadModel(model.modelId)}>
      {model.error ? <RotateCw /> : <Download />}{model.error ? "Try again" : label}<span className="timecode opacity-70">{formatBytes(model.sizeBytes)}</span>
    </Button>
  )
}
