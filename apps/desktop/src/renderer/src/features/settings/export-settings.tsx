import { useEffect, useState } from "react"
import { FolderOpen } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useApp } from "@/state/app-store"
import { SettingGroup, SettingRow } from "./setting-row"

export function ExportSettings(): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  /** Undefined while loading. */
  const [folder, setFolder] = useState<string | null | undefined>(undefined)
  const [choosing, setChoosing] = useState(false)

  useEffect(() => {
    let active = true
    void attempt("The clip folder couldn’t be loaded", () => window.vodSearch.clips.getOutputFolder()).then((path) => { if (active) setFolder(path ?? null) })
    return () => { active = false }
  }, [attempt])

  async function choose(): Promise<void> {
    setChoosing(true)
    const path = await attempt("The clip folder wasn’t changed", () => window.vodSearch.clips.selectOutputFolder())
    if (path !== undefined) setFolder(path)
    setChoosing(false)
  }

  return (
    <SettingGroup title="Exports" description="Clips and shorts are saved here unless you pick another place while exporting. CutScout keeps this folder out of your library.">
      {folder !== undefined && (
        <SettingRow title="Clip folder" description={<span className="[overflow-wrap:anywhere]">{folder ?? "No folder chosen yet"}</span>}>
          {folder && <Button variant="outline" onClick={() => void attempt("The clip folder didn’t open", () => window.vodSearch.clips.revealOutputFolder())}><FolderOpen />Open</Button>}
          <Button variant="outline" aria-disabled={choosing} onClick={() => { if (!choosing) void choose() }}>{choosing && <Spinner />}{folder ? "Change" : "Choose folder"}</Button>
        </SettingRow>
      )}
    </SettingGroup>
  )
}
