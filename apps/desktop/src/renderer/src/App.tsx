import { useEffect } from "react"
import { DropTarget } from "@/components/shell/drop-target"
import { Navigation } from "@/components/shell/navigation"
import { TitleBar } from "@/components/shell/title-bar"
import { Toaster } from "@/components/toaster"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ActivityScreen } from "@/features/activity/activity-screen"
import { LibraryScreen } from "@/features/library/library-screen"
import { ReviewScreen } from "@/features/review/review-screen"
import { SettingsScreen } from "@/features/settings/settings-screen"
import { keepDraftsLinked } from "@/features/shorts/keep-linked"
import { ShortsScreen } from "@/features/shorts/shorts-screen"
import { SpeakersScreen } from "@/features/speakers/speakers-screen"
import { useTheme } from "@/hooks/use-theme"
import { connectApp, useApp } from "@/state/app-store"

export function App(): React.JSX.Element {
  const view = useApp((state) => state.view)
  const video = useApp((state) => state.openedVideo)
  useTheme()
  useEffect(keepDraftsLinked, [])
  useEffect(connectApp, [])

  return (
    <TooltipProvider delayDuration={500} skipDelayDuration={200}>
      <div className="flex h-screen flex-col overflow-hidden">
        <TitleBar />
        <div className="flex min-h-0 flex-1">
          <Navigation />
          <main className="min-w-0 flex-1 overflow-hidden rounded-tl-xl bg-background shadow-raised">
            {/* Screens people open videos from stay mounted, so that filters, scroll position and focus survive the trip. */}
            <div className="h-full" hidden={view !== "library" || video !== null}><LibraryScreen /></div>
            {view === "speakers" && <div className="h-full" hidden={video !== null}><SpeakersScreen /></div>}
            {view === "activity" && <div className="h-full" hidden={video !== null}><ActivityScreen /></div>}
            {video && <ReviewScreen key={`${video.mediaId}:${video.query ?? ""}:${video.initialMs ?? 0}`} video={video} />}
            {!video && view === "shorts" && <ShortsScreen />}
            {!video && view === "settings" && <SettingsScreen />}
          </main>
        </div>
      </div>
      <Toaster />
      <DropTarget />
    </TooltipProvider>
  )
}
