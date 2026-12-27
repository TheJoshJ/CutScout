import { useEffect, useRef } from "react"
import { Search, X } from "lucide-react"
import { BrandMark } from "@/components/brand"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { isTypingTarget } from "@/lib/keyboard"
import { useApp } from "@/state/app-store"
import { SearchScope } from "./search-scope"

export function TitleBar(): React.JSX.Element {
  return (
    <header className="title-bar drag-region flex shrink-0 items-center gap-3 pr-3">
      <div className="flex w-52 shrink-0 items-center gap-2 pl-4 max-[1100px]:w-14">
        <BrandMark />
        <span className="text-lg font-[680] tracking-tight [font-stretch:112%] max-[1100px]:hidden">CutScout</span>
      </div>
      <SearchField />
    </header>
  )
}

function SearchField(): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null)
  const query = useApp((state) => state.search.query)
  const submitted = useApp((state) => state.search.submitted)
  const scoped = useApp((state) => !!(state.search.mediaId || state.search.dateFrom || state.search.dateTo))
  const setQuery = useApp((state) => state.setQuery)
  const runSearch = useApp((state) => state.runSearch)
  const clearSearch = useApp((state) => state.clearSearch)

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent): void => {
      const slash = event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !isTypingTarget(event.target)
      const command = event.key.toLocaleLowerCase() === "k" && (event.ctrlKey || event.metaKey) && !event.altKey
      if (!slash && !command) return
      event.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    window.addEventListener("keydown", focusSearch)
    return () => window.removeEventListener("keydown", focusSearch)
  }, [])

  return (
    <>
      <form role="search" className="no-drag relative max-w-[40rem] min-w-0 flex-1" onSubmit={(event) => { event.preventDefault(); void runSearch() }}>
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={input}
          value={query}
          maxLength={500}
          spellCheck={false}
          aria-label="Search everything said in your videos"
          placeholder={scoped ? "Search within these filters" : "Search everything said in your videos"}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault()
              document.querySelector<HTMLElement>("[data-hit]")?.focus()
            }
            if (event.key !== "Escape") return
            event.preventDefault()
            if (query || submitted !== null || scoped) clearSearch()
            else event.currentTarget.blur()
          }}
          className="peer h-8 w-full rounded-lg border border-input bg-card pr-16 pl-9 text-sm placeholder:text-muted-foreground hover:border-muted-foreground focus-visible:border-info focus-visible:outline-1 focus-visible:outline-offset-0"
        />
        {query || submitted !== null
          ? <Button variant="ghost" size="icon-sm" aria-label="Clear search" className="absolute top-0.5 right-0.5" onClick={() => { clearSearch(); input.current?.focus() }}><X /></Button>
          : <Kbd className="pointer-events-none absolute top-1.5 right-1.5 border-transparent bg-transparent peer-focus:hidden">Ctrl K</Kbd>}
      </form>
      <SearchScope focusSearch={() => input.current?.focus()} />
    </>
  )
}
