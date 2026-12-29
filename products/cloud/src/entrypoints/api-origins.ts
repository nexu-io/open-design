import { mergedSiteOrigins } from '../infra/merged-site.ts';
import { gameShelf } from '../../gateway/cloud/shelf/client.ts';
import type { AppConfig } from '../infra/config.ts';
import { resolveCorsAllowedOrigins } from '../infra/storage.ts';

export function resolveApiCorsAllowedOrigins(
  config: Pick<AppConfig, 'APP_PUBLIC_ORIGIN' | 'PREVIEW_PUBLIC_ORIGIN'> & Partial<Pick<AppConfig, 'APP_MERGED_SITE_ORIGIN'>>,
): string[] {
  return resolveCorsAllowedOrigins(
    config.APP_PUBLIC_ORIGIN,
    // The merged host serves the Studio under a path prefix and calls the API like the application origin does.
    [config.PREVIEW_PUBLIC_ORIGIN, ...mergedSiteOrigins(config.APP_MERGED_SITE_ORIGIN)]
      .filter((origin): origin is string => Boolean(origin)),
  );
}

export { normalizeHostForOrigin, resolveIncomingRequestHost } from '../infra/request-host.ts';

/**
 * The isolated preview origin, when it is a host of its own: project previews, game play and cloud Design Studio files
 * are served there, away from the session cookie. Null when it is unset or the app's own host.
 */
export function isolatedPreviewOrigin(config: Pick<AppConfig, 'APP_PUBLIC_ORIGIN' | 'PREVIEW_PUBLIC_ORIGIN'>): URL | null {
  const preview = config.PREVIEW_PUBLIC_ORIGIN ? new URL(config.PREVIEW_PUBLIC_ORIGIN) : null;
  return preview && preview.origin !== new URL(config.APP_PUBLIC_ORIGIN).origin ? preview : null;
}

/**
 * Whether `opengame-api` is configured to delegate Design Studio to the independent `opendesign-api` service
 * via Contract 2 (`OPENDESIGN_INTERNAL_BASE_URL` + `OPENDESIGN_SUPERAGENT_SERVICE_TOKEN`).
 */
export function externalOpenDesignConfigured(
  config: Partial<Pick<AppConfig, 'OPENDESIGN_INTERNAL_BASE_URL' | 'OPENDESIGN_SUPERAGENT_SERVICE_TOKEN'>>,
): boolean {
  return Boolean(config.OPENDESIGN_INTERNAL_BASE_URL && config.OPENDESIGN_SUPERAGENT_SERVICE_TOKEN);
}

export function externalOpenTvConfigured(
  config: Partial<Pick<AppConfig, 'OPENTV_INTERNAL_BASE_URL' | 'OPENTV_SUPERAGENT_SERVICE_TOKEN'>>,
): boolean {
  return Boolean(config.OPENTV_INTERNAL_BASE_URL && config.OPENTV_SUPERAGENT_SERVICE_TOKEN);
}

export function computeEnabledCloudFeatures(
  config: Partial<
    Pick<
      AppConfig,
      | 'OPENDESIGN_INTERNAL_BASE_URL'
      | 'OPENDESIGN_SUPERAGENT_SERVICE_TOKEN'
      | 'OPENTV_INTERNAL_BASE_URL'
      | 'OPENTV_SUPERAGENT_SERVICE_TOKEN'
      | 'WORKFLOW_APPS_STANDALONE_ENABLED'
    >
  >,
  options: { readonly designStudioEnabled: boolean; readonly localAgentEnabled?: boolean },
): string {
  return [
    'gameStudio',
    ...(options.localAgentEnabled ? ['localAgentV1'] : []),
    ...(options.designStudioEnabled ? ['designStudio'] : []),
    ...(externalOpenDesignConfigured(config) ? ['opendesignCloud'] : []),
    ...(externalOpenTvConfigured(config) ? ['opentvCloud'] : []),
    ...(config.WORKFLOW_APPS_STANDALONE_ENABLED ? ['workflowAppsStandalone'] : []),
  ].join(',');
}

/**
 * Whether the cloud serves Design Studio (OPEND-6489): either via the independent `opendesign-api` service
 * (Contract 2), or via legacy in-repo Shelf + PostgreSQL + isolated preview origin.
 */
export function cloudDesignStudioEnabled(
  config: Pick<AppConfig, 'APP_PUBLIC_ORIGIN' | 'PREVIEW_PUBLIC_ORIGIN'> &
    Partial<Pick<AppConfig, 'OPENDESIGN_INTERNAL_BASE_URL' | 'OPENDESIGN_SUPERAGENT_SERVICE_TOKEN'>>,
  hasDb: boolean,
): boolean {
  if (externalOpenDesignConfigured(config)) return true;
  return hasDb && Boolean(gameShelf()) && Boolean(isolatedPreviewOrigin(config));
}
