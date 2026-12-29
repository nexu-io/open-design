import { readPlanPerks } from './plan-perks.ts';
import { pricingClient } from './pricing-client.ts';
import {
  buildFallbackPricingConfig,
  desktopPricingResourceSchema,
  parseSharedPricingCheckoutMode,
  parseSharedPricingRepeatTiers,
  PRISM_SHARED_PRICING_RESOURCE_ID,
  resolvePricingPrismEnv,
  toPrismPricingLocale,
  type DesktopPricingResourceContent,
  type OpenTvPricingCmsConfig,
  type PricingCheckoutMode,
  type PricingPrismEnv,
} from '../../../packages/opentv-shared/prism-pricing.ts';
import { goPricingWithMeta } from './go-pricing.ts';

const CONFIG_CACHE_TTL_MS = 5 * 60_000;
const CONFIG_ERROR_BACKOFF_MS = 60_000;

interface ConfigCacheEntry {
  fetchedAt: number;
  expires: number;
  config: OpenTvPricingCmsConfig;
}

interface LastKnownSharedLocale {
  checkoutMode: PricingCheckoutMode;
  repeatTiers?: OpenTvPricingCmsConfig['repeatTiers'];
  planPerks?: OpenTvPricingCmsConfig['planPerks'];
  membershipResourceId?: string;
  sharedPricingVersion?: string | null;
  sharedPricingSchemaVersion?: number | null;
}

interface LastKnownDesktop {
  data: DesktopPricingResourceContent;
  version?: string | null;
}

interface LastKnownModels {
  modelMicrosBySlug: Record<string, number>;
  modelsCatalogVersion?: string | null;
}

const configCaches = new Map<string, ConfigCacheEntry>();
const pendingConfigs = new Map<string, Promise<OpenTvPricingCmsConfig>>();
const keyGenerations = new Map<string, number>();
const lastKnownSharedByEnv = new Map<string, PricingCheckoutMode>();
const lastKnownSharedByLocale = new Map<string, LastKnownSharedLocale>();
const lastKnownDesktopByKey = new Map<string, LastKnownDesktop>();
const lastKnownModelsByEnv = new Map<string, LastKnownModels>();
let resetGeneration = 0;

export function resetPricingCmsCache(): void {
  resetGeneration += 1;
  configCaches.clear();
  pendingConfigs.clear();
  keyGenerations.clear();
  lastKnownSharedByEnv.clear();
  lastKnownSharedByLocale.clear();
  lastKnownDesktopByKey.clear();
  lastKnownModelsByEnv.clear();
}

function applyDesktopOverrides(
  config: OpenTvPricingCmsConfig,
  d: DesktopPricingResourceContent,
  version?: string | null,
): void {
  if (d.membershipResourceId) config.membershipResourceId = d.membershipResourceId;
  if (version !== undefined) config.meta.desktopPricingVersion = version;
  if (d.checkoutMode) config.checkoutMode = d.checkoutMode;
  if (d.presetsUsd?.length) config.presetsUsd = [...d.presetsUsd];
  if (d.minCustomUsd !== undefined) config.minCustomUsd = d.minCustomUsd;
  if (d.largeAmountThresholdUsd !== undefined) {
    config.largeAmountThresholdUsd = d.largeAmountThresholdUsd;
  }
  if (d.firstTopUpBonusPercent !== undefined) {
    config.firstTopUpBonusPercent = d.firstTopUpBonusPercent;
  }
  if (d.salesContactEmail) config.salesContactEmail = d.salesContactEmail;
  if (d.featuredModels?.length) config.featuredRates = d.featuredModels;
  if (d.copy && Object.keys(d.copy).length > 0) config.copyOverrides = { ...d.copy };
}

export interface GetOpenTvPricingConfigOptions {
  onFailure?: (error: unknown) => void;
  locale?: string;
  environment?: PricingPrismEnv;
  forceRefresh?: boolean;
  maxAgeMs?: number;
  sharedPricingResourceId?: string;
  desktopPricingResourceId?: string;
  modelsResourceId?: string;
}

/**
 * Load desktop Pricing display configuration from Prism CMS with strict environment
 * isolation (production never falls back to dev) and offline bundled defaults.
 *
 * Sources merged in priority order:
 * 1. Bundled defaults (safe offline fallback).
 * 2. Read-only shared `pricing` resource (`campaign.topup.tiers`, v5/v6 dual-compatible).
 * 3. `corouterModels` resource (structured per-image reference micros).
 * 4. Optional dedicated `opentv-pricing` resource (`OPENTV_PRISM_PRICING_RESOURCE_ID`)
 *    for desktop-specific presets, featured models, and localized UI copy.
 */
