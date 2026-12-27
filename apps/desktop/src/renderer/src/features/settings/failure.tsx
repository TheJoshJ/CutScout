import { cn } from "@/lib/utils"

/** Backend errors put a sentence for people on the first line and the technical cause after it. */
export function Failure({ message, className }: { message: string; className?: string }): React.JSX.Element {
  const [explanation, ...cause] = message.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  return (
    <div role="alert" className={cn("mt-1 [overflow-wrap:anywhere]", className)}>
      <p className="text-destructive">{explanation}</p>
      {cause.length > 0 && <p className="max-h-24 overflow-y-auto text-xs whitespace-pre-line">{cause.join("\n")}</p>}
    </div>
  )
}
