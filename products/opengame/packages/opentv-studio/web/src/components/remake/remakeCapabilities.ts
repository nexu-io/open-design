/**
 * Pure SSOT state resolver + per-scope-generation cache for Remake / AdaptStudio capabilities.
 *
 * Prevents transient "direct URL only" red warnings and tab-label flicker during the
 * `/api/opentv/remake/capabilities` loading window (OPEND-8516).
 */

export interface RemakeCapabilityResolution {
  readonly generation: number;
  readonly platformImport: boolean;
}

export interface RemakeCapabilitiesViewState {
  /** True while cloud capabilities are still loading for the current scope generation. */
  readonly loading: boolean;
  /** True once cloud capabilities confirmed platform link import support. */
  readonly platform: boolean;
  /** Link validation mode: neutral/platform-capable while loading to prevent false-negative flashes. */
  readonly validationMode: 'local' | 'platform' | 'direct';
  /** True only after capabilities definitively settled without platform import support. */
  readonly directOnlyConfirmed: boolean;
}

const capabilityCacheByGeneration = new Map<number, boolean>();

export function getCachedRemakePlatformImport(generation: number | null | undefined): RemakeCapabilityResolution | null {
  if (typeof generation !== 'number') return null;
  const cached = capabilityCacheByGeneration.get(generation);
  return cached === undefined ? null : { generation, platformImport: cached };
}

export function cacheRemakePlatformImport(generation: number, platformImport: boolean): RemakeCapabilityResolution {
  if (capabilityCacheByGeneration.size >= 16) {
    const oldest = capabilityCacheByGeneration.keys().next().value;
    if (oldest !== undefined) capabilityCacheByGeneration.delete(oldest);
  }
  capabilityCacheByGeneration.set(generation, platformImport);
  return { generation, platformImport };
}

export function clearRemakePlatformImportCache(): void {
  capabilityCacheByGeneration.clear();
}

export function resolveRemakeCapabilitiesState(input: {
  readonly scrape: boolean;
  readonly cloudGeneration: number | null;
  readonly resolved: RemakeCapabilityResolution | null;
}): RemakeCapabilitiesViewState {
  if (input.scrape) {
    return {
      loading: false,
      platform: false,
      validationMode: 'local',
      directOnlyConfirmed: false,
    };
  }
  if (input.cloudGeneration === null) {
    return {
      loading: false,
      platform: false,
      validationMode: 'direct',
      directOnlyConfirmed: true,
    };
  }
  const settled = input.resolved?.generation === input.cloudGeneration;
  if (!settled) {
    return {
      loading: true,
      platform: false,
      validationMode: 'platform',
      directOnlyConfirmed: false,
    };
  }
  const platform = input.resolved.platformImport === true;
  return {
    loading: false,
    platform,
    validationMode: platform ? 'platform' : 'direct',
    directOnlyConfirmed: !platform,
  };
}
