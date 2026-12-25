// Retry policy adapted from nexu-io/opentv@f8ce87cc scripts/release/verify-public.ts (Apache-2.0).
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const backoff = [5000, 15000, 45000];
class Temporary extends Error {}

// Only the caller's reviewed origin is trusted. GitHub asset redirects are
// short-lived bearer URLs: never expose them (including through error causes).
export async function readBack(url, {
  maxBytes, size, sha256, timeoutMs = 180000, fetchImpl = fetch, sleep = delay,
}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 ||
      (size !== undefined && (!Number.isSafeInteger(size) || size <= 0 || size > maxBytes)) ||
      (sha256 !== undefined && !/^[a-f0-9]{64}$/.test(sha256)) ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 600000)
    throw Error('Invalid read-back bounds');
  const source = URL.parse(url);
  if (!source || source.protocol !== 'https:' || source.username || source.password || source.port ||
      (source.search && source.origin !== 'https://api.github.com') || source.hash) throw Error('Invalid public URL');
  for (let attempt = 0; ; attempt++) {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      let current = source;
      for (let redirects = 0; ; redirects++) {
        const response = await fetchImpl(current, { signal, redirect: 'manual', credentials: 'omit',
          headers: { 'Accept-Encoding': 'identity' } })
          .catch(() => { throw Error('Public request failed'); });
        const { status, headers, body } = response;
        if (status !== 200) {
          await body?.cancel();
          if (status === 404 || (status >= 500 && status < 600)) throw new Temporary('HTTP ' + status);
          if (![301, 302, 303, 307, 308].includes(status)) throw Error('Unexpected HTTP ' + status);
          const next = URL.parse(headers.get('location'));
          if (redirects >= 3 || source.origin !== 'https://github.com' || !next ||
              next.origin !== 'https://release-assets.githubusercontent.com' || next.username || next.password)
            throw Error('Untrusted redirect');
          current = next;
          continue;
        }
        // Fetch decodes compressed bodies but retains the wire Content-Length.
        const wireLength = headers.get('content-length');
        const encoding = headers.get('content-encoding')?.trim().toLowerCase() ?? 'identity';
        const length = encoding === 'identity' ? wireLength : null;
        if (!body || !['identity', 'gzip', 'deflate', 'br'].includes(encoding) ||
            (wireLength !== null && !/^\d+$/.test(wireLength)) ||
            (length !== null && Number(length) > (size ?? maxBytes))) {
          await body?.cancel();
          throw Error('Invalid public length');
        }
        const chunks = [];
        let total = 0;
        const reader = body.getReader();
        for (;;) {
          const { done, value } = await reader.read().catch(() => { throw Error('Public stream failed'); });
          if (done) break;
          total += value.byteLength;
          if (total > (size ?? maxBytes)) {
            await reader.cancel();
            throw Error('Public body too large');
          }
          chunks.push(value);
        }
        if (!total || (size !== undefined && total !== size) || (length !== null && total !== Number(length)))
          throw Error('Public length mismatch');
        const bytes = Buffer.concat(chunks);
        if (sha256 && createHash('sha256').update(bytes).digest('hex') !== sha256)
          throw Error('Public digest mismatch');
        return bytes;
      }
    } catch (error) {
      if (!signal.aborted && !(error instanceof Temporary)) throw error;
      if (attempt === backoff.length) throw Error('Public read-back exhausted retries');
      await sleep(backoff[attempt]);
    }
  }
}
