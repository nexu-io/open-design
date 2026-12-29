import { gameResourceUrl, getGameFetch } from '../../gameHostBoundary/api';
import { gameExportDownload } from '../../../../shared/game-export-download';
import type { GamePackageCheck, GamePackageResult } from './gamePackage';

function standaloneDownload(href: string, path: string) {
  const url = new URL(href, location.origin);
  if (url.origin !== location.origin || url.pathname !== path) throw new Error('Invalid game download URL');
  return { url, init: { cache: 'no-store', redirect: 'error' } as const };
}

/** Build from one authorized source revision and download the package validated by the server. */
export async function fetchHostedChannelPackage(path: string, params: URLSearchParams): Promise<GamePackageResult> {
  params.set('report', '1');
  const base = gameResourceUrl(path);
  const fetchImpl = getGameFetch()!;
  const response = await fetchImpl(base + '?' + params, { cache: 'no-store', redirect: 'error' });
  if (!response.ok) throw new Error('Channel export failed (' + response.status + ')');
  const report = await response.json() as {
    fileName: string; bytes: number; limitBytes?: number; downloadUrl: string; downloadProof: string;
    checks: Array<{ label: string; detail: string; tone: GamePackageCheck['tone'] }>;
  };
  const download = base === path ? standaloneDownload(report.downloadUrl, path) : gameExportDownload.request(report, location.origin);
  const result = await fetchImpl(download.url.href, download.init);
  if (!result.ok) throw new Error('Game download failed (' + result.status + ')');
  return { fileName: report.fileName, bytes: report.bytes, limitBytes: report.limitBytes, blob: await result.blob(),
    checks: report.checks.map(check => ({ label: check.label, value: check.detail, tone: check.tone })) };
}
