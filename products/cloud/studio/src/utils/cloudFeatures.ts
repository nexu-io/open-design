import { CLOUD_P1_FEATURES, type CloudFeatureKey } from '../../../shared/cloud-features';
import { currentProductId } from '../../../shared/product-identity';
import { getCachedCloudDisklessMode, useCloudDisklessMode } from './cloudRuntime';

export { CLOUD_P1_FEATURES, type CloudFeatureKey };

let testOverrides: Partial<Record<CloudFeatureKey, boolean>> | null = null;

export function externalAgentSetupAvailable(cloudDiskless = getCachedCloudDisklessMode()): boolean {
  return !usesHostedStudioAccount(cloudDiskless);
}

export function usesHostedStudioAccount(cloudWeb: boolean): boolean {
  return cloudWeb && currentProductId() === 'opengame';
}

export function useExternalAgentSetupAvailable(): boolean {
  return externalAgentSetupAvailable(useCloudDisklessMode());
}

/** Test-only override helper; pass `null` to restore runtime defaults. */
export function setCloudFeatureOverridesForTest(
  overrides: Partial<Record<CloudFeatureKey, boolean>> | null,
): void {
  testOverrides = overrides;
}

/**
 * Features the serving cloud deployment turns on beyond the compiled defaults, read from
 * `<meta name="cloud-features" content="gameStudio,...">` injected by the cloud API.
 */
function serverEnabledCloudFeatures(): ReadonlySet<string> {
  if (typeof document === "undefined") return new Set();
  const content = document.head
    ?.querySelector('meta[name="cloud-features"]')
    ?.getAttribute("content");
  return new Set((content ?? "").split(",").map(name => name.trim()).filter(Boolean));
}

export function isCloudFeatureEnabled(
  feature: CloudFeatureKey,
  cloudDiskless = getCachedCloudDisklessMode(),
): boolean {
  if (feature === 'localAgents' && !externalAgentSetupAvailable(cloudDiskless)) return false;
  if (testOverrides && feature in testOverrides) {
    return Boolean(testOverrides[feature]);
  }
  if (!cloudDiskless) return true;
  return CLOUD_P1_FEATURES[feature] || serverEnabledCloudFeatures().has(feature);
}

export function useCloudFeatureEnabled(feature: CloudFeatureKey): boolean {
  const cloudDiskless = useCloudDisklessMode();
  return isCloudFeatureEnabled(feature, cloudDiskless);
}
