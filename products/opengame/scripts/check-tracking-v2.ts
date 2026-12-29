/**
 * OpenDesign Tracking v2 — Automated CI Gates (Section 7).
 *
 * Enforces the 3 mandatory contract governance checks without a heavy governance platform:
 * 1. Naming & Anti-Privacy Gate
 * 2. Dictionary Conflict Gate
 * 3. Breaking-Change / Schema-Lock Gate (compares against tracking/v2/schema-snapshot.json)
 */

import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../shared/entry.ts';
import { CLOUD_V2_CLIENT_EVENTS } from '../shared/tracking-runtime-config.ts';
import {
  TRACKING_V2_PRODUCT,
  TRACKING_V2_SCHEMA_VERSION,
  V2_AMR_EVENT_NAMES,
  V2_CLIENT_EVENT_NAMES,
  V2_CONTRACT_ENUM_ROWS,
  V2_EVENT_NAMES,
  V2_OFFLINE_EVENT_NAMES,
  V2_OPENDESIGN_SERVER_EVENT_NAMES,
} from '../tracking/v2/enums.ts';
import { entitlementHookIds } from '../tracking/events.ts';
import {
  V2_COMMON_FIELD_SPECS,
  V2_EVENT_NAME_RE,
  V2_EVENT_SPECS,
  V2_FORBIDDEN_PROPERTY_KEYS,
  exportV2SchemaSnapshot,
  normalizeHookId,
} from '../tracking/v2/contract.ts';
import type { V2SchemaSnapshot, V2SchemaSnapshotField } from '../tracking/v2/contract.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const SNAPSHOT_PATH = path.join(root, 'tracking/v2/schema-snapshot.json');

const FORBIDDEN_EVENT_PREFIXES = [
  'game_',
  'video_',
  'motion_',
  'ppt_',
  'prototype_',
  'website_',
  'design_',
  'opengame_',
  'openmotion_',
  'opendesign_',
  'studio_',
  'onetap_',
];

const ALLOWED_PAST_TENSE_SUFFIXES = [
  '_viewed',
  '_clicked',
  '_finished',
  '_created',
  '_reached',
  '_submitted',
  '_labeled',
];

export interface BreakingChangeReport {
  ok: boolean;
  violations: string[];
}

