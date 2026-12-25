import { startReports, type HealthReports } from "./reporting.js";
import { redactSensitiveText } from "../redaction/redact.js";
import type { HardenedSqliteStore } from "../storage/sqlite-store.js";

/**
 * Band 2 (telemetry): Imports Band 0 (redaction) + Band 1 (storage) ONLY.
 * Storage NEVER imports telemetry, preventing the Day-0 storage <-> observability cycle.
 */
export class TelemetryGate {
  public static desktop(root: string, packaged: boolean, version: string, translated: boolean): HealthReports | undefined {
    // No approved destination in this build. Never take one from user preferences.
    return startReports({ root, packaged, version, translated, platform: process.platform, arch: process.arch });
  }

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
