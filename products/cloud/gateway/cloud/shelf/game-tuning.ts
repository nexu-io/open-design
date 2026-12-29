import { createHash } from 'node:crypto';
import { GameTuningError, GameTuningStore, type GameTuningLocator } from '../../game-tuning.ts';
import { GAME_TUNING_CANDIDATE_PATHS, GAME_TUNING_MAX_BYTES } from '../../../shared/game-tuning.ts';
import { verifyShelfRevision, type ShelfClient } from './client.ts';

/** Each request owns its preview overlay. Only an explicit commit can advance the Shelf revision. */
export async function shelfGameTuning(locator: GameTuningLocator, shelf: ShelfClient, projectId: string, pinned?: string) {
  let revision = pinned ?? (await shelf.getRevision({ projectId })).revision;
  return new GameTuningStore(locator, {
    revision: () => revision,
    async read() {
      for (const filePath of GAME_TUNING_CANDIDATE_PATHS) {
        try {
          const file = await shelf.read({ projectId, revision, path: filePath, range: `bytes=0-${GAME_TUNING_MAX_BYTES}` });
          if (file.status !== 'ok') throw new GameTuningError('Shelf tuning data is unavailable', 503);
          verifyShelfRevision(revision, file.revision);
          if (file.body.length > GAME_TUNING_MAX_BYTES) throw new GameTuningError('Tuning file exceeds the byte limit', 413);
          return { filePath, content: Buffer.from(file.body).toString('utf8') };
        } catch (error) {
          if ((error as { code?: string }).code !== 'not_found') throw error;
        }
      }
      return null;
    },
    async write(filePath, content, expectedRevision) {
      if (!expectedRevision || expectedRevision !== revision) {
        throw new GameTuningError('The game changed. Reload tuning before saving.', 409, 'revision_conflict');
      }
      const requestId = 'og-tune:' + createHash('sha256').update(JSON.stringify([projectId, revision, filePath, content])).digest('hex');
      try {
        const saved = await shelf.commit({ projectId, requestId, baseRevision: revision, puts: [{ path: filePath, body: content }] });
        revision = saved.revision;
      } catch (error) {
        if ((error as { code?: string }).code === 'conflict') throw new GameTuningError('The game changed. Reload tuning before saving.', 409, 'revision_conflict');
        throw error;
      }
    },
  });
}
