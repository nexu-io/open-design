import path from 'node:path';
import type { MigrationAccountResponse, MigrationScanRequest, MigrationScanResponse } from '@open-design/contracts';
import { createReceiptStore } from './receipts.js';
import { createScanner, type Source } from './scanner.js';

export function createCloudMigration(options: {
  dataDir: string;
  stateFilePath?: string;
  sources: () => Source[];
  desktopEmail: () => string;
  allowExternal?: boolean;
}) {
  const override = options.stateFilePath ?? process.env.OPEN_DESIGN_MIGRATION_STATE_PATH;
  const store = createReceiptStore(
    override ?? path.join(options.dataDir, 'cloud-migration.json'),
    override ? () => [
      path.join(options.dataDir, 'projects'),
      ...options.sources().map(source => source.directory),
      ...(process.env.OPEN_DESIGN_MIGRATION_EXTERNAL_DIRS ?? '').split(path.delimiter).filter(Boolean),
    ] : undefined,
  );
  const scanner = createScanner(options.sources, options.allowExternal ?? true, options.dataDir);
  return {
    ...scanner,
    ...store,
    account(): MigrationAccountResponse {
      return { desktopEmail: options.desktopEmail(), localProjectCount: options.sources().length };
    },
    async scan(input: MigrationScanRequest): Promise<MigrationScanResponse> {
      return { ...await scanner.scan(input), desktopEmail: options.desktopEmail(), ...store.read() };
    },
  };
}
