/**
 * Deterministic editorial silk-mesh palette & optical glyph resolver for default
 * user avatars across OpenDesign Cloud (Studio, OpenTV, Design Studio).
 *
 * Pure data & math (no DOM / React dependencies) so every package renders the
 * exact same silk-mesh orb and optically centered initial for a given user.
 *
 * Jewel-toned analogous stops are contrast-calibrated (>= 4.5:1 for white ink in
 * the center glyph zone) across both Dark (#141516) and Paper Light (#ffffff).
 */
export type UserAvatarTone = 'self' | 'peer';

/** Exact Desktop Client personal avatar gradient (`entry-layout.css:6495`). */
export const USER_AVATAR_SELF_GRADIENT = {
  name: 'client-brand-green',
  from: '#87ea5c',
  to: '#0d5400',
} as const;

export interface UserAvatarMeshPalette {
  readonly name: string;
  readonly from: string;
  readonly mid: string;
  readonly to: string;
}

export interface UserAvatarMeshSpec {
  readonly tone: UserAvatarTone;
  readonly paletteIndex: number;
  readonly paletteName: string;
  readonly from: string;
  readonly mid: string;
  readonly to: string;
  readonly angle: number;
  readonly cx1: string;
  readonly cy1: string;
  readonly cx2: string;
  readonly cy2: string;
}

export interface UserAvatarGlyph {
  readonly text: string;
  readonly script: 'cjk' | 'latin';
}

export const USER_AVATAR_MESH_PALETTES: readonly UserAvatarMeshPalette[] = [
  { name: 'glacier-indigo',  from: '#3730a3', mid: '#6366f1', to: '#38bdf8' },
  { name: 'emerald-mist',    from: '#0f766e', mid: '#10b981', to: '#4ade80' },
  { name: 'sunset-orchid',   from: '#9d174d', mid: '#e11d74', to: '#fb923c' },
  { name: 'cobalt-sky',      from: '#1e40af', mid: '#2563eb', to: '#2dd4bf' },
  { name: 'twilight-lilac',  from: '#5b21b6', mid: '#8b5cf6', to: '#f472b6' },
  { name: 'warm-terracotta', from: '#9a3412', mid: '#ea580c', to: '#f59e0b' },
  { name: 'nordic-slate',    from: '#334155', mid: '#475569', to: '#14b8a6' },
  { name: 'deep-lagoon',     from: '#075985', mid: '#0284c7', to: '#34d399' },
] as const;

const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

type GraphemeSegmenter = new (
  locales: undefined,
  options: { granularity: 'grapheme' },
) => { segment: (input: string) => Iterable<{ segment: string }> };

function firstGrapheme(value: string): string {
  const Segmenter = (Intl as { Segmenter?: GraphemeSegmenter }).Segmenter;
  if (Segmenter) {
    for (const part of new Segmenter(undefined, { granularity: 'grapheme' }).segment(value)) {
      if (part.segment) return part.segment;
    }
  }
  return Array.from(value)[0] ?? '';
}

/** Extracts the single uppercase/CJK initial grapheme and script class for optical centering. */
export function resolveUserAvatarGlyph(label?: string | null): UserAvatarGlyph {
  const trimmed = (label ?? '').trim();
  if (!trimmed) return { text: '?', script: 'latin' };
  const raw = firstGrapheme(trimmed) || '?';
  const isCjk = CJK_RE.test(raw);
  return {
    text: isCjk ? raw : raw.toUpperCase(),
    script: isCjk ? 'cjk' : 'latin',
  };
}

/** Proportional optical font size (in px) tuned for crisp legibility across 18px–56px circles. */
export function resolveUserAvatarFontSize(size: number, script: 'cjk' | 'latin'): number {
  const cjk = script === 'cjk';
  const ratio = size <= 18
    ? (cjk ? 0.54 : 0.56)
    : size <= 20
      ? (cjk ? 0.52 : 0.54)
      : (cjk ? 0.45 : 0.46);
  return Math.round(size * ratio * 2) / 2;
}

/** Unsigned 32-bit FNV-1a hash so every platform/runtime produces identical indices. */
export function hashUserAvatarSeed(seed: string): number {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

export function resolveUserAvatarMesh(
  seed?: string | null,
  options?: { tone?: UserAvatarTone },
): UserAvatarMeshSpec {
  if (options?.tone === 'self') {
    return {
      tone: 'self',
      paletteIndex: -1,
      paletteName: USER_AVATAR_SELF_GRADIENT.name,
      from: USER_AVATAR_SELF_GRADIENT.from,
      mid: '#4a9f2e',
      to: USER_AVATAR_SELF_GRADIENT.to,
      angle: 135,
      cx1: '0%',
      cy1: '0%',
      cx2: '100%',
      cy2: '100%',
    };
  }
  const normalized = (seed ?? '').trim().toLowerCase() || 'opendesign-user';
  const hash = hashUserAvatarSeed(normalized);
  const paletteIndex = hash % USER_AVATAR_MESH_PALETTES.length;
  const palette = USER_AVATAR_MESH_PALETTES[paletteIndex] ?? USER_AVATAR_MESH_PALETTES[0]!;
  const angle = ((hash >>> 4) % 4) * 90 + 35;
  const flipX = Boolean(hash & 1);
  const flipY = Boolean(hash & 2);
  return {
    tone: 'peer',
    paletteIndex,
    paletteName: palette.name,
    from: palette.from,
    mid: palette.mid,
    to: palette.to,
    angle,
    cx1: flipX ? '8%' : '92%',
    cy1: flipY ? '10%' : '88%',
    cx2: flipX ? '90%' : '10%',
    cy2: flipY ? '90%' : '12%',
  };
}
