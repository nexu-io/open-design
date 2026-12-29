import { type LibraryAsset } from '../../../shared/asset-library';
import { type GenerationJob } from '../../../shared/gateway';
import { type AssetKind } from './AssetBrowser';

export function hasUnseenJobOutput(
  nextJobs: readonly GenerationJob[],
  kind: AssetKind,
  browserData: { assets: LibraryAsset[]; nextOffset: number | null } | undefined,
  options: { onlyNewerThanLoaded?: boolean } = {},
): boolean {
  if (!browserData || kind === 'trash') return false;
  const knownVersions = new Set<string>();
  let oldestLoadedAt = Number.POSITIVE_INFINITY;
  let newestLoadedAt = 0;
  for (const asset of browserData.assets) {
    for (const version of asset.versions) {
      knownVersions.add(`${asset.id}/${version.id}`);
    }
    const ts = asset.updatedAt || asset.createdAt;
    if (ts < oldestLoadedAt) oldestLoadedAt = ts;
    if (ts > newestLoadedAt) newestLoadedAt = ts;
  }
  if (options.onlyNewerThanLoaded && newestLoadedAt === 0) return false;
  for (const job of nextJobs) {
    if (kind !== 'all' && job.modality !== kind) continue;
    for (const output of job.libraryAssets ?? []) {
      if (knownVersions.has(`${output.assetId}/${output.versionId}`)) continue;
      if (options.onlyNewerThanLoaded) {
        if (job.updatedAt > newestLoadedAt) return true;
        continue;
      }
      if (browserData.nextOffset !== null && job.updatedAt < oldestLoadedAt) continue;
      return true;
    }
  }
  return false;
}