export function detectBreakingSchemaChanges(
  baseline: V2SchemaSnapshot,
  current: V2SchemaSnapshot,
): BreakingChangeReport {
  if (current.schemaVersion > baseline.schemaVersion) {
    return { ok: true, violations: [] };
  }

  const violations: string[] = [];
  if (current.schemaVersion < baseline.schemaVersion) {
    violations.push(`schemaVersion regressed from ${baseline.schemaVersion} to ${current.schemaVersion}`);
  }
  if (current.product !== baseline.product) {
    violations.push(`product changed from ${baseline.product} to ${current.product}`);
  }

  const compareFields = (
    scope: string,
    baseFields: Record<string, V2SchemaSnapshotField>,
    currFields: Record<string, V2SchemaSnapshotField>,
  ) => {
    for (const [key, baseSpec] of Object.entries(baseFields)) {
      const currSpec = currFields[key];
      if (!currSpec) {
        violations.push(`breaking: removed field ${scope}.${key}`);
        continue;
      }
      if (currSpec.type !== baseSpec.type) {
        violations.push(`breaking: changed type of ${scope}.${key} (${baseSpec.type} -> ${currSpec.type})`);
      }
      if (!baseSpec.required && currSpec.required) {
        violations.push(`breaking: tightened ${scope}.${key} required (false -> true)`);
      }
      if (baseSpec.nullable && !currSpec.nullable) {
        violations.push(`breaking: tightened ${scope}.${key} nullable (true -> false)`);
      }
      if (baseSpec.enumValues) {
        const currSet = new Set(currSpec.enumValues ?? []);
        for (const val of baseSpec.enumValues) {
          if (!currSet.has(val)) {
            violations.push(`breaking: removed enum value "${val}" from ${scope}.${key}`);
          }
        }
      }
      if (currSpec.min !== undefined && (baseSpec.min === undefined || currSpec.min > baseSpec.min)) {
        violations.push(
          `breaking: tightened ${scope}.${key} min (${baseSpec.min ?? 'none'} -> ${currSpec.min})`,
        );
      }
      if (currSpec.max !== undefined && (baseSpec.max === undefined || currSpec.max < baseSpec.max)) {
        violations.push(
          `breaking: tightened ${scope}.${key} max (${baseSpec.max ?? 'none'} -> ${currSpec.max})`,
        );
      }
      if (
        currSpec.maxLength !== undefined &&
        (baseSpec.maxLength === undefined || currSpec.maxLength < baseSpec.maxLength)
      ) {
        violations.push(
          `breaking: tightened ${scope}.${key} maxLength (${baseSpec.maxLength ?? 'none'} -> ${currSpec.maxLength})`,
        );
      }
      if (
        currSpec.maxItems !== undefined &&
        (baseSpec.maxItems === undefined || currSpec.maxItems < baseSpec.maxItems)
      ) {
        violations.push(
          `breaking: tightened ${scope}.${key} maxItems (${baseSpec.maxItems ?? 'none'} -> ${currSpec.maxItems})`,
        );
      }
      if (currSpec.pattern !== undefined && currSpec.pattern !== baseSpec.pattern) {
        violations.push(
          `breaking: tightened/changed ${scope}.${key} pattern (${baseSpec.pattern ?? 'none'} -> ${currSpec.pattern})`,
        );
      }
      if (Boolean(baseSpec.allowFreeText) && !Boolean(currSpec.allowFreeText)) {
        violations.push(`breaking: tightened ${scope}.${key} allowFreeText (true -> false)`);
      }
    }
    for (const [key, currSpec] of Object.entries(currFields)) {
      if (!(key in baseFields) && currSpec.required) {
        violations.push(`breaking: added new required field ${scope}.${key}`);
      }
    }
  };

  compareFields('common', baseline.common, current.common);

  for (const [eventName, baseEvent] of Object.entries(baseline.events)) {
    const currEvent = current.events[eventName];
    if (!currEvent) {
      violations.push(`breaking: removed event ${eventName}`);
      continue;
    }
    if (currEvent.priority !== baseEvent.priority) {
      violations.push(`breaking: changed priority of ${eventName} (${baseEvent.priority} -> ${currEvent.priority})`);
    }
    if (currEvent.emitter !== baseEvent.emitter) {
      violations.push(`breaking: changed emitter of ${eventName} (${baseEvent.emitter} -> ${currEvent.emitter})`);
    }
    if (currEvent.owner !== baseEvent.owner) {
      violations.push(`breaking: changed owner of ${eventName} (${baseEvent.owner} -> ${currEvent.owner})`);
    }
    if (!baseEvent.requireTraceId && currEvent.requireTraceId) {
      violations.push(`breaking: tightened ${eventName} requireTraceId (false -> true)`);
    }
    compareFields(`events.${eventName}`, baseEvent.fields, currEvent.fields);
  }

  return { ok: violations.length === 0, violations };
}

