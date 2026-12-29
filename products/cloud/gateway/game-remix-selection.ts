import { compileRemixArtwork, digest, readOptional, validAsset, type RemixFiles } from './game-remix-artwork.ts';
import { injectGameRemixStateHtml, normalizePersistedRemixState, type GameRemixPreload } from '../shared/game-remix-inject.ts';
import { partFit, type GameCustomization, type GameRemixAssetOverride, type GameRemixSpec, type GameRemixState } from '../shared/game-contract.ts';
import { markSafeClientHttpError } from '../shared/game-error.ts';

const validId = /^[a-zA-Z0-9_-]{1,80}$/;

function invalid(message: string): never {
  throw markSafeClientHttpError(new Error(message), 400);
}

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
/** A picture the Agent generated into the copy's own files (Pilot `opendesign_capability_run` / `opendesign_job_read` or legacy `generate_media` writes under `assets/`). */
const generatedImage = /^assets\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:png|webp|jpe?g)$/i;
/** Drafts the Agent drew only for the remix settings: saving moves them into remix-assets/ instead of leaving a copy. */
const remixDraft = /^assets\/remix\//;

function checkedImage(bytes: Buffer) {
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
      !bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) &&
      !(bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')) invalid('Invalid remix image format');
  return bytes;
}

function imageBytes(value: string) {
  const data = /^data:image\/(?:jpeg|png|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(value)?.[1];
  if (!data) invalid('Invalid remix image');
  // Bound the base64 text before decoding, then apply the same limit as generated files to the decoded bytes.
  if (data.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4) invalid('Remix image is larger than 4 MiB');
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > MAX_IMAGE_BYTES) invalid('Remix image is larger than 4 MiB');
  return checkedImage(bytes);
}

async function generatedImageBytes(path: string, files: RemixFiles) {
  let bytes: Buffer;
  try {
    bytes = await files.read(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as { status?: number }).status === 404) invalid('Unknown remix image ' + path);
    throw error;
  }
  if (bytes.length > MAX_IMAGE_BYTES) invalid('Remix image is larger than 4 MiB: ' + path);
  return checkedImage(bytes);
}

export function remixSelectionInput(raw: unknown): GameCustomization {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(key => !['skinId', 'params', 'images', 'themeId', 'hero', 'agentHero'].includes(key))) invalid('Invalid template customization');
  const { skinId, params, images, themeId, hero, agentHero } = raw as Record<string, unknown>;
  if (skinId !== undefined && (typeof skinId !== 'string' || !validId.test(skinId))) invalid('Invalid remix skin');
  if (themeId !== undefined && (typeof themeId !== 'string' || !/^ai-[a-zA-Z0-9_-]{1,76}$/.test(themeId))) invalid('Invalid drawn theme');
  if (hero !== undefined && typeof hero !== 'string') invalid('Invalid hero');
  if (agentHero !== undefined && typeof agentHero !== 'boolean') invalid('Invalid agent hero');
  for (const [kind, value] of Object.entries({ params, images })) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 40) invalid('Invalid remix ' + kind);
    for (const [id, item] of Object.entries(value)) {
      if (!validId.test(id) || ['__proto__', 'prototype', 'constructor'].includes(id)) invalid('Invalid remix field');
      if (kind === 'params' ? typeof item !== 'number' || !Number.isFinite(item) : typeof item !== 'string') invalid('Invalid remix value');
    }
  }
  return {
    ...(themeId ? { themeId: themeId as string } : {}),
    ...(hero ? { hero: hero as string } : {}),
    ...(agentHero === true ? { agentHero } : {}),
    ...(skinId ? { skinId: skinId as string } : {}),
    ...(params ? { params: Object.fromEntries(Object.entries(params as Record<string, number>).sort(([a], [b]) => a.localeCompare(b))) } : {}),
    ...(images ? { images: Object.fromEntries(Object.entries(images as Record<string, string>).sort(([a], [b]) => a.localeCompare(b))) } : {}),
  };
}

