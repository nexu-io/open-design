import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import path from 'node:path';
import { loadDeviceIdentity } from '../tracking/device.ts';
import { loadIdentity } from '../tracking/node.ts';
import { FeedbackAccountUnavailable, openSystemBrowser } from './account.ts';

interface FeedbackOptions {
  accountId: () => Promise<string | null>;
  verify: boolean;
  version: string;
  signal: AbortSignal;
  trackingDirectory?: string;
  launch?: (url: string) => Promise<void>;
}

const endpoint = '/motion-api/user-feedback';
let verifying = false;

function cloudOrigin() {
  // Only the standalone process operator may change the target (e.g. a test lane).
  const target = new URL(process.env.OPENGAME_FEEDBACK_CLOUD_ORIGIN ?? 'https://apps.open-design.ai');
  if (target.protocol !== 'https:' || target.href !== target.origin + '/') throw new Error('Invalid feedback origin');
  return target.origin;
}

async function handoff(origin: string, expectedId: string, options: FeedbackOptions, signal: AbortSignal, switchAccount: boolean) {
  const state = randomBytes(32).toString('base64url');
  const codeVerifier = randomBytes(32).toString('base64url');
  const callback = createServer();
  try {
    callback.listen(0, '127.0.0.1');
    await once(callback, 'listening', { signal });
    const address = callback.address();
    if (!address || typeof address === 'string') throw new Error('Missing callback address');
    const redirectUri = 'http://127.0.0.1:' + address.port + '/feedback/callback';
    const start = new URL('/auth/desktop/start', origin);
    start.search = new URLSearchParams({
      state, redirect_uri: redirectUri, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(codeVerifier).digest('base64url'),
    }).toString();
    if (switchAccount) start.searchParams.set('switch', '1');
    const code = await new Promise<string>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      callback.on('request', (req, res) => {
        const url = URL.parse(req.url ?? '/', redirectUri);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        const value = url?.searchParams.get('code');
        if (!url || req.method !== 'GET' || req.headers.host !== new URL(redirectUri).host ||
          url.origin + url.pathname !== redirectUri || url.searchParams.get('state') !== state ||
          !value || !/^[\w-]{1,128}$/.test(value)) {
          res.writeHead(400).end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Return to OpenGame Studio to check your feedback.');
        resolve(value);
      });
      (options.launch ?? openSystemBrowser)(start.href).catch(reject);
    });
    const exchange = await fetch(origin + '/auth/desktop/exchange', {
      method: 'POST', redirect: 'error', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, codeVerifier, redirectUri }),
    });
    const cookie = exchange.headers.getSetCookie().find(value => value.startsWith('om_session='))?.split(';')[0];
    if (!exchange.ok || !cookie || !(await exchange.json()).ok) throw new Error('Cloud sign-in failed');
    const me = await fetch(origin + '/auth/me', { redirect: 'error', signal, headers: { cookie } });
    if (!me.ok) throw new Error('Cloud account lookup failed');
    const actualId = (await me.json()).user?.appUserId;
    if (!actualId) throw new Error('Missing Cloud account');
    if (actualId !== expectedId) return null;
    return cookie;
  } finally {
    callback.close();
    callback.closeAllConnections();
  }
}

async function analytics(directory?: string) {
  if (!directory) return {};
  const [identity, device] = await Promise.all([loadIdentity(path.join(directory, 'tracking')), loadDeviceIdentity()]);
  return { distinctId: identity.installation_id, deviceId: device.device_id_source === 'platform' ? device.device_id : null };
}

export async function forwardUserFeedback(input: unknown, options: FeedbackOptions) {
  const failure = (status: number, code: string) => ({ status, body: { code } });
  if (!input || typeof input !== 'object' || !('context' in input) || !input.context || typeof input.context !== 'object') {
    return failure(400, 'INVALID_FEEDBACK');
  }
  const { requestId, message, source, sourceDetail, contact } = input as Record<string, unknown>;
  const { locale, regionProfile, pagePath } = input.context as Record<string, unknown>;
  if (typeof message !== 'string' || !message.trim() || message.length > 1000 || typeof requestId !== 'string') {
    return failure(400, 'INVALID_FEEDBACK');
  }
  try {
    const origin = cloudOrigin();
    const accountId = await options.accountId();
    let cookie: string | undefined;
    if (accountId) {
      if (!options.verify) return failure(428, 'VERIFY_CLOUD_ACCOUNT');
      if (verifying) return failure(409, 'VERIFICATION_IN_PROGRESS');
      verifying = true;
      try {
        const signal = AbortSignal.any([options.signal, AbortSignal.timeout(120_000)]);
        const session = await handoff(origin, accountId, options, signal, false)
          ?? await handoff(origin, accountId, options, signal, true);
        if (!session) return failure(409, 'CLOUD_ACCOUNT_MISMATCH');
        cookie = session;
      } catch {
        return failure(401, 'VERIFY_CLOUD_ACCOUNT');
      } finally {
        verifying = false;
      }
    } else if (options.verify) return failure(409, 'ACCOUNT_CHANGED');
    const context = {
      clientType: 'local', appVersion: options.version, locale, regionProfile,
      pagePath: typeof pagePath === 'string' ? pagePath.split(/[?#]/, 1)[0] : '/',
      ...await analytics(options.trackingDirectory).catch(() => ({})),
    };
    if (await options.accountId() !== accountId) return failure(409, 'ACCOUNT_CHANGED');
    const response = await fetch(origin + endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([options.signal, AbortSignal.timeout(12_000)]),
      headers: { 'Content-Type': 'application/json', Origin: origin, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({ requestId, message, source, sourceDetail, contact, context }),
    });
    if (!response.ok) return failure(response.status, 'FEEDBACK_REJECTED');
    const { feedbackId } = await response.json();
    if (typeof feedbackId === 'string' && feedbackId.trim()) return { status: response.status, body: { feedbackId } };
  } catch (error) {
    if (error instanceof FeedbackAccountUnavailable) return failure(409, 'LOCAL_ACCOUNT_UNAVAILABLE');
    // Keep credentials, upstream response bodies and personal data out of local logs.
  }
  return failure(502, 'FEEDBACK_UNAVAILABLE');
}
