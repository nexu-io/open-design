export interface ShareStatsReporter {
  view(snapshotSlug?: string): void;
  interact(): void;
  markOpen(): void;
  markError(): void;
  markInteraction(): void;
  record(event: unknown): void;
  close(): void;
}

export function createShareStatsReporter(_options?: unknown): ShareStatsReporter {
  return {
    view() {},
    interact() {},
    markOpen() {},
    markError() {},
    markInteraction() {},
    record() {},
    close() {},
  };
}