// The original compiler wrote this fixed, unmarked script into the copied entry.
const legacyBootstrap = /<script>\(function\(\)\{const u=new URL\(location\.href\);for\(const \[k,v\] of new URLSearchParams\("([a-zA-Z0-9_~.+%=&-]*)"\)\)if\(!u\.searchParams\.has\(k\)\)u\.searchParams\.set\(k,v\);window\.OG_REMIX_SEARCH=u\.search;try\{history\.replaceState\(history\.state,"",u\.href\)\}catch\{\}\}\)\(\);<\/script>/;
const currentBootstrap = /\n?<script data-om-remix-defaults>[\s\S]*?<\/script>/i;
const managedAssetPath = /^remix-assets\/(?:base-)?[a-f0-9]{64}\.(?:png|jpe?g|webp)$/;

export function readLegacyRemixState(html: string, spec?: GameRemixSpec): GameRemixState | undefined {
  const query = legacyBootstrap.exec(html)?.[1];
  if (!query || !spec) return undefined;
  const defaults = new URLSearchParams(query);
  const skinId = spec.skins.find(skin => skin.id === defaults.get('skin'))?.id ?? spec.skins[0]?.id ?? 'original';
  const params: Record<string, number> = {};
  for (const field of spec.params) {
    const value = Number(defaults.get(field.id));
    if (defaults.has(field.id) && Number.isFinite(value) && value >= field.min && value <= field.max) params[field.id] = value;
  }
  return { skinId, params };
}

function managedAssets(state?: GameRemixState): string[] {
  return [...new Set([state?.hero, ...Object.values(state?.assets ?? {}).map(asset => asset.src),
    ...Object.values(state?.fileOverrides ?? {}).map(file => file.original)]
    .filter((src): src is string => Boolean(src && managedAssetPath.test(src))))];
}

export function obsoleteRemixAssetPaths(previous?: GameRemixState, next?: GameRemixState): string[] {
  const kept = new Set(managedAssets(next));
  return managedAssets(previous).filter(src => !kept.has(src));
}

/**
 * Stores a picture under remix-assets/ by content: an upload (data URL) or a picture the Agent generated into the
 * copy's assets/. Template pictures and the copy's current remix pictures are referenced as they are.
 */
async function materialize(value: string, files: RemixFiles, drafts: Set<string>, retained?: string, presets: string[] = []) {
  const normalized = value.startsWith('./assets/') ? value.slice(2) : value;
  const generated = normalized !== retained && !presets.includes(normalized) && generatedImage.test(normalized);
  if (normalized.startsWith('data:') || generated) {
    const bytes = generated ? await generatedImageBytes(normalized, files) : imageBytes(normalized);
    if (generated && remixDraft.test(normalized)) drafts.add(normalized);
    const ext = bytes[0] === 0x89 ? 'png' : bytes[0] === 0xff ? 'jpg' : 'webp';
    const name = 'remix-assets/' + digest(bytes) + '.' + ext;
    if (name !== retained) await files.write(name, bytes);
    return name;
  }
  if (normalized.startsWith('/')) invalid('Remix images are paths inside the game, such as assets/remix/scene.png: ' + normalized);
  if (!validAsset.test(normalized) || !(normalized === retained || presets.includes(normalized))) invalid('Unknown remix image');
  await files.read(normalized);
  return normalized;
}

