export interface ShareMeasurementReporter {
  viewed(snapshotSlug: string): void;
  record(fact: Record<string, unknown>): void;
  close(): void;
}

export function createShareMeasurementReporter(_options: Record<string, unknown>): ShareMeasurementReporter {
  return {
    viewed() {},
    record() {},
    close() {},
  };
}
