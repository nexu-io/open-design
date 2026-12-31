/**
 * Playtest screenshots and trailer files of cloud games in Shelf (OPEND-6399).
 *
 * The cloud API keeps no data disk, so what a game run leaves beside the game (playtest screenshots, the trailer
 * video and its clips) is copied to Shelf as soon as it is made. They are not game files: putting them in the game's
 * project would ship them with the game and count as a new delivery, so each game keeps them in media projects of its
 * own, one per folder (`playtests`, `trailer`), created, or found again, by their create request ID, which Shelf keeps
 * idempotent. Shelf limits each project's files and bytes: separate projects keep a game that fills up with playtest
 * screenshots from breaking its trailer or the owner's other games.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { GameMediaStore } from '../../../src/contracts/game-media.ts';
import { listShelfFiles, loadShelfSdk, type ShelfClient } from '../../shelf/client.ts';

/** The folders of a game's media, each kept in a project of its own. */
const MEDIA_FOLDERS = ['playtests', 'trailer'] as const;

/** The Shelf create request ID of one media folder of a game; a retried create never makes two. */
export function gameMediaProjectRequestId(ownerKey: string, gameId: string, folder: string): string {
  return `og-game-media:${ownerKey}:${gameId}:${folder}`;
}

/** The folder of a media name (`playtests/<file>`, `trailer/<file>`) and the name inside its project. */
function mediaFolder(name: string): string {
  const folder = name.split('/')[0];
  if (!(MEDIA_FOLDERS as readonly string[]).includes(folder)) throw new Error(`Unknown game media folder: ${name}`);
  return folder;
}

/** Keeps one person's game media in Shelf, one project per game and folder; `ownerKey` is their cloud data key. */
export function shelfGameMediaStore(input: { client: ShelfClient; ownerKey: string }): GameMediaStore {
  const { client, ownerKey } = input;
  const projects = new Map<string, Promise<string>>();
  const project = (gameId: string, folder: string): Promise<string> => {
    const key = `${gameId}/${folder}`;
    let id = projects.get(key);
    if (!id) {
      id = client.createProject({ requestId: gameMediaProjectRequestId(ownerKey, gameId, folder), title: `OpenGame game media ${gameId} ${folder}` })
        .then(created => created.projectId);
      // A failed create is tried again by the next call.
      id.catch(() => projects.delete(key));
      projects.set(key, id);
    }
    return id;
  };
  return {
    async keep(gameId, name, file, contentType) {
      const body = await readFile(file);
      // One request ID per call: a content hash would turn bytes kept again after another version into a no-op.
      await client.commit({ projectId: await project(gameId, mediaFolder(name)), requestId: `og-game-media:${randomUUID()}`, puts: [{ path: name, body, contentType }] });
    },
    async read(gameId, name) {
      try {
        const result = await client.read({ projectId: await project(gameId, mediaFolder(name)), path: name });
        return result.status === 'ok' ? Buffer.from(result.body) : null;
      } catch (error) {
        if (error instanceof loadShelfSdk().ShelfError && error.code === 'not_found') return null;
        throw error;
      }
    },
    async remove(gameId, which) {
      for (const folder of MEDIA_FOLDERS) {
        const id = await project(gameId, folder);
        const deletes = (await listShelfFiles(client, id)).map(file => file.path).filter(name => !which || which(name));
        if (deletes.length) await client.commit({ projectId: id, requestId: `og-game-media-remove:${randomUUID()}`, deletes });
      }
    },
  };
}

/** One media store per owner, so each keeps the project IDs it found. */
export function shelfGameMediaStores(client: ShelfClient): (ownerKey: string) => GameMediaStore {
  const stores = new Map<string, GameMediaStore>();
  return ownerKey => {
    let store = stores.get(ownerKey);
    if (!store) stores.set(ownerKey, store = shelfGameMediaStore({ client, ownerKey }));
    return store;
  };
}