async function preloadSkin(files: RemixFiles, spec: GameRemixSpec, skin: GameRemixSpec['skins'][number]): Promise<GameRemixPreload> {
  const assetSourcePaths: Record<string, string[]> = Object.create(null);
  for (const part of spec.themeAi?.parts ?? []) {
    if (part.file && validAsset.test(part.file)) {
      assetSourcePaths[part.asset] = [part.file, 'skins/' + skin.id + '/' + part.file];
    }
  }
  const preload: GameRemixPreload = { assetSourcePaths };
  if (spec.heroAsset) {
    assetSourcePaths[spec.heroAsset] = [...(assetSourcePaths[spec.heroAsset] ?? []), ...spec.skins.flatMap(item => item.hero ? [item.hero] : [])];
    preload.heroFit = partFit(spec.themeAi?.parts.find(part => part.asset === spec.heroAsset));
  }
  if (skin !== spec.skins[0]) {
    const skinJsonPath = 'skins/' + skin.id + '/skin.json';
    const bytes = await readOptional(files, skinJsonPath);
    if (bytes && bytes.length <= 64 * 1024) {
      try {
        const parsed = JSON.parse(bytes.toString('utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          Object.assign(preload, { skinJsonPath, skinJsonText: JSON.stringify(parsed), skinCss: parsed.css });
        }
      } catch { /* A malformed optional skin manifest is left to the game to handle. */ }
    }
  }
  return preload;
}

/** Apply a complete selection to the playable entry. The template's artwork remains available for resets and Agent edits. */
export async function applyRemixSelection(
  spec: GameRemixSpec | undefined, options: GameCustomization, files: RemixFiles, previous?: GameRemixState,
): Promise<GameRemixState | undefined> {
  if (!spec) {
    if (options.skinId || options.params || options.images || options.hero || options.themeId) invalid('This template does not declare remix settings');
    return undefined;
  }
  const skin = spec.skins.find(item => item.id === (options.skinId ?? spec.skins[0]?.id));
  if (!skin || !validId.test(skin.id)) invalid('This template does not declare that skin');
  if (options.themeId && (!spec.themeAi?.enabled || skin !== spec.skins[0])) invalid('This template does not declare a drawn theme');
  const params = options.params ?? {};
  for (const [key, value] of Object.entries(params)) {
    const param = spec.params.find(item => item.id === key);
    if (!param || value < param.min || value > param.max) invalid('Invalid value for remix parameter ' + key);
  }
  const assets: Record<string, GameRemixAssetOverride> = Object.create(null);
  const drafts = new Set<string>();
  let hero = options.hero;
  for (const [name, value] of Object.entries(options.images ?? {})) {
    if (options.agentHero && name === spec.heroAsset) continue;
    // Older clients put both uploads and prebuilt heroes into the named artwork map.
    if (name === spec.heroAsset && !options.themeId) {
      hero ??= value;
      continue;
    }
    const part = spec.themeAi?.parts.find(item => item.asset === name);
    if (!part) invalid('Unknown remix artwork ' + name);
    assets[name] = { src: await materialize(value, files, drafts, previous?.assets?.[name]?.src), fit: partFit(part) };
  }
  if (hero && !spec.heroAsset) invalid('Unknown hero image');
  const heroPath = hero && !options.agentHero ? await materialize(hero, files, drafts, previous?.hero,
    spec.skins.flatMap(item => [...(item.hero ? [item.hero] : []), ...(item.heroes ?? []).map(hero => hero.src)])) : undefined;
  // Every picture is read; the drafts now live on under remix-assets/.
  if (files.remove) for (const draft of drafts) await files.remove(draft);
  let state = normalizePersistedRemixState({
    skinId: options.themeId ?? skin.id, params, hero: heroPath, heroAsset: spec.heroAsset, assets, agentHero: options.agentHero,
  }) ?? undefined;
  await compileRemixArtwork(files, spec, skin, previous, state);
  state = normalizePersistedRemixState(state) ?? undefined;
  const entry = (await files.read('index.html')).toString('utf8');
  const source = entry.replace(currentBootstrap, '').replace(legacyBootstrap, '');
  // The first skin is the template default, including manifests whose first ID is not "original".
  const runtime = state && state.skinId === spec.skins[0]?.id ? { ...state, skinId: 'original' } : state;
  const next = runtime ? injectGameRemixStateHtml(source, runtime, await preloadSkin(files, spec, skin)) : source;
  if (next !== entry) await files.write('index.html', Buffer.from(next));
  return state;
}
