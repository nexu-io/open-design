import { createHash } from 'node:crypto';
import { localKitBundle } from '../../game-prop-catalog.ts';
import { verifyShelfRevision, type ShelfClient } from './client.ts';

/** Write the GLB and its attribution together at the same verified game revision. */
export async function importShelfGameProp(shelf: ShelfClient, projectId: string, catalogId: unknown, palette?: unknown, pinnedRevision?: string) {
  const bundle = await localKitBundle(catalogId, palette);
  const baseRevision = pinnedRevision ?? (await shelf.getRevision({ projectId })).revision;
  const folder = 'assets/props/' + bundle.folder;
  const puts = [];
  for (const [name, body] of bundle.contents) {
    const path = folder + '/' + name;
    try {
      const file = await shelf.read({ projectId, path, revision: baseRevision, range: 'bytes=0-' + body.length });
      verifyShelfRevision(baseRevision, file.revision ?? '');
      if (file.status !== 'ok' || !body.equals(file.body)) {
        throw Object.assign(new Error('An imported prop file has been edited in this game.'), { status: 409 });
      }
    } catch (error) {
      if ((error as { code?: string }).code !== 'not_found') throw error;
      puts.push({ path, body });
    }
  }
  let revision = baseRevision;
  if (puts.length) {
    const requestId = 'og-prop:' + createHash('sha256').update(JSON.stringify([projectId, baseRevision, folder])).digest('hex');
    revision = (await shelf.commit({ projectId, requestId, baseRevision, puts })).revision;
  }
  return { path: folder + '/' + bundle.name, provenancePath: folder + '/provenance.json', revision,
    semanticSlots: bundle.semanticSlots, movableNodes: bundle.movableNodes };
}
