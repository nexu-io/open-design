/**
 * Unified global scope resolution for `@opengame/sdk`.
 * Bridges browsers (`window` / `self`), pure-JS runtimes (`globalThis`), and
 * MiniGame / Cocos / Laya runtimes (`GameGlobal`) without leaking ambient globals
 * into explicit isolated test scopes.
 */

export type AnyGlobal = Record<string, unknown>;

function isObject(value: unknown): value is AnyGlobal {
  return Boolean(value) && typeof value === 'object';
}

function pushUnique(scopes: AnyGlobal[], candidate: unknown): void {
  if (isObject(candidate) && !scopes.includes(candidate)) {
    scopes.push(candidate);
  }
}

/**
 * Collects unique global container objects in priority order.
 * - When `explicit` is provided, inspects `explicit` plus nested `GameGlobal`,
 *   `window`, and `self` attached to `explicit` (preserving test isolation).
 * - When omitted, collects runtime `globalThis`, `GameGlobal`, `window`, and `self`.
 */
export function collectGlobalScopes(explicit?: AnyGlobal): AnyGlobal[] {
  const scopes: AnyGlobal[] = [];
  if (explicit !== undefined) {
    pushUnique(scopes, explicit);
    if (isObject(explicit)) {
      pushUnique(scopes, explicit.GameGlobal);
      pushUnique(scopes, explicit.window);
      pushUnique(scopes, explicit.self);
    }
    return scopes;
  }

  const root = typeof globalThis !== 'undefined' ? (globalThis as unknown as AnyGlobal) : undefined;
  pushUnique(scopes, root);
  if (root) {
    pushUnique(scopes, root.GameGlobal);
    pushUnique(scopes, root.window);
    pushUnique(scopes, root.self);
  }
  if (typeof window !== 'undefined') pushUnique(scopes, window as unknown);
  if (typeof self !== 'undefined') pushUnique(scopes, self as unknown);
  return scopes;
}

/** Returns the primary global scope object (`explicit` or `globalThis`). */
export function resolvePrimaryScope(explicit?: AnyGlobal): AnyGlobal {
  if (explicit !== undefined) return explicit;
  if (typeof globalThis !== 'undefined') return globalThis as unknown as AnyGlobal;
  if (typeof window !== 'undefined') return window as unknown as AnyGlobal;
  if (typeof self !== 'undefined') return self as unknown as AnyGlobal;
  return {};
}

/** Reads the first defined property named `key` across all resolved global scopes. */
export function readGlobalProp<T = unknown>(key: string, explicit?: AnyGlobal): T | undefined {
  for (const scope of collectGlobalScopes(explicit)) {
    if (key in scope && scope[key] !== undefined) {
      return scope[key] as T;
    }
  }
  return undefined;
}

/** Writes `key = value` to every resolved global scope (skipping read-only host bindings). */
export function writeGlobalPropAll(key: string, value: unknown, explicit?: AnyGlobal): void {
  for (const scope of collectGlobalScopes(explicit)) {
    try {
      scope[key] = value;
    } catch {
      // Ignore non-writable/frozen host globals.
    }
  }
}
