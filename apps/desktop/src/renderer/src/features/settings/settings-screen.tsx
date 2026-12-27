import { useEffect, useRef } from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"
import type { SettingsSection } from "@/app-types"
import { Page } from "@/components/page"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { useApp } from "@/state/app-store"
import { AppearanceSettings } from "./appearance-settings"
import { ComponentSettings } from "./component-settings"
import { ExportSettings } from "./export-settings"
import { FolderSettings } from "./folder-settings"
import { ProcessingSettings } from "./processing-settings"
import { SummarySettings } from "./summary-settings"

const sections: Array<{ id: SettingsSection; label: string; Content: () => React.JSX.Element }> = [
  { id: "folders", label: "Folders", Content: FolderSettings },
  { id: "components", label: "Speech and search", Content: ComponentSettings },
  { id: "processing", label: "Processing", Content: ProcessingSettings },
  { id: "summaries", label: "AI summaries", Content: SummarySettings },
  { id: "exports", label: "Exports", Content: ExportSettings },
  { id: "appearance", label: "Appearance and about", Content: AppearanceSettings }
]

export function SettingsScreen(): React.JSX.Element {
  const section = useApp((state) => state.settingsSection)
  const openSettings = useApp((state) => state.openSettings)
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => { void top.current?.scrollIntoView({ block: "nearest" }) }, [section])

  return (
    <Page title="Settings">
      <div ref={top} className="scroll-mt-24" />
      <Tabs orientation="vertical" value={section} onValueChange={(value) => openSettings(value as SettingsSection)} className="grid grid-cols-[11rem_minmax(0,1fr)] gap-12 max-[1100px]:gap-8">
        <TabsPrimitive.List aria-label="Settings sections" className="sticky top-6 -ml-2.5 flex flex-col gap-0.5 self-start">
          {sections.map(({ id, label }) => (
            <TabsPrimitive.Trigger key={id} value={id} className="flex h-8 items-center rounded-lg px-2.5 text-left font-[560] text-muted-foreground hover:bg-hover hover:text-foreground data-[state=active]:bg-selected data-[state=active]:text-foreground">
              {label}
            </TabsPrimitive.Trigger>
          ))}
        </TabsPrimitive.List>
        {sections.map(({ id, Content }) => <TabsContent key={id} value={id}><Content /></TabsContent>)}
      </Tabs>
    </Page>
  )
}
