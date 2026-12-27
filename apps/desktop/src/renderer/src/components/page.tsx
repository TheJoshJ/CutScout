import { cn } from "@/lib/utils"

/** A scrolling screen with a title. `aside` holds the screen's main actions. */
export function Page({ title, description, aside, wide = false, children }: {
  title: string
  description?: React.ReactNode
  aside?: React.ReactNode
  wide?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="h-full overflow-y-auto">
      <div className={cn("mx-auto px-8 pb-12 max-[1100px]:px-5", wide ? "max-w-[1600px]" : "max-w-[60rem]")}>
        <header className="flex min-h-20 flex-wrap items-center justify-between gap-x-6 gap-y-2 pt-6 pb-5">
          <div className="min-w-0">
            {/* Takes focus when a dialog closes and what opened it is gone. */}
            <h1 tabIndex={-1} className="text-2xl outline-none">{title}</h1>
            {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
          </div>
          {aside && <div className="flex items-center gap-2">{aside}</div>}
        </header>
        {children}
      </div>
    </div>
  )
}

export function EmptyState({ title, children, action, className }: {
  title: React.ReactNode
  children?: React.ReactNode
  action?: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn("flex min-h-52 flex-col items-center justify-center px-6 py-10 text-center", className)}>
      <h2 className="text-lg">{title}</h2>
      {children && <div className="mt-1 max-w-[28rem] text-sm text-pretty text-muted-foreground">{children}</div>}
      {action && <div className="mt-4 flex gap-2">{action}</div>}
    </div>
  )
}
