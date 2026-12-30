import { normalizeHookId } from '../tracking/v2/contract.ts';
import { sanitizeV2EntityId, sanitizeV2Uuid } from '../tracking/v2/contract.ts';
import type { V2HookId } from '../tracking/v2/enums.ts';

export function sanitizeHookId(value: string | null | undefined): V2HookId | undefined {
  return normalizeHookId(value);
}

export function sanitizeEntryId(value: string | null | undefined): string | undefined {
  return sanitizeV2EntityId(value);
}

export function sanitizeBrowserDeviceId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return sanitizeV2Uuid(value);
}
