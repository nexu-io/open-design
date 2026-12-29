import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ToolInputError } from '../shared/tool-input-error.ts';
import { applyPropPalette } from './game-prop-palette.ts';

const root = new URL('../templates/game-kits/props/', import.meta.url);
export const kitId = /^opengame-kits:[a-z0-9_-]+\/[a-z0-9_-]+$/;
interface Prop {
  id: string;
  name: string;
  title: string;
  description: string;
  license: string;
  featured: boolean;
  tags: string[];
  movableNodes: string[];
  materialSlots: string[];
  params: { name: string; default: number | string; range?: string; label?: string }[];
}

let manifest: Promise<Prop[]> | undefined;
function kits() {
  return manifest ??= readFile(new URL('manifest.json', root), 'utf8')
    .then(raw => JSON.parse(raw).assets as Prop[])
    .catch(error => { manifest = undefined; throw error; });
}

export async function matchBuiltInKits(query: string) {
  const entries = await kits();
  const all = /^(?:opengame[-_ ]?kits?|built-?in(?:\s+kits?)?|kits?|white-?box)$/i.test(query);
  const tokens = query.toLowerCase().split(/\s+/);
  return entries.filter(entry => {
    if (!query) return entry.featured;
    if (all) return true;
    const text = [entry.id, entry.title, entry.description, ...entry.tags, ...entry.movableNodes].join(' ').toLowerCase();
    return tokens.every(token => text.includes(token));
  }).map(entry => ({
    id: 'opengame-kits:' + entry.id, title: entry.title, provider: 'opengame-kits', author: 'OpenGame Kits',
    thumbnailUrl: '/motion-api/model-catalog/kit-preview/' + entry.id + '.png', license: entry.license,
    downloadable: true, dimension: '3d' as const, kind: 'model' as const,
    semanticSlots: entry.materialSlots, movableNodes: entry.movableNodes,
  }));
}

export async function searchGameProps(query: unknown = '') {
  if (typeof query !== 'string' || query.length > 200) {
    throw new ToolInputError('Supply a search query of up to 200 characters', 'query', 'invalid_format');
  }
  return { models: await matchBuiltInKits(query.trim() || 'opengame-kits') };
}

export async function readBuiltInKitPreview(category: string, name: string) {
  const id = category + '/' + name;
  if (!kitId.test('opengame-kits:' + id) || !(await kits()).some(entry => entry.id === id)) return null;
  return readFile(new URL('previews/' + id + '.png', root));
}

export async function getBuiltInKitMeta(id: unknown) {
  if (typeof id !== 'string' || !kitId.test(id)) return null;
  const entry = (await kits()).find(item => item.id === id.slice('opengame-kits:'.length));
  if (!entry) return null;
  return { materialSlots: entry.materialSlots, movableNodes: entry.movableNodes, params: entry.params };
}

export async function localKitBundle(id: unknown, palette: unknown = 'original') {
  if (typeof id !== 'string' || !kitId.test(id)) throw new ToolInputError('Choose a built-in prop', 'catalogId', 'invalid_format');
  const key = id.slice('opengame-kits:'.length);
  const entry = (await kits()).find(item => item.id === key);
  if (!entry) throw new ToolInputError('Unknown built-in prop', 'catalogId', 'invalid_enum');
  const original = await readFile(new URL('glb/' + key + '.glb', root));
  const body = applyPropPalette(original, palette);
  const filename = `${entry.name}.glb`;
  const provenance = Buffer.from(JSON.stringify({
    id,
    provider: 'opengame-kits',
    author: 'OpenGame Kits',
    license: {
      name: entry.license || 'Apache-2.0',
      url: 'https://www.apache.org/licenses/LICENSE-2.0',
      commercialUse: true,
      attributionRequired: true,
    },
    palette,
    semanticSlots: entry.materialSlots ?? [],
    movableNodes: entry.movableNodes ?? [],
    params: entry.params ?? [],
    files: [{ path: filename, sizeBytes: body.length }],
  }, null, 2) + '\n');
  const hash = createHash('sha256').update(provenance).update(body).digest('hex');
  return { folder: `model-${hash.slice(0, 32)}`, name: filename, semanticSlots: entry.materialSlots ?? [], movableNodes: entry.movableNodes ?? [], contents: new Map([['provenance.json', provenance], [filename, body]]) };
}
