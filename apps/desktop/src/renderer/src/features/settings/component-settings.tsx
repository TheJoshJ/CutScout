import { useEffect, useState } from "react"
import type { ModelInstallation, ModelRole, SpeakerEngineStatus } from "@vod-search/contracts"
import { CircleCheck } from "lucide-react"
import { ModelDownload } from "@/components/model-download"
import { Spinner } from "@/components/ui/spinner"
import { formatBytes } from "@/lib/format"
import { useApp } from "@/state/app-store"
import { Failure } from "./failure"
import { SettingGroup, SettingRow } from "./setting-row"

const copy: Partial<Record<ModelRole, { title: string; description: string; model: string }>> = {
  transcription: {
    title: "Speech recognition",
    description: "Turns speech into text, so you can search videos that have no subtitles. Understands English.",
    model: "Whisper small.en"
  },
  acceleration: {
    title: "NVIDIA acceleration",
    description: "Speeds up speech recognition on compatible NVIDIA graphics cards. Works with Balanced and Full speed. The first video can take longer while the driver gets ready.",
    model: "Whisper CUDA 12.4"
  },
  embedding: {
    title: "Search by meaning",
    description: "Finds what you mean, not only the words you typed. “We lost everything” also finds “all our gear is gone”.",
    model: "BGE small"
  }
}

export function ComponentSettings(): React.JSX.Element {
  const models = useApp((state) => state.models)
  return (
    <SettingGroup title="Speech and search" description="These run on this computer. They need no account, and nothing you record is sent anywhere.">
      {models.length === 0 && <div className="flex min-h-16 items-center gap-2 text-muted-foreground"><Spinner />Checking what is installed</div>}
      {models.map((model) => <ModelRow key={model.modelId} model={model} />)}
      <SpeakerRow />
    </SettingGroup>
  )
}

function ModelRow({ model }: { model: ModelInstallation }): React.JSX.Element {
  const text = copy[model.role]
  const coverage = useApp((state) => state.stats.meaning)
  const started = model.status === "missing" && model.bytesDownloaded > 0
  return (
    <SettingRow
      title={text?.title ?? model.modelId}
      description={
        <>
          <p>{text?.description}</p>
          {model.role === "embedding" && model.status === "installed" && coverage && (
            !coverage.available ? <Failure message="The meaning index is unavailable. Exact words still works." />
              : coverage.total > 0 && <p className="mt-1 text-foreground">{coverage.ready.toLocaleString()} of {coverage.total.toLocaleString()} passages ready</p>
          )}
          <p className="mt-0.5 text-xs">{text?.model ?? model.modelId}{model.role === "acceleration"
            ? model.status === "installed" ? ", 1.1 GB on disk" : " · Allow 2 GB of free space"
            : model.status === "installed" && <>, <span className="timecode">{formatBytes(model.sizeBytes)}</span></>}</p>
          {model.error && <Failure message={model.error} />}
        </>
      }
    >
      {model.status === "installed" ? <Installed label="Installed" /> : <ModelDownload model={model} label={started ? "Continue download" : "Download"} />}
    </SettingRow>
  )
}

function SpeakerRow(): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  const [status, setStatus] = useState<SpeakerEngineStatus | null>(null)
  useEffect(() => {
    let active = true
    void attempt("Speaker recognition couldn’t be checked", () => window.vodSearch.speakers.status()).then((result) => { if (active && result) setStatus(result) })
    return () => { active = false }
  }, [attempt])
  const broken = status?.state === "missing" || status?.state === "error"
  return (
    <SettingRow
      title="Speaker recognition"
      description={
        <>
          <p>Tells voices apart, and recognizes people you have named in other videos.</p>
          <p className="mt-0.5 text-xs">Sherpa ONNX, part of CutScout</p>
          {broken && <Failure message={status.error ?? "This isn’t working. Reinstall CutScout to restore it."} />}
        </>
      }
    >
      {status?.state === "ready" && <Installed label="Built in" />}
      {status?.state === "installing" && <span role="status" className="flex items-center gap-2 text-muted-foreground"><Spinner />Setting up</span>}
    </SettingRow>
  )
}

function Installed({ label }: { label: string }): React.JSX.Element {
  return <span className="flex items-center gap-1.5 text-success"><CircleCheck className="size-4" />{label}</span>
}
