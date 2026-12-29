/**
 * Single source of truth for canonical TV Studio canvas node types and supported
 * project aspect ratios shared across `services/opentv-api`, `src/mcp/`, and Studio hosts.
 */

export const CANONICAL_TV_NODE_TYPE_LIST = [
  'text',
  'script',
  'image',
  'video',
  'audio',
  'director',
  'editor',
  'stage3d',
] as const;

export type CanonicalTvNodeType = (typeof CANONICAL_TV_NODE_TYPE_LIST)[number];

export const CANONICAL_TV_NODE_TYPES: ReadonlySet<string> = new Set<string>(CANONICAL_TV_NODE_TYPE_LIST);

/** Project aspect ratios supported across cloud TV clients (Settings, Home, Banner, SuperAgent). */
export const TV_PROJECT_ASPECT_RATIOS = ['9:16', '16:9', '1:1', '4:3', '3:4'] as const;

export type TvProjectAspectRatio = (typeof TV_PROJECT_ASPECT_RATIOS)[number];
