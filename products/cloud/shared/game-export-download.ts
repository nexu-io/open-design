const gameExportHeader = 'x-game-export-proof';
const gameExportPrefix = 'game-export-staging/';
const gameExportLifetimeSec = 60;

interface GameExportTicket {
  downloadUrl: string;
  downloadProof: string;
}

// A copied URL must not work without the separate, signed header from the owner's report.
function gameExportRequest(ticket: GameExportTicket, origin: string) {
  const url = new URL(ticket.downloadUrl);
  const signed = url.searchParams.get('X-Amz-SignedHeaders')?.split(';');
  const expires = Number(url.searchParams.get('X-Amz-Expires'));
  if (url.protocol !== 'https:' || url.origin === origin || url.username || url.password || url.hash
    || !url.pathname.includes('/' + gameExportPrefix) || !signed?.includes(gameExportHeader)
    || !url.searchParams.get('X-Amz-Signature') || !(expires > 0 && expires <= gameExportLifetimeSec)
    || typeof ticket.downloadProof !== 'string' || !/^[a-f0-9]{64}$/.test(ticket.downloadProof)) {
    throw new Error('Invalid Game export ticket');
  }
  const init: RequestInit = {
    method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error',
    referrerPolicy: 'no-referrer', headers: { [gameExportHeader]: ticket.downloadProof },
  };
  return { url, init };
}

export const gameExportDownload = {
  header: gameExportHeader,
  prefix: gameExportPrefix,
  lifetimeSec: gameExportLifetimeSec,
  request: gameExportRequest,
} as const;
