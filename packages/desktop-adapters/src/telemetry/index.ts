import { supportTarget } from "./support-target.js";
import type { UploadHost } from "./upload.js";
import { desktopDsn } from "./build-destination.js";
import { ingestHost, parseDesktopDsn, projectId } from "./destination.js";
import { startReports, type HealthReports } from "./reporting.js";
import { redactSensitiveText } from "../redaction/redact.js";
import type { HardenedSqliteStore } from "../storage/sqlite-store.js";

/**
 * Band 2 (telemetry): Imports Band 0 (redaction) + Band 1 (storage) ONLY.
 * Storage NEVER imports telemetry, preventing the Day-0 storage <-> observability cycle.
 */
export class TelemetryGate {
  public static desktop(root: string, packaged: boolean, version: string, translated: boolean,
    product: string, testBuild: boolean, online: () => boolean,
    uploads?: UploadHost, disabled = false): HealthReports | undefined {
    if (!supportTarget || !uploads) return;
    const publicKey = supportTarget.includeSentry && parseDesktopDsn(desktopDsn);
    if (supportTarget.includeSentry && !publicKey) return;
    return startReports({ root, packaged, version, translated, product, testBuild, online, uploads, disabled,
      platform: process.platform, arch: process.arch }, publicKey ? {
      product: "opendesign-unified", channel: testBuild ? "test" : version.includes("-beta.") ? "beta" : "stable", purpose: "stability-v2",
      host: ingestHost, project: projectId, publicKey,
    } : undefined, undefined, supportTarget);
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
