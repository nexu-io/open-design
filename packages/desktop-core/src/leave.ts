// An explicit discard covers only the edits present at consent.
export function unchangedEditor(before: number | null, current: number | null): boolean {
  return before !== null && Number.isSafeInteger(before) && before >= 0 && current === before;
}
