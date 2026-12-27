import { cn } from "@/lib/utils"

/** One subject on a settings screen: a title, a line about it, and its rows. */
export function SettingGroup({ title, description, action, children }: {
  title: string
  description?: React.ReactNode
  action?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="mb-10 last:mb-0">
      <div className="flex items-end justify-between gap-8 border-b pb-3">
        <div className="min-w-0">
          <h2 className="text-lg">{title}</h2>
          {description && <p className="max-w-[38rem] text-pretty text-muted-foreground">{description}</p>}
        </div>
        {action}
      </div>
      <div className="divide-y">{children}</div>
    </section>
  )
}

/** What a setting is, one line on what it changes, and its control. */
export function SettingRow({ title, description, children, className }: {
  title: React.ReactNode
  description?: React.ReactNode
  children?: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn("flex min-h-16 flex-wrap items-center justify-between gap-x-8 gap-y-2.5 py-3.5", className)}>
      <div className="min-w-0 flex-[1_1_14rem]">
        <h3 className="text-sm [overflow-wrap:anywhere]">{title}</h3>
        {description && <div className="max-w-[34rem] text-pretty text-muted-foreground">{description}</div>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  )
}
