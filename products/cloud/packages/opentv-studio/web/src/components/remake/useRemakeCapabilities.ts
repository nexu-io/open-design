import { useEffect, useState } from 'react';
import { cloudScope, isCloudGuest } from '@/api/cloud';
import { remakeApi } from '../../api/remake';
import {
  cacheRemakePlatformImport,
  getCachedRemakePlatformImport,
  resolveRemakeCapabilitiesState,
  type RemakeCapabilityResolution,
} from './remakeCapabilities';

export function useRemakeCapabilities(scrape: boolean, enabled = true) {
  const cloudGeneration = enabled && !isCloudGuest() ? cloudScope()?.generation ?? null : null;
  const [capabilitiesResolution, setCapabilitiesResolution] = useState<RemakeCapabilityResolution | null>(
    () => getCachedRemakePlatformImport(cloudGeneration),
  );
  useEffect(() => {
    if (cloudGeneration === null || scrape) return;
    const cached = getCachedRemakePlatformImport(cloudGeneration);
    if (cached) {
      setCapabilitiesResolution(cached);
      return;
    }
    const controller = new AbortController();
    void remakeApi.platformImport(controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setCapabilitiesResolution(cacheRemakePlatformImport(cloudGeneration, result.platformImport === true));
      }
    }).catch(() => {
      if (!controller.signal.aborted) {
        // Older cloud deployments or transient errors settle cleanly without caching transient failure.
        setCapabilitiesResolution({ generation: cloudGeneration, platformImport: false });
      }
    });
    return () => controller.abort();
  }, [cloudGeneration, scrape]);
  return resolveRemakeCapabilitiesState({
    scrape,
    cloudGeneration,
    resolved: capabilitiesResolution,
  });
}
