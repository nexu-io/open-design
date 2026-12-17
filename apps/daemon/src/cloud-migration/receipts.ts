import { mkdirSync, realpathSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  MigrationReceipt, MigrationReceiptsRequest, MigrationSoftHideRequest, MigrationSoftHideResponse,
} from '@open-design/contracts';
import { check, strings } from './policy.js';

export interface State extends MigrationSoftHideResponse {
  receipts: MigrationReceipt[];
}

function receipt(input: MigrationReceipt): MigrationReceipt {
  check(input && typeof input === 'object');
  const { sourceProjectId, workspaceId, cloudProjectId, sourceArchiveKey, title, formatLabel, projectMode, migratedAt } = input;
  check(strings([sourceProjectId, workspaceId, cloudProjectId, sourceArchiveKey, title, formatLabel, migratedAt]));
  check(projectMode === 'editable' || projectMode === 'archived');
  check(!/https?:\/\/|[?#]/i.test(sourceArchiveKey));
  return { sourceProjectId, workspaceId, cloudProjectId, sourceArchiveKey, title, formatLabel, projectMode, migratedAt };
}

// Resolve existing ancestors before creating a test override's parent directory.
function canonical(file: string): string {
  try {
    return realpathSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || path.dirname(file) === file) throw error;
    return path.join(canonical(path.dirname(file)), path.basename(file));
  }
}

export function createReceiptStore(file: string, projectRoots?: () => string[]) {
  function read(): State {
    try {
      const state: State = JSON.parse(readFileSync(file, 'utf8'));
      check(strings(state.softHiddenIds) && Array.isArray(state.receipts));
      return { receipts: state.receipts.map(receipt), softHiddenIds: state.softHiddenIds, softHidden: !!state.softHiddenIds.length };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return { receipts: [], softHidden: false, softHiddenIds: [] };
    }
  }

  function save(state: State) {
    if (projectRoots) {
      const target = canonical(path.resolve(file));
      for (const root of projectRoots()) {
        const relative = path.relative(canonical(path.resolve(root)), target);
        check(relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative),
          409, 'Migration state must stay outside projects');
      }
    }
    mkdirSync(path.dirname(file), { recursive: true });
    const temp = file + '.' + randomUUID();
    writeFileSync(temp, JSON.stringify(state), { flag: 'wx', mode: 0o600 });
    renameSync(temp, file);
  }

  function updateReceipts({ upsert = [], removeCloudProjectIds = [] }: MigrationReceiptsRequest) {
    check(Array.isArray(upsert) && strings(removeCloudProjectIds));
    const state = read();
    const removed = new Set(removeCloudProjectIds);
    let receipts = state.receipts.filter(r => !removed.has(r.cloudProjectId));
    for (const entry of upsert.map(receipt)) {
      receipts = receipts.filter(r => r.cloudProjectId !== entry.cloudProjectId &&
        (r.workspaceId !== entry.workspaceId || r.sourceProjectId !== entry.sourceProjectId));
      receipts.push(entry);
    }
    if (upsert.length || removed.size) save({ ...state, receipts });
    return { receipts };
  }

  function setLocalSoftHide({ hidden, sourceProjectIds }: MigrationSoftHideRequest): MigrationSoftHideResponse {
    check(typeof hidden === 'boolean' && (sourceProjectIds === undefined || strings(sourceProjectIds)));
    const state = read();
    const ids = sourceProjectIds ?? state.receipts.map(r => r.sourceProjectId);
    const softHiddenIds = hidden ? [...new Set(ids)] : [];
    const result = { softHidden: softHiddenIds.length > 0, softHiddenIds };
    save({ ...state, ...result });
    return result;
  }
  return { read, updateReceipts, setLocalSoftHide };
}