export async function getOpenTvPricingConfig(
  options?: GetOpenTvPricingConfigOptions,
): Promise<OpenTvPricingCmsConfig> {
  const environment = options?.environment ?? resolvePricingPrismEnv();
  const prismLocale = toPrismPricingLocale(options?.locale);
  const sharedPricingResourceId =
    options?.sharedPricingResourceId?.trim() || PRISM_SHARED_PRICING_RESOURCE_ID;
  const desktopPricingResourceId =
    options?.desktopPricingResourceId?.trim() ||
    process.env.OPENTV_PRISM_PRICING_RESOURCE_ID?.trim() ||
    '';
  const modelsResourceId = options?.modelsResourceId?.trim() || undefined;

  if (environment === 'off') {
    return buildFallbackPricingConfig('off', prismLocale);
  }

  const cacheKey = `${environment}:${prismLocale}:${sharedPricingResourceId}:${desktopPricingResourceId}:${modelsResourceId ?? ''}`;
  const cached = configCaches.get(cacheKey);
  const now = Date.now();
  const withinMaxAge = Boolean(cached && (options?.maxAgeMs === undefined || now - cached.fetchedAt < options.maxAgeMs));
  if (!options?.forceRefresh && cached && cached.expires > now && withinMaxAge) {
    return cached.config;
  }

  const bypassCache = Boolean(options?.forceRefresh || (cached && !withinMaxAge));
  const inflightKey = bypassCache ? `${cacheKey}:refresh` : cacheKey;
  const inflight = pendingConfigs.get(inflightKey);
  if (inflight) return inflight;

  if (bypassCache) keyGenerations.set(cacheKey, (keyGenerations.get(cacheKey) ?? 0) + 1);
  const startResetGen = resetGeneration;
  const startKeyGen = keyGenerations.get(cacheKey) ?? 0;
  const client = pricingClient(environment);

  const promise = (async (): Promise<OpenTvPricingCmsConfig> => {
    const config = buildFallbackPricingConfig(environment, prismLocale);
    const sharedEnvKey = `${environment}:${sharedPricingResourceId}`;
    const sharedLocaleKey = `${environment}:${prismLocale}:${sharedPricingResourceId}`;
    const desktopKey = `${environment}:${prismLocale}:${desktopPricingResourceId}`;
    const modelsEnvKey = `${environment}:${modelsResourceId ?? ''}`;
    const isLatestGeneration = () =>
      startResetGen === resetGeneration && startKeyGen === (keyGenerations.get(cacheKey) ?? 0);
    let anyPrismHit = false;
    let partialFailure = false;

    const readResource = async <T>(
      resourceId: string,
      locale: string,
      parse: (raw: unknown) => T,
    ) => {
      try {
        return await client.resource(resourceId, { locale, parse });
      } catch (error) {
        options?.onFailure?.(error);
        // fail-open: fall back to bundled defaults or other Prism sources when one resource is unavailable.
        return null;
      }
    };

    const [sharedResult, modelsSnapshot, desktopResult] = await Promise.all([
      readResource(sharedPricingResourceId, prismLocale, (raw) => raw),
      goPricingWithMeta({ environment, resourceId: modelsResourceId }).catch(error => {
        options?.onFailure?.(error);
        // fail-open: retain bundled image micros when the remote models catalog is unreachable.
        return null;
      }),
      desktopPricingResourceId
        ? readResource(desktopPricingResourceId, prismLocale, (raw) =>
            desktopPricingResourceSchema.parse(raw),
          )
        : Promise.resolve(null),
    ]);

    if (sharedResult) {
      anyPrismHit = true;
      const planPerks = readPlanPerks(sharedResult.data);
      config.planPerks = planPerks;
      const pointer = desktopPricingResourceSchema.pick({ membershipResourceId: true }).safeParse(sharedResult.data);
      const membershipResourceId = pointer.data?.membershipResourceId;
      if (membershipResourceId) config.membershipResourceId = membershipResourceId;
      config.meta.sharedPricingVersion = sharedResult.meta.version;
      config.meta.sharedPricingSchemaVersion = sharedResult.meta.schemaVersion;
      const sharedCheckoutMode: PricingCheckoutMode = parseSharedPricingCheckoutMode(sharedResult.data) ?? 'direct';
      config.checkoutMode = sharedCheckoutMode;
      const repeatTiers = parseSharedPricingRepeatTiers(sharedResult.data);
      if (repeatTiers?.length) {
        config.repeatTiers = repeatTiers;
      }
      if (isLatestGeneration()) {
        lastKnownSharedByEnv.set(sharedEnvKey, sharedCheckoutMode);
        lastKnownSharedByLocale.set(sharedLocaleKey, {
          checkoutMode: sharedCheckoutMode,
          ...(repeatTiers?.length ? { repeatTiers: repeatTiers.map(tier => ({ ...tier })) } : {}),
          ...(planPerks ? { planPerks } : {}),
          ...(membershipResourceId ? { membershipResourceId } : {}),
          sharedPricingVersion: sharedResult.meta.version,
          sharedPricingSchemaVersion: sharedResult.meta.schemaVersion,
        });
      }
    } else {
      partialFailure = true;
      const prevLocale = lastKnownSharedByLocale.get(sharedLocaleKey);
      const prevEnvMode = lastKnownSharedByEnv.get(sharedEnvKey);
      if (prevLocale) {
        config.checkoutMode = prevLocale.checkoutMode;
        if (prevLocale.repeatTiers?.length) config.repeatTiers = prevLocale.repeatTiers.map(tier => ({ ...tier }));
        if (prevLocale.planPerks) config.planPerks = prevLocale.planPerks;
        if (prevLocale.membershipResourceId) config.membershipResourceId = prevLocale.membershipResourceId;
        if (prevLocale.sharedPricingVersion !== undefined) config.meta.sharedPricingVersion = prevLocale.sharedPricingVersion;
        if (prevLocale.sharedPricingSchemaVersion !== undefined) config.meta.sharedPricingSchemaVersion = prevLocale.sharedPricingSchemaVersion;
      } else if (prevEnvMode) {
        config.checkoutMode = prevEnvMode;
      } else if (cached?.config) {
        config.checkoutMode = cached.config.checkoutMode;
        if (cached.config.repeatTiers.length) config.repeatTiers = cached.config.repeatTiers.map(tier => ({ ...tier }));
        if (cached.config.planPerks) config.planPerks = cached.config.planPerks;
        if (cached.config.membershipResourceId) config.membershipResourceId = cached.config.membershipResourceId;
        if (cached.config.meta.sharedPricingVersion !== undefined) config.meta.sharedPricingVersion = cached.config.meta.sharedPricingVersion;
        if (cached.config.meta.sharedPricingSchemaVersion !== undefined) config.meta.sharedPricingSchemaVersion = cached.config.meta.sharedPricingSchemaVersion;
      }
    }

    if (modelsSnapshot?.source === 'prism') {
      anyPrismHit = true;
      config.meta.modelsCatalogVersion = modelsSnapshot.version;
      config.modelMicrosBySlug = { ...modelsSnapshot.imageMicrosBySlug };
      if (isLatestGeneration()) {
        lastKnownModelsByEnv.set(modelsEnvKey, {
          modelMicrosBySlug: { ...modelsSnapshot.imageMicrosBySlug },
          modelsCatalogVersion: modelsSnapshot.version,
        });
      }
    } else {
      partialFailure = true;
      const prevModels = lastKnownModelsByEnv.get(modelsEnvKey);
      if (prevModels) {
        config.modelMicrosBySlug = { ...prevModels.modelMicrosBySlug };
        if (prevModels.modelsCatalogVersion !== undefined) config.meta.modelsCatalogVersion = prevModels.modelsCatalogVersion;
      } else if (cached?.config) {
        config.modelMicrosBySlug = { ...cached.config.modelMicrosBySlug };
        if (cached.config.meta.modelsCatalogVersion !== undefined) config.meta.modelsCatalogVersion = cached.config.meta.modelsCatalogVersion;
      }
    }

    if (desktopResult) {
      anyPrismHit = true;
      applyDesktopOverrides(config, desktopResult.data, desktopResult.meta.version);
      if (isLatestGeneration()) {
        lastKnownDesktopByKey.set(desktopKey, {
          data: desktopResult.data,
          version: desktopResult.meta.version,
        });
      }
    } else if (desktopPricingResourceId) {
      partialFailure = true;
      const prevDesktop = lastKnownDesktopByKey.get(desktopKey);
      if (prevDesktop) {
        applyDesktopOverrides(config, prevDesktop.data, prevDesktop.version);
      }
    }

    if (anyPrismHit) {
      config.source = 'prism';
      const fetchedAt = Date.now();
      const ttlMs = partialFailure ? CONFIG_ERROR_BACKOFF_MS : CONFIG_CACHE_TTL_MS;
      if (isLatestGeneration()) {
        configCaches.set(cacheKey, { config, fetchedAt, expires: fetchedAt + ttlMs });
      }
      return config;
    }

    const fallback = cached?.config ?? config;
    const fetchedAt = Date.now();
    if (isLatestGeneration()) {
      configCaches.set(cacheKey, { config: fallback, fetchedAt, expires: fetchedAt + CONFIG_ERROR_BACKOFF_MS });
    }
    return fallback;
  })().finally(() => {
    if (pendingConfigs.get(inflightKey) === promise) {
      pendingConfigs.delete(inflightKey);
    }
  });

  pendingConfigs.set(inflightKey, promise);
  return promise;
}
