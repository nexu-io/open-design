/**
 * Route slugs for the editorial model hubs. Kept free of hub media imports so URL
 * parsing never pulls the showcase catalogs (`modelHubs.ts`) into the shell chunk;
 * `modelHubRoutes.test.ts` keeps this list in sync with `modelHubs`.
 */
export const modelHubRouteIds = ['nano-banana-3', 'happywan', 'seedance-2-5', 'gpt-image-2-6', 'fable-5-2', 'gemini-4', 'seedance-2-6'] as const;
export type ModelHubRouteId = typeof modelHubRouteIds[number];

/** Category words people type or share (`/model-hub/image`) mapped to the hub that covers them. */
export const modelHubCategoryRoutes: Readonly<Record<string, ModelHubRouteId>> = {
  image: 'gpt-image-2-6',
  video: 'seedance-2-5',
  game: 'fable-5-2',
};

/** Resolves a `/model-hub/:id` segment or `?hub=` value to a hub id; `null` when nothing matches. */
export function resolveModelHubRoute(raw: string | null | undefined): ModelHubRouteId | null {
  const value = raw?.trim().toLowerCase();
  if (!value) return null;
  return modelHubRouteIds.find(id => id === value)
    ?? (Object.hasOwn(modelHubCategoryRoutes, value) ? modelHubCategoryRoutes[value]! : null);
}
