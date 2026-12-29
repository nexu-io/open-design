import { useMemo } from 'react';
import { resumableJob, settledCloudAudio, type GenerationJob, type Modality } from '../../../shared/gateway';
import type { AssetKind, useAssetBrowser } from './AssetBrowser';
import { externalBalanceCards, hasSavedGeneration, isExternalBalanceFailure, matchesGenerationQuery } from './assetTasks';

export function useGenerationPlaceholders(
  jobs: GenerationJob[], studioModality: Modality | undefined, kind: AssetKind,
  sessionJobIds: string[], dismissedJobIds: Set<string>, browser: ReturnType<typeof useAssetBrowser>,
) {
  const savedVersions = useMemo(() => {
    const keys = new Set<string>();
    for (const asset of browser.data?.assets ?? []) {
      keys.add(`${asset.id}/${asset.currentVersionId}`);
    }
    return keys;
  }, [browser.data?.assets]);
  const placeholderJobs = useMemo(() => {
    if (studioModality === 'audio' || (!studioModality && kind === 'trash')) return [];
    const sessionSet = new Set(sessionJobIds);
    const balanceCards = externalBalanceCards(jobs, sessionSet);
    const keepCompletedInPlace = studioModality === 'image' || studioModality === 'video';
    return jobs.filter(job => {
      if (dismissedJobIds.has(job.id)) return false;
      if (studioModality ? job.modality !== studioModality : (kind !== 'all' && job.modality !== kind)) return false;
      if (hasSavedGeneration(job)) {
        return keepCompletedInPlace && sessionSet.has(job.id) && job.libraryAssets.some(output => savedVersions.has(`${output.assetId}/${output.versionId}`));
      }
      if (browser.source === 'upload' || !matchesGenerationQuery(job, browser.query)) return false;
      if (job.state === 'queued' || job.state === 'running') return true;
      if (isExternalBalanceFailure(job)) return balanceCards.has(job.id);
      if (job.savePending || resumableJob(job) || settledCloudAudio(job)) return true;
      return sessionSet.has(job.id);
    }).sort((a, b) => {
      const aWorking = a.state === 'queued' || a.state === 'running';
      const bWorking = b.state === 'queued' || b.state === 'running';
      if (aWorking !== bWorking) return aWorking ? -1 : 1;
      return b.createdAt - a.createdAt;
    });
  }, [jobs, studioModality, kind, sessionJobIds, dismissedJobIds, savedVersions, browser.query, browser.source]);
  const activePlaceholderCount = useMemo(
    () => placeholderJobs.filter(job => job.state === 'queued' || job.state === 'running').length,
    [placeholderJobs],
  );
  return { placeholderJobs, activePlaceholderCount };
}
