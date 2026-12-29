// Preset Like and reaction counts for Community posts (product rule agreed with engineering, 2026-12-02): every post
// shows a starting count, and readers' real likes and reactions are added on top. Shared by the Studio server, which
// returns preset + recorded totals, and by Studio, which shows the same numbers before the server answers.
//
// A post's preset is, in order: `presetLikes` / `presetReactions` set on the item by operations; the likes its original
// post really received; otherwise a stable generated count (200–3,000 likes scaled by the original's engagement, and
// reactions totalling about a tenth of the likes). Same post, same numbers, on every machine.
//
// Presets are display numbers: never a ranking signal, never quoted as engagement. Reports use the recorded counts.

export const COMMUNITY_REACTION_IDS = ['love', 'unicorn', 'mindblown', 'hands', 'fire', 'money'] as const;
export type CommunityPresetReactionId = typeof COMMUNITY_REACTION_IDS[number];

export type CommunityPresetItem = {
  id: string;
  engagement?: { likes?: number | null; views?: number | null; comments?: number | null } | null;
  /** Set by operations to fix a post's starting Like count. */
  presetLikes?: number | null;
  /** Set by operations to fix a post's starting reaction counts. */
  presetReactions?: Partial<Record<string, number>> | null;
};

function hashOf(key: string): number {
  let hash = 2166136261;
  for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return hash;
}

/** Heat of the original post: comments ×30, likes ×10, views ÷100. */
export function communityPresetHeat(item: CommunityPresetItem): number {
  const e = item.engagement;
  if (!e) return 0;
  return (e.comments ?? 0) * 30 + (e.likes ?? 0) * 10 + Math.round((e.views ?? 0) / 100);
}

/** The generated Like count: 200–3,000, scaled by the original post's heat. */
export function communityGeneratedLikes(item: CommunityPresetItem): number {
  const jitter = (hashOf(item.id) % 1000) / 1000;
  const heat = Math.min(1, Math.log10(1 + communityPresetHeat(item)) / 5);
  return Math.round(200 + (300 + 2500 * heat) * (0.55 + 0.45 * jitter));
}

const count = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** The Like count a post starts with. */
export function communityPresetLikes(item: CommunityPresetItem): number {
  if (count(item.presetLikes)) return Math.round(item.presetLikes);
  const likes = item.engagement?.likes;
  if (typeof likes === 'number' && likes > 0) return likes;
  return communityGeneratedLikes(item);
}

/** The reaction counts a post starts with (zero counts left out). */
export function communityPresetReactions(item: CommunityPresetItem): Partial<Record<CommunityPresetReactionId, number>> {
  const out: Partial<Record<CommunityPresetReactionId, number>> = {};
  if (item.presetReactions && typeof item.presetReactions === 'object') {
    for (const id of COMMUNITY_REACTION_IDS) {
      const value = item.presetReactions[id];
      if (count(value) && value > 0) out[id] = Math.round(value);
    }
    return out;
  }
  const likes = communityPresetLikes(item);
  const total = Math.max(1, Math.round((likes / 10) * (0.6 + 0.8 * ((hashOf(item.id) % 1000) / 1000))));
  const weights = COMMUNITY_REACTION_IDS.map(id => 1 + (hashOf(`${item.id}:${id}`) % 9));
  const sum = weights.reduce((a, b) => a + b, 0);
  const counts = weights.map(weight => Math.floor((total * weight) / sum));
  counts[weights.indexOf(Math.max(...weights))] += total - counts.reduce((a, b) => a + b, 0);
  COMMUNITY_REACTION_IDS.forEach((id, index) => { if (counts[index] > 0) out[id] = counts[index]; });
  return out;
}
