import { FolderOpen, Monitor, Moon, Sun } from "lucide-react"
import type { ThemeChoice } from "@/app-types"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useApp } from "@/state/app-store"
import { SettingGroup, SettingRow } from "./setting-row"

export function AppearanceSettings(): React.JSX.Element {
  const theme = useApp((state) => state.theme)
  const setTheme = useApp((state) => state.setTheme)
  const info = useApp((state) => state.info)
  return (
    <>
      <SettingGroup title="Appearance">
        <SettingRow title="Theme" description={theme === "system" ? "Follows Windows." : "Stays the same, whatever Windows uses."}>
          <ToggleGroup type="single" value={theme} aria-label="Theme" onValueChange={(value) => { if (value) setTheme(value as ThemeChoice) }}>
            <ToggleGroupItem value="system"><Monitor />System</ToggleGroupItem>
            <ToggleGroupItem value="light"><Sun />Light</ToggleGroupItem>
            <ToggleGroupItem value="dark"><Moon />Dark</ToggleGroupItem>
          </ToggleGroup>
        </SettingRow>
      </SettingGroup>
      {info && (
        <SettingGroup title="About">
          <SettingRow title={<>CutScout <span className="timecode">{info.version}</span></>} description="Installed copies look for updates and ask before restarting." />
          <SettingRow title="Library index" description={<>Holds transcripts, summaries and speaker names. Your videos stay in their own folders.<Path>{info.indexPath}</Path></>}>
            <ShowFile path={info.indexPath} />
          </SettingRow>
          {info.skippedIndexPath && (
            <SettingRow title="Older library, left untouched" description={<>This build keeps a separate index. {info.legacyCaptions ? "Manage imported YouTube captions in Folders." : "Add your folders again to search them here."}<Path>{info.skippedIndexPath}</Path></>}>
              <ShowFile path={info.skippedIndexPath} />
            </SettingRow>
          )}
        </SettingGroup>
      )}
    </>
  )
}

function Path({ children }: { children: string }): React.JSX.Element {
  return <span className="mt-1 block text-xs [overflow-wrap:anywhere] select-text">{children}</span>
}

function ShowFile({ path }: { path: string }): React.JSX.Element {
  const attempt = useApp((state) => state.attempt)
  return <Button variant="outline" onClick={() => void attempt("The file couldn’t be shown", () => window.vodSearch.clips.revealFile(path))}><FolderOpen />Show in Explorer</Button>
}
