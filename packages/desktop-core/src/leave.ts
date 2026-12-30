import type { DraftStatus } from "@open-design/bridge-contract";

// An explicit discard covers only the edits present at consent.
export function unchangedEditor(before: number | null, current: number | null): boolean {
  return before !== null && Number.isSafeInteger(before) && before >= 0 && current === before;
}

export type DraftAnswer = "saved" | "unsaved" | "unknown";

// Content kept only on this device is safe to leave, but not to hand to the
// next account. A pending save counts as saved only once it has finished.
export function draftAnswer(status: DraftStatus | null, switching: boolean): DraftAnswer {
  if (!status || status.state === "unknown") return "unknown";
  return status.state === "saved" && !(switching && status.localOnly) ? "saved" : "unsaved";
}

// Saving in the background may finish at any time. An edit, or content that
// stopped being saved, invalidates the answer the user or shell acted on.
export function unchangedDraft(before: DraftStatus | null, current: DraftStatus | null): boolean {
  if (!before || before.state === "unknown") return true;
  if (current?.revision !== before.revision) return false;
  // A copy that is now only on this device may not survive an account switch.
  return before.state !== "saved" || (current.state === "saved" && (!!before.localOnly || !current.localOnly));
}
