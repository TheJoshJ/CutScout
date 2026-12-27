import { cn } from "@/lib/utils"

/** A film frame with one grease-pencil stroke through it: the editor's "this one". */
export function BrandMark({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={cn("size-6 shrink-0", className)}>
      <path fill="currentColor" fillRule="evenodd" d="M3.5 4h17A1.5 1.5 0 0 1 22 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 18.5v-13A1.5 1.5 0 0 1 3.5 4Zm.75 2.25v1.75h1.75V6.25H4.25Zm0 4.875v1.75h1.75v-1.75H4.25Zm0 4.875v1.75h1.75V16H4.25ZM18 6.25v1.75h1.75V6.25H18Zm0 4.875v1.75h1.75v-1.75H18ZM18 16v1.75h1.75V16H18ZM7.75 6.25v11.5h8.5V6.25h-8.5Z" />
      <path fill="none" stroke="var(--mark)" strokeWidth="3" strokeLinecap="round" d="M8.2 20.8c2.3-5.4 4.7-11.3 7.3-17.7" />
    </svg>
  )
}
