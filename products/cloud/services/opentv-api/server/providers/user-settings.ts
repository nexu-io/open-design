import { defaultAgentId, normalizeAgentId } from '../../../../packages/opentv-shared/agent-selection.ts';
import { parseOpenSkydivePosition } from '../../../../packages/opentv-shared/openskydive-position.ts';
import type { UserSettingsConfig } from '../../../../packages/opentv-shared/types.ts';

export function validPermissionMode(value: unknown) {
  return value === 'auto' || value === 'on-request' ? value : undefined;
}

export function normalizeDefaultAgent(agent: UserSettingsConfig['defaultAgent']) {
  const agentId = defaultAgentId(agent?.agentId);
  return agentId === normalizeAgentId(agent?.agentId) ? { ...agent, agentId } : { agentId };
}

/** A saved position, or `null` for a reset, which also blocks later backfills. */
export function openSkydivePositionSetting(value: unknown) {
  if (value === null) return { openSkydivePosition: null };
  const position = parseOpenSkydivePosition(value);
  return position ? { openSkydivePosition: position } : {};
}

/** Mixed settings patches: an explicit move or reset applies, a backfill only fills a gap. */
export function mergedOpenSkydivePosition(value: unknown, previous: unknown, migrated: boolean) {
  const next = openSkydivePositionSetting(migrated && value === null ? undefined : value);
  const kept = openSkydivePositionSetting(previous);
  return 'openSkydivePosition' in next && (!migrated || !('openSkydivePosition' in kept)) ? next : kept;
}

export function onlyOpenSkydivePosition(patch: object) {
  const keys = Object.keys(patch);
  return keys.length === 1 && keys[0] === 'openSkydivePosition';
}

/**
 * Applies an orb-only patch to the stored settings without rebuilding them, so
 * legacy fields survive. Returns null when nothing should be written: an
 * invalid value, or a migrated (backfilled) value for a profile that already
 * has a position or a reset.
 */
export function withOpenSkydivePosition<T extends { settings?: UserSettingsConfig }>(config: T, value: unknown, migrated: boolean) {
  const next = openSkydivePositionSetting(value);
  if (!('openSkydivePosition' in next)) return null;
  if (migrated && (next.openSkydivePosition === null ||
      'openSkydivePosition' in openSkydivePositionSetting(config.settings?.openSkydivePosition))) return null;
  return { ...config, settings: { ...config.settings, ...next } };
}
