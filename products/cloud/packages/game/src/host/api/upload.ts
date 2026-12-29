import { shellFetch } from '@opendesignai/shell-sdk';

// Adapt the existing Super Agent file request only at the mounted transport boundary.
// Keep the same cancellation scope across signing, object storage and confirmation.
export async function uploadChatFile(send: typeof fetch, target: URL, file: Blob, headers: Headers, signal: AbortSignal) {
  const draftHeaders: Record<string, string> = {};
  for (const name of ['x-studio-draft-state', 'x-studio-draft-user-id', 'x-studio-draft-workspace-id']) {
    const value = headers.get(name);
    if (value !== null) draftHeaders[name] = value;
  }
  const options = { method: 'POST', mode: 'same-origin', redirect: 'error', signal, headers: draftHeaders } as const;
  const ticket = await send(new URL(target.pathname + '/tickets', target), {
    ...options,
    headers: { ...draftHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: decodeURIComponent(headers.get('X-File-Name') ?? ''),
      relativePath: decodeURIComponent(headers.get('X-File-Path') ?? ''),
      chatId: headers.get('X-Super-Agent-Chat-Id') ?? undefined,
      mimeType: headers.get('Content-Type') || 'application/octet-stream',
      sizeBytes: file.size,
    }),
  });
  if (!ticket.ok) return ticket;
  const { uploadId, uploadUrl } = await ticket.json();
  signal.throwIfAborted();
  const url = new URL(uploadUrl);
  if (typeof uploadId !== 'string' || !/^[a-f0-9-]{36}$/i.test(uploadId)
    || url.protocol !== 'https:' || url.origin === target.origin || url.username || url.password || url.hash) {
    throw new Error('Invalid Game upload ticket');
  }
  const result = await shellFetch(url, {
    method: 'PUT', body: file, mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/octet-stream' }, redirect: 'error', signal,
  });
  signal.throwIfAborted();
  if (!result.ok) throw new Error('Game upload failed (HTTP ' + result.status + ')');
  return send(new URL(target.pathname + '/' + uploadId + '/confirm', target), options);
}
