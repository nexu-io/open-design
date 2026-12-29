import { createHash } from 'node:crypto';
import type { GameCard, GameCustomization } from '../../../shared/game-contract.ts';
import { normalizePersistedRemixState } from '../../../shared/game-remix-inject.ts';
import { applyRemixSelection, obsoleteRemixAssetPaths, readLegacyRemixState } from '../../game-remix-selection.ts';
import { shelfRemixFileReader } from '../shelf-remix.ts';
import type { ShelfClient } from './client.ts';

export const SHELF_REMIX_STATE_PATH = 'remix-state.json';

/** Reads the selection and its playable inputs from the same immutable revision. */
async function readState(card: GameCard, read: (path: string) => Promise<Buffer>) {
  let bytes: Buffer;
  try {
    bytes = await read(SHELF_REMIX_STATE_PATH);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    // Older copies baked the selected query into their entry and replaced image bytes in place.
    return readLegacyRemixState((await read('index.html')).toString('utf8'), card.remix);
  }
  return normalizePersistedRemixState(JSON.parse(bytes.toString('utf8'))) ?? undefined;
}

/** The caller resolves projectId from the authenticated owner's creation receipt. */
export async function shelfRemixState(shelf: ShelfClient, projectId: string, card: GameCard, update?: {
  customization: GameCustomization;
  expectedRevision: string;
}): Promise<GameCard> {
  const { revision } = await shelf.getRevision({ projectId });
  const conflict = () => Object.assign(new Error('The game changed. Reopen Remix before saving.'), { status: 409 });
  if (update && update.expectedRevision !== revision) throw conflict();
  const reader = shelfRemixFileReader(shelf);
  const read = (path: string) => reader(projectId, path, revision);
  const previous = await readState(card, read);
  if (!update) return { ...card, remixState: previous, shelfRevision: revision };

  const puts = new Map<string, Buffer>();
  const deletes = new Set<string>();
  const remixState = await applyRemixSelection(card.remix, update.customization, {
    async read(path) {
      if (deletes.has(path)) throw Object.assign(new Error('Game file not found'), { code: 'ENOENT' });
      return puts.get(path) ?? read(path);
    },
    async write(path, bytes) { deletes.delete(path); puts.set(path, bytes); },
    async remove(path) { puts.delete(path); deletes.add(path); },
  }, previous);
  puts.set(SHELF_REMIX_STATE_PATH, Buffer.from(JSON.stringify(remixState ?? null)));
  for (const path of obsoleteRemixAssetPaths(previous, remixState)) deletes.add(path);
  const requestId = 'og-remix:' + createHash('sha256').update(JSON.stringify([projectId, revision, update.customization])).digest('hex');
  try {
    const saved = await shelf.commit({
      projectId, baseRevision: revision, requestId, puts: [...puts].map(([path, body]) => ({ path, body })), deletes: [...deletes],
    });
    return { ...card, shelfRevision: saved.revision, remixState };
  } catch (error) {
    if ((error as { code?: string }).code === 'conflict') throw conflict();
    throw error;
  }
}
