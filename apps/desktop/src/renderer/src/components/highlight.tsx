import { splitQueryMatches } from "@/lib/search-workflow"

/** Text with the searched words highlighted. */
export function Highlight({ text, query }: { text: string; query?: string | undefined }): React.JSX.Element {
  if (!query) return <>{text}</>
  return <>{splitQueryMatches(text, query).map((part, index) => part.match ? <mark key={index} className="marked">{part.text}</mark> : part.text)}</>
}
