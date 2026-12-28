import { redactSensitiveText } from "../redaction/redact.js";

export function count(value: number): number | null {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function shellVersion(value: unknown): string | null {
  return typeof value === "string" && /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-(?:beta|alpha)\.\d{1,6})?$/.test(value) ? value : null;
}

// Callers first project onto a closed field list. Redaction is a second pass,
// never a substitute for rejecting untrusted fields on disk and on replay.
export function summaryJson(value: object): string {
  return redactSensitiveText(JSON.stringify(value));
}
