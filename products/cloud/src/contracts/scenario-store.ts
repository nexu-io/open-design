import type { Readable } from 'node:stream';

export interface ScenarioOwner {
  readonly workspaceId: string;
  readonly userId: string;
}

export interface ScenarioReceipt {
  readonly inputHash: string;
  readonly result: unknown;
}

export interface StoredScenarioBundle {
  readonly bundleId: string;
  readonly runId: string;
  readonly filename: string;
  readonly sizeBytes: number;
  readonly storageKey: string;
  readonly receipt: Record<string, unknown>;
}

export interface ScenarioBundleDownload {
  readonly filename: string;
  readonly sizeBytes: number;
  readonly stream: Readable;
}

export interface ScenarioBundleStore {
  saveBundle(input: {
    bundleId: string;
    runId: string;
    filename: string;
    bytes: Buffer;
    receipt: Record<string, unknown>;
  }): Promise<{ storageKey: string }>;
  hasBundle(bundleId: string): Promise<boolean>;
  readBundleMetadata(bundleId: string): Promise<StoredScenarioBundle | null>;
  openBundleStream(bundleId: string): Promise<ScenarioBundleDownload | null>;
}

export interface ScenarioRecordStore {
  list(): Promise<Record<string, unknown>[]>;
  read(runId: string): Promise<Record<string, unknown> | null>;
  save(run: {
    id: string;
    scenarioId: string;
    revision: number;
    archivedAt: number | null;
    updatedAt: number;
    [key: string]: unknown;
  }): Promise<void>;
  readReceipt(scope: string, requestId: string): Promise<ScenarioReceipt | null>;
  writeReceipt(scope: string, requestId: string, receipt: ScenarioReceipt): Promise<void>;
  withLock<T>(work: () => Promise<T>): Promise<T>;
  readonly bundles: ScenarioBundleStore;
}

export interface ScenarioStoresByOwner {
  forOwner(owner: ScenarioOwner): ScenarioRecordStore;
}
