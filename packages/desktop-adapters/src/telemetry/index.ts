import { redactSensitiveText } from "../redaction/redact.js";
import type { HardenedSqliteStore } from "../storage/sqlite-store.js";

/**
 * Band 2 (telemetry): Imports Band 0 (redaction) + Band 1 (storage) ONLY.
 * Storage NEVER imports telemetry, preventing the Day-0 storage <-> observability cycle.
 */
export class TelemetryGate {
  private readonly store: HardenedSqliteStore;

  public constructor(store: HardenedSqliteStore) {
    this.store = store;
  }

  public recordRedactedEvent(
    eventId: string,
    eventName: string,
    detail: string,
    createdAtMs: number = Date.now(),
  ): void {
    const safeDetail = redactSensitiveText(detail);
    this.store.enqueueTelemetryEvent(
      eventId,
      JSON.stringify({ eventName, detail: safeDetail }),
      createdAtMs,
    );
  }
}
