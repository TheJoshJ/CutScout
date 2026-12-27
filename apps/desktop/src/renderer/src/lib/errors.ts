/** Turns whatever an API call rejected with into one readable sentence. */
export function errorMessage(reason: unknown): string {
  const raw = (reason instanceof Error ? reason.message : String(reason))
    .replace(/^Error invoking remote method '[^']*': /, "")
    .replace(/^(?:\w*Error|Error): /, "")
    .trim()
  return validationMessage(raw) ?? (raw || "Something went wrong. Try again.")
}

function validationMessage(raw: string): string | null {
  if (!raw.startsWith("[")) return null
  try {
    const issues: unknown = JSON.parse(raw)
    const first: unknown = Array.isArray(issues) ? issues[0] : null
    return first && typeof first === "object" && "message" in first ? String(first.message) : null
  } catch {
    return null
  }
}
