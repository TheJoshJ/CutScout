import { useEffect, useState } from "react"
import { FolderPlus } from "lucide-react"
import { useApp } from "@/state/app-store"

/** Lets people drop video folders anywhere on the window. */
export function DropTarget(): React.JSX.Element | null {
  const addFolder = useApp((state) => state.addFolder)
  const [over, setOver] = useState(false)

  useEffect(() => {
    let depth = 0
    const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes("Files") ?? false
    const enter = (event: DragEvent): void => { if (hasFiles(event)) { depth += 1; setOver(true) } }
    const leave = (event: DragEvent): void => { if (hasFiles(event)) { depth = Math.max(0, depth - 1); if (depth === 0) setOver(false) } }
    const move = (event: DragEvent): void => { if (hasFiles(event)) event.preventDefault() }
    const drop = (event: DragEvent): void => {
      if (!hasFiles(event)) return
      event.preventDefault()
      depth = 0
      setOver(false)
      const paths = [...event.dataTransfer?.files ?? []].map((file) => window.vodSearch.app.pathForFile(file)).filter(Boolean)
      void (async () => { for (const path of paths) await addFolder(path) })()
    }
    window.addEventListener("dragenter", enter)
    window.addEventListener("dragleave", leave)
    window.addEventListener("dragover", move)
    window.addEventListener("drop", drop)
    return () => {
      window.removeEventListener("dragenter", enter)
      window.removeEventListener("dragleave", leave)
      window.removeEventListener("dragover", move)
      window.removeEventListener("drop", drop)
    }
  }, [addFolder])

  if (!over) return null
  return (
    <div className="pointer-events-none fixed inset-0 z-70 grid place-items-center bg-background/85">
      <div className="flex items-center gap-3 rounded-xl border-2 border-dashed border-foreground px-8 py-6">
        <FolderPlus className="size-6" /><span className="text-xl font-[620]">Drop a folder to add it</span>
      </div>
    </div>
  )
}
