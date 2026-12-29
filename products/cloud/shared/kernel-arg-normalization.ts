import { ToolInputError } from './tool-input-error.ts';

const CONTROL_PARAM_KEYS = ['action', 'subAction', 'command', 'operation'] as const;

export const GAME_STUDIO_ACTION_HOIST_KEYS: Readonly<Record<string, readonly string[]>> = {
  tune: ['subAction', 'patch', 'focusIds', 'presets', 'presetId', 'note', 'simulateBroken'],
  trailer: ['subAction', 'mode'],
  customize: ['subAction', 'customization', 'shelfRevision'],
  search_game_props: ['query'],
  import_game_prop: ['catalogId', 'palette'],
  export: ['format', 'network', 'ios', 'android', 'lang', 'difficulty', 'ctaText', 'startLevel', 'mode', 'outputPath'],
  capture_cover: ['room', 'actions', 'delayMs', 'waitForReadyMs'],
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function deepValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepValuesEqual(item, b[index]));
  }
  if (isPlainRecord(a) && isPlainRecord(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    return aKeys.length === bKeys.length && aKeys.every(key => Object.hasOwn(b, key) && deepValuesEqual(a[key], b[key]));
  }
  return false;
}

/**
 * Hoist known flat top-level fields into `out.params` without silently dropping
 * contradictory values; conflicting top-level keys remain in place to fail schema validation.
 */
export function hoistTopLevelIntoParams(
  out: Record<string, unknown>,
  keys: readonly string[],
): void {
  const rawParams = out.params;
  if (rawParams !== undefined && rawParams !== null && !isPlainRecord(rawParams)) return;
  const baseParams = isPlainRecord(rawParams) ? rawParams : undefined;
  let nextParams: Record<string, unknown> | undefined;
  for (const key of keys) {
    if (!Object.hasOwn(out, key) || out[key] === undefined) continue;
    const paramsObj = nextParams ?? (baseParams ? { ...baseParams } : {});
    if (key === 'subAction') {
      const existingControl = paramsObj.subAction ?? paramsObj.action;
      if (existingControl === undefined) {
        paramsObj.subAction = out[key];
        delete out[key];
        nextParams = paramsObj;
      } else if (existingControl === out[key]) {
        delete out[key];
      }
      // Contradictory top-level subAction vs params.subAction/action is left in place to fail validation.
      continue;
    }
    if (paramsObj[key] === undefined) {
      paramsObj[key] = out[key];
      delete out[key];
      nextParams = paramsObj;
    } else if (deepValuesEqual(paramsObj[key], out[key])) {
      delete out[key];
    } else {
      throw new ToolInputError(
        `Conflicting top-level and params values for ${key}.`,
        key,
        'invalid_combination',
      );
    }
  }
  if (nextParams) out.params = nextParams;
}

/**
 * Extract known top-level fields mistakenly nested inside `out.params`, throwing an explicit
 * `invalid_combination` error if both top-level and `params` provide conflicting values.
 */
export function extractParamsToTopLevel(
  out: Record<string, unknown>,
  keys: readonly string[],
  options: { dropEmptyParams?: boolean } = {},
): void {
  const rawParams = out.params;
  if (!isPlainRecord(rawParams)) return;
  let nextParams: Record<string, unknown> | undefined;
  for (const key of keys) {
    if (!Object.hasOwn(rawParams, key) || rawParams[key] === undefined) continue;
    const paramsVal = rawParams[key];
    if (out[key] === undefined) {
      out[key] = paramsVal;
      nextParams ??= { ...rawParams };
      delete nextParams[key];
    } else if (deepValuesEqual(out[key], paramsVal)) {
      nextParams ??= { ...rawParams };
      delete nextParams[key];
    } else {
      throw new ToolInputError(
        `Conflicting top-level and params values for ${key}.`,
        key,
        'invalid_combination',
      );
    }
  }
  const finalParams = nextParams ?? rawParams;
  if (options.dropEmptyParams && Object.keys(finalParams).length === 0) {
    delete out.params;
  } else if (nextParams) {
    out.params = nextParams;
  }
}

/**
 * Unambiguously infer the Game Studio `tune` sub-action when omitted without
 * overriding explicit or contradictory control fields.
 */
export function inferGameTuneSubAction(
  params: Record<string, unknown>,
): 'get' | 'apply_draft' | 'propose_presets' | undefined {
  for (const key of CONTROL_PARAM_KEYS) {
    if (params[key] !== undefined) return undefined;
  }
  if (params.presets !== undefined) return 'propose_presets';
  if (params.patch !== undefined || params.presetId !== undefined) return 'apply_draft';
  const hasDefinedKeys = Object.entries(params).some(([, value]) => value !== undefined);
  return hasDefinedKeys ? undefined : 'get';
}

/**
 * Unambiguously infer the Game Studio `customize` sub-action when omitted without
 * overriding explicit or contradictory control fields (or guessing when only `shelfRevision` is set).
 */
export function inferGameCustomizeSubAction(
  params: Record<string, unknown>,
): 'get' | 'save' | undefined {
  for (const key of CONTROL_PARAM_KEYS) {
    if (params[key] !== undefined) return undefined;
  }
  if (params.customization !== undefined) return 'save';
  const hasDefinedKeys = Object.entries(params).some(([, value]) => value !== undefined);
  return hasDefinedKeys ? undefined : 'get';
}

/** Infer the sub-action for Game Studio `tune` or `customize` when unambiguously omitted. */
export function inferGameStudioActionSubAction(
  action: string,
  params: Record<string, unknown>,
): string | undefined {
  if (action === 'tune') return inferGameTuneSubAction(params);
  if (action === 'customize') return inferGameCustomizeSubAction(params);
  return undefined;
}
