/**
 * Semantic idempotency hash utility.
 * Keys idempotent requests by semantic operation + scope (project vs library) + normalized business payload,
 * never by the public MCP tool wrapper name.
 */
import { createHash } from 'node:crypto';

export type IdempotencyScope = `project:${string}` | 'library' | `workspace:${string}`;

export function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const child = (value as Record<string, unknown>)[key];
      if (child !== undefined) out[key] = canonicalValue(child);
    }
    return out;
  }
  return value;
}

export function sha256Canonical(value: unknown): string {
  const serialized = typeof value === 'string' ? value : JSON.stringify(canonicalValue(value));
  return createHash('sha256').update(serialized).digest('hex');
}

export function resolveIdempotencyScope(projectId?: string, domain = 'workspace'): IdempotencyScope {
  if (typeof projectId === 'string' && projectId.trim()) return `project:${projectId.trim()}`;
  return domain === 'library' ? 'library' : `workspace:${domain}`;
}

export function semanticIdempotencyHash(input: {
  operationKey: string;
  scope: IdempotencyScope;
  payload: unknown;
}): string {
  return sha256Canonical({
    operationKey: input.operationKey,
    scope: input.scope,
    payload: input.payload,
  });
}

/**
 * Map legacy phase1 tool names to semantic operation keys so Kernel v2 and Legacy adapters
 * share the exact same idempotency semantics for the same underlying Domain Service call.
 */
export function semanticOperationKeyForLegacyTool(name: string, args?: Record<string, unknown>): string {
  switch (name) {
    case 'motion_create_project':
      return 'motion.project.create';
    case 'motion_edit_project':
      return 'motion.file.write';
    case 'motion_restore_version':
      return 'motion.project.restore_version';
    case 'motion_import_assets':
      return 'motion.file.import_asset';
    case 'motion_export_request':
      return args?.action === 'record_review' ? 'motion.export.record_review' : 'motion.export.request';
    case 'motion_export_cancel':
      return 'motion.export.cancel';
    case 'motion_open_preview':
      return `motion.work_round.${typeof args?.action === 'string' ? args.action : 'open'}`;
    case 'transcript_captions':
      return 'motion.captions.mutate';
    default:
      return name;
  }
}