export async function checkTrackingV2(options?: { updateSnapshot?: boolean }): Promise<void> {
  // 1. Naming & Anti-Privacy Gate
  assert.equal(TRACKING_V2_PRODUCT, 'opendesign', 'v2 product identifier must be fixed to opendesign');
  assert.equal(TRACKING_V2_SCHEMA_VERSION, 2, 'v2 schema_version must be 2');
  assert.equal(V2_EVENT_NAMES.length, 16, 'v2 spec defines exactly 16 canonical events');

  const partitionedEvents = [
    ...V2_CLIENT_EVENT_NAMES,
    ...V2_OPENDESIGN_SERVER_EVENT_NAMES,
    ...V2_OFFLINE_EVENT_NAMES,
    ...V2_AMR_EVENT_NAMES,
  ];
  assert.equal(
    new Set(partitionedEvents).size,
    partitionedEvents.length,
    'Event ownership partitions must not overlap',
  );
  assert.deepEqual(
    [...partitionedEvents].sort(),
    [...V2_EVENT_NAMES].sort(),
    'Event ownership partitions must cover all 16 V2_EVENT_NAMES',
  );

  for (const eventName of V2_EVENT_NAMES) {
    assert.match(eventName, V2_EVENT_NAME_RE, `Event name "${eventName}" must be snake_case object_action`);
    for (const badPrefix of FORBIDDEN_EVENT_PREFIXES) {
      assert.ok(
        !eventName.startsWith(badPrefix),
        `Anti-bloat naming violation: "${eventName}" must not embed product/category prefix "${badPrefix}"`,
      );
    }
    assert.ok(
      ALLOWED_PAST_TENSE_SUFFIXES.some((suffix) => eventName.endsWith(suffix)),
      `Event name "${eventName}" must use past-tense object_action suffix`,
    );
  }

  // Check forbidden privacy/cost/PII keys in common & private specs
  const commonKeys = new Set(Object.keys(V2_COMMON_FIELD_SPECS));
  for (const key of commonKeys) {
    assert.ok(
      !V2_FORBIDDEN_PROPERTY_KEYS.has(key),
      `Privacy/governance violation: common field "${key}" is in V2_FORBIDDEN_PROPERTY_KEYS`,
    );
    assert.ok(
      !V2_COMMON_FIELD_SPECS[key as keyof typeof V2_COMMON_FIELD_SPECS].allowFreeText,
      `Privacy violation: common field "${key}" must not allow free text`,
    );
  }

  // 2. Dictionary Conflict Gate
  const enumRowMap = new Map<string, Set<string>>();
  for (const row of V2_CONTRACT_ENUM_ROWS) {
    let set = enumRowMap.get(row.enum_group);
    if (!set) {
      set = new Set();
      enumRowMap.set(row.enum_group, set);
    }
    assert.ok(!set.has(row.enum_value), `Duplicate contract_enums entry: ${row.enum_group}.${row.enum_value}`);
    set.add(row.enum_value);
  }

  for (const eventName of V2_EVENT_NAMES) {
    const spec = V2_EVENT_SPECS[eventName];
    assert.ok(spec, `Missing V2_EVENT_SPECS entry for ${eventName}`);
    assert.equal(spec.name, eventName, `Mismatched spec.name for ${eventName}`);

    for (const [fieldKey, fieldSpec] of Object.entries(spec.fields)) {
      assert.ok(
        !commonKeys.has(fieldKey),
        `Dictionary conflict: private field "${eventName}.${fieldKey}" collides with common envelope key`,
      );
      assert.ok(
        !V2_FORBIDDEN_PROPERTY_KEYS.has(fieldKey),
        `Privacy/governance violation: "${eventName}.${fieldKey}" is in V2_FORBIDDEN_PROPERTY_KEYS`,
      );
      if (fieldSpec.allowFreeText) {
        assert.equal(
          `${eventName}.${fieldKey}`,
          'search_finished.query_text',
          `Privacy violation: only search_finished.query_text may allow free text (found ${eventName}.${fieldKey})`,
        );
      }
      if (fieldSpec.type === 'enum' || fieldSpec.type === 'array<enum>') {
        assert.ok(
          fieldSpec.enumValues && fieldSpec.enumValues.length > 0,
          `Enum field ${eventName}.${fieldKey} must declare non-empty enumValues`,
        );
        assert.ok(
          fieldSpec.enumGroup,
          `Enum field ${eventName}.${fieldKey} must declare enumGroup`,
        );
        const registered = enumRowMap.get(fieldSpec.enumGroup);
        assert.ok(
          registered,
          `Enum group "${fieldSpec.enumGroup}" for ${eventName}.${fieldKey} missing from V2_CONTRACT_ENUM_ROWS`,
        );
        for (const val of fieldSpec.enumValues) {
          assert.match(val, /^[a-z0-9]+(?:_[a-z0-9]+)*$/, `Invalid enum value format: ${eventName}.${fieldKey}="${val}"`);
          assert.ok(
            registered.has(val),
            `Enum value "${val}" for ${eventName}.${fieldKey} missing from contract_enums group "${fieldSpec.enumGroup}"`,
          );
        }
      }
    }
  }

  // 3. Breaking-Change / Schema-Lock Gate
  const currentSnapshot = exportV2SchemaSnapshot();
  if (options?.updateSnapshot) {
    await writeFile(SNAPSHOT_PATH, `${JSON.stringify(currentSnapshot, null, 2)}\n`, 'utf8');
    return;
  }

  const rawBaseline = await readFile(SNAPSHOT_PATH, 'utf8');
  const baseline = JSON.parse(rawBaseline) as V2SchemaSnapshot;
  const breaking = detectBreakingSchemaChanges(baseline, currentSnapshot);
  assert.equal(
    breaking.ok,
    true,
    `Tracking v2 breaking-change gate failed:\n${breaking.violations.join('\n')}`,
  );

  // 4. Direct-Replacement, Hook-Map Completeness & Frontend Section 7.1 Anti-Duplication Guardrails
  assert.deepEqual(
    [...CLOUD_V2_CLIENT_EVENTS].sort(),
    [...V2_CLIENT_EVENT_NAMES].sort(),
    'CLOUD_V2_CLIENT_EVENTS must contain ONLY the 5 canonical v2 client events (no legacy cloud dual-run)',
  );
  for (const legacyHook of entitlementHookIds) {
    assert.ok(
      normalizeHookId(legacyHook),
      `Legacy entitlementHookId "${legacyHook}" must map to a canonical V2HookId in tracking/v2/contract.ts`,
    );
  }

  const studioSrcDir = path.join(root, 'studio/src');
  const walkTsFiles = async (dir: string): Promise<string[]> => {
    const entries = await readdir(dir, { withFileTypes: true });
    const out: string[] = [];
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...(await walkTsFiles(full)));
      } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
        out.push(full);
      }
    }
    return out;
  };

  const studioFiles = await walkTsFiles(studioSrcDir);
  const pageViewCallers: string[] = [];
  for (const filePath of studioFiles) {
    const rel = path.relative(root, filePath).replaceAll('\\', '/');
    const source = await readFile(filePath, 'utf8');
    // Rule 2: `trackV2PageViewed` may ONLY be called from centralized route shell WorkspaceFrame.tsx (and defined in trackingV2.ts).
    if (
      rel !== 'studio/src/motion/trackingV2.ts' &&
      /\btrackV2PageViewed\s*\(/.test(source)
    ) {
      pageViewCallers.push(rel);
    }
    // Rule 1: shared navigation/routing/modal-bus helpers MUST NOT emit `trackV2ElementClicked`.
    if (
      rel === 'studio/src/motion/upgradeRouting.ts' ||
      rel === 'studio/src/motion/upgradeIntent.ts' ||
      rel === 'studio/src/motion/entitlementModalBus.ts'
    ) {
      assert.ok(
        !/\btrackV2ElementClicked\s*\(/.test(source),
        `Section 7.1 Rule 1 violation: shared helper ${rel} must not emit trackV2ElementClicked`,
      );
    }
    // Rule 3: inner generic modal EntitlementPromoModal MUST NOT emit `trackV2ElementViewed` (outer EntitlementModalHost owns exposure).
    if (rel === 'studio/src/motion/EntitlementPromoModal.tsx') {
      assert.ok(
        !/\btrackV2ElementViewed\s*\(/.test(source),
        `Section 7.1 Rule 3 violation: inner modal ${rel} must not emit trackV2ElementViewed`,
      );
    }
  }
  assert.deepEqual(
    pageViewCallers,
    ['studio/src/motion/WorkspaceFrame.tsx'],
    `Section 7.1 Rule 2 violation: trackV2PageViewed must ONLY be invoked in centralized route shell WorkspaceFrame.tsx (found: ${pageViewCallers.join(', ')})`,
  );
}

if (isMain(import.meta.url)) {
  const update = process.argv.includes('--update-snapshot');
  await checkTrackingV2({ updateSnapshot: update });
  console.log(update ? 'Updated tracking/v2/schema-snapshot.json.' : 'Tracking v2 contract CI gates passed.');
}
