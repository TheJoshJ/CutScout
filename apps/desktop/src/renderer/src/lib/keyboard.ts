/** True when a key press belongs to a field, menu or dialog instead of a global shortcut. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || target.closest("input, textarea, select, [role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox'], [role='combobox']") !== null
}
