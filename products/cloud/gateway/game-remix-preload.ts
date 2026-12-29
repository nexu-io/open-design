import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { GameRemixSpec, GameRemixState } from '../shared/game-contract.ts';
import type { GameRemixPreload } from '../shared/game-remix-inject.ts';

const MAX_SKIN_JSON_BYTES = 64 * 1024;
const SAFE_BUILT_IN_SKIN_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;

async function readSafeRelativeText(rootDir: string, segments: readonly string[], maxBytes: number): Promise<string | null> {
  const fullRoot = path.resolve(rootDir);
  let cursor = fullRoot;
  for (let i = 0; i < segments.length; i++) {
    cursor = path.join(cursor, segments[i]);
    if (!cursor.startsWith(fullRoot + path.sep)) return null;
    const info = await lstat(cursor).catch(() => null);
    if (!info || info.isSymbolicLink()) return null;
    if (i < segments.length - 1) {
      if (!info.isDirectory()) return null;
    } else {
      if (!info.isFile() || info.size > maxBytes) return null;
    }
  }
  return readFile(cursor, 'utf8').catch(() => null);
}

/**
 * Loads optional preload hints (`skins/<skinId>/skin.json` and template-declared asset paths)
 * so the injected remix bootstrap can apply theme CSS, resolve `skin.json` before first paint,
 * and redirect overridden `Image.src` loads on the very first assignment without flashing originals.
 */
export async function loadGameRemixPreload(
  gameDir: string,
  state: GameRemixState | null | undefined,
  remixSpec?: GameRemixSpec | null,
): Promise<GameRemixPreload | undefined> {
  if (!state || !gameDir) return undefined;

  let skinJsonPath: string | undefined;
  let skinJsonText: string | undefined;
  let skinCss: Record<string, string> | undefined;

  if (
    state.skinId
    && state.skinId !== 'original'
    && !state.skinId.startsWith('ai-')
    && SAFE_BUILT_IN_SKIN_ID.test(state.skinId)
  ) {
    const raw = await readSafeRelativeText(gameDir, ['skins', state.skinId, 'skin.json'], MAX_SKIN_JSON_BYTES);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          skinJsonPath = `skins/${state.skinId}/skin.json`;
          skinJsonText = JSON.stringify(parsed);
          const cssRaw = (parsed as Record<string, unknown>).css;
          if (cssRaw && typeof cssRaw === 'object' && !Array.isArray(cssRaw)) {
            const cleaned: Record<string, string> = {};
            for (const [key, value] of Object.entries(cssRaw as Record<string, unknown>)) {
              if (typeof value === 'string') cleaned[key] = value;
            }
            if (Object.keys(cleaned).length > 0) skinCss = cleaned;
          }
        }
      } catch {
        // Ignore malformed skin.json; the game's own fetch path handles fallback.
      }
    }
  }

  let assetSourcePaths: Record<string, string[]> | undefined;
  if (remixSpec && typeof remixSpec === 'object') {
    const buckets = new Map<string, Set<string>>();
    const addPath = (asset: string | undefined, file: string | undefined) => {
      if (!asset || !file) return;
      let set = buckets.get(asset);
      if (!set) {
        set = new Set();
        buckets.set(asset, set);
      }
      set.add(file);
    };
    if (remixSpec.heroAsset && Array.isArray(remixSpec.skins)) {
      for (const skin of remixSpec.skins) addPath(remixSpec.heroAsset, skin?.hero);
    }
    if (Array.isArray(remixSpec.themeAi?.parts)) {
      for (const part of remixSpec.themeAi.parts) addPath(part?.asset, part?.file);
    }
    if (buckets.size > 0) {
      assetSourcePaths = Object.fromEntries([...buckets.entries()].map(([k, v]) => [k, [...v]]));
    }
  }

  if (!skinJsonPath && !assetSourcePaths) return undefined;
  return {
    ...(skinJsonPath ? { skinJsonPath, skinJsonText } : {}),
    ...(skinCss ? { skinCss } : {}),
    ...(assetSourcePaths ? { assetSourcePaths } : {}),
  };
}
