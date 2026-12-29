import { createHash } from 'node:crypto';
import type { GameRemixFileOverride, GameRemixSpec, GameRemixState } from '../shared/game-contract.ts';
import { markSafeClientHttpError } from '../shared/game-error.ts';

export type RemixFiles = {
  read(path: string): Promise<Buffer>;
  write(path: string, bytes: Buffer): Promise<void>;
  remove?(path: string): Promise<void>;
};

export const validAsset = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:png|webp|jpe?g)$/i;
export const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export async function readOptional(files: RemixFiles, path: string) {
  try { return await files.read(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && (error as {status?: number}).status !== 404) throw error;
    return undefined;
  }
}

/** The path used by static markup, CSS and custom loaders of a published template. */
function slotFile(spec: GameRemixSpec, skin: GameRemixSpec['skins'][number], slot: string) {
  const part = spec.themeAi?.parts.find(item => item.asset === slot);
  const hero = slot === spec.heroAsset;
  if (!hero && !part) return undefined;
  const stock = (hero ? spec.skins[0]?.hero : undefined) ?? part?.file ?? 'assets/' + slot + '.png';
  const file = skin === spec.skins[0] ? stock : (hero && skin.hero) || 'skins/' + skin.id + '/' + stock;
  return validAsset.test(file) && !file.startsWith('remix-assets/') ? file : undefined;
}

/**
 * Keep ordinary file readers and message-aware games in sync. The saved digest distinguishes our last
 * write from an intervening Agent edit. Only the former is eligible for automatic restoration.
 */
export async function compileRemixArtwork(
  files: RemixFiles, spec: GameRemixSpec, skin: GameRemixSpec['skins'][number],
  previous: GameRemixState | undefined, next: GameRemixState | undefined,
) {
  const previousFiles = new Map(Object.entries(previous?.fileOverrides ?? {}).filter(([path, entry]) =>
    spec.skins.some(skin => slotFile(spec, skin, entry.slot) === path)));
  const overrides = { ...next?.assets };
  if (next?.hero && spec.heroAsset) overrides[spec.heroAsset] = { src: next.hero };
  if (next?.agentHero && spec.heroAsset) delete overrides[spec.heroAsset];
  const desired = new Map<string, { slot: string; src: string; bytes: Buffer }>();
  for (const [slot, { src }] of Object.entries(overrides)) {
    const target = slotFile(spec, skin, slot);
    if (!target) throw markSafeClientHttpError(new Error('Invalid skin artwork path'), 400);
    // When a preset is the template's own slot, restoring the stock file serves the preset directly.
    if (src === target) continue;
    let bytes = await files.read(src);
    const old = previousFiles.get(src);
    if (old && old.original && digest(bytes) === old.applied) bytes = await files.read(old.original);
    desired.set(target, { slot, src, bytes });
  }
  const fileOverrides: Record<string, GameRemixFileOverride> = {};
  for (const target of new Set([...previousFiles.keys(), ...desired.keys()])) {
    const old = previousFiles.get(target);
    const want = desired.get(target);
    const current = await readOptional(files, target);
    const currentHash = current && digest(current);
    const applied = Boolean(old && old.applied === currentHash);
    if (!want) {
      if (applied && old) {
        if (old.original) await files.write(target, await files.read(old.original));
        else if (files.remove) await files.remove(target);
        else throw new Error('Cannot remove an obsolete remix image');
      }
      continue;
    }
    const hash = digest(want.bytes);
    if (old && !applied && old.applied === hash) {
      // A direct file edit supersedes a still-selected override, even if its completion note was missed.
      if (next) {
        if (want.slot === next.heroAsset) {
          delete next.hero;
          next.agentHero = true;
        }
        if (next.assets) delete next.assets[want.slot];
      }
      continue;
    }
    if (!applied && currentHash === hash) continue;
    let original = applied ? old?.original : undefined;
    if (!applied && current) {
      original = 'remix-assets/base-' + currentHash + '.' + target.split('.').pop()!.toLowerCase();
      await files.write(original, current);
    }
    if (currentHash !== hash) await files.write(target, want.bytes);
    fileOverrides[target] = { slot: want.slot, applied: hash, ...(original ? { original } : {}) };
  }
  if (next && Object.keys(fileOverrides).length) next.fileOverrides = fileOverrides;
}
