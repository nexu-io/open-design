import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type CredentialDeviceType,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';

export const SESSION_COOKIE = '__Host-od_session';
export const PREVIEW_COOKIE = '__Secure-od_preview';

const DEFAULT_SESSION_TTL_DAYS = 14;
const ENROLL_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const LOGIN_CHALLENGE_TTL_MS = 2 * 60 * 1000;
const MAX_JSON_BYTES = 64 * 1024;
const MAX_ACTIVE_SESSIONS = 10;
const RAW_ASSET_RE = /^\/api\/projects\/[^/]+\/raw\/.+$/u;
const PREVIEW_SCOPE_RE = /^\/api\/projects\/[^/]+\/preview\/[^/]+\/.+$/u;

export interface StoredCredential {
  id: string;
  publicKey: string;
  counter: number;
  transports: AuthenticatorTransportFuture[];
  deviceType: CredentialDeviceType;
  backedUp: boolean;
  createdAt: number;
  lastUsedAt?: number;
}

export interface EnrollState {
  tokenHash: string | null;
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
}

export interface SessionRecord {
  sessionHash: string;
  previewHash: string;
  createdAt: number;
  expiresAt: number;
}

export interface AuthState {
  version: 1;
  credential: StoredCredential | null;
  enroll: EnrollState | null;
  sessions: SessionRecord[];
}

export interface GenerateEnrollOptions {
  statePath: string;
  rpOrigin: string;
  reset?: boolean;
  ttlMinutes?: number;
}

export interface AuthProxyConfig {
  rpId: string;
  rpOrigin?: string;
  rpName?: string;
  userName?: string;
  userDisplayName?: string;
  upstreamHost?: string;
  upstreamPort?: number;
  statePath?: string;
  sessionTtlDays?: number;
  odApiToken: string;
  webauthnBundlePath?: string;
}

interface PendingChallenge {
  challenge: string;
  expiresAt: number;
}

interface RateLimitRecord {
  count: number;
  windowEnd: number;
  failures: number;
  failWindowEnd: number;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function timingSafeHexEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function defaultState(): AuthState {
  return { version: 1, credential: null, enroll: null, sessions: [] };
}

export function readState(statePath: string): AuthState {
  if (!fs.existsSync(statePath)) return defaultState();
  const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8')) as Partial<AuthState>;
  return {
    version: 1,
    credential: parsed.credential ?? null,
    enroll: parsed.enroll ?? null,
    sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
  };
}

export function writeStateAtomic(statePath: string, state: AuthState): void {
  const dir = path.dirname(statePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${statePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, statePath);
}

function pruneSessions(state: AuthState, now = Date.now()): void {
  state.sessions = (state.sessions || [])
    .filter(
      (s) =>
        s &&
        typeof s.sessionHash === 'string' &&
        typeof s.previewHash === 'string' &&
        typeof s.expiresAt === 'number' &&
        s.expiresAt > now,
    )
    .slice(-MAX_ACTIVE_SESSIONS);
}

function isEnrollTokenValid(state: AuthState, rawToken: string, now = Date.now()): boolean {
  if (!rawToken || typeof rawToken !== 'string') return false;
  if (state.credential !== null) return false;
  const e = state.enroll;
  if (!e || typeof e.tokenHash !== 'string' || e.usedAt !== null) return false;
  if (typeof e.expiresAt !== 'number' || now >= e.expiresAt) return false;
  return timingSafeHexEqual(sha256Hex(rawToken), e.tokenHash);
}

export function generateEnrollmentUrl(options: GenerateEnrollOptions): string {
  const ttlMinutes = options.ttlMinutes ?? 120;
  if (!Number.isFinite(ttlMinutes) || ttlMinutes <= 0 || ttlMinutes > 1440) {
    throw new Error('Invalid ttlMinutes (must be between 1 and 1440)');
  }
  const state = readState(options.statePath);
  if (state.credential !== null && !options.reset) {
    throw new Error('A passkey is already registered. Pass --reset to replace it.');
  }
  if (options.reset) {
    state.credential = null;
    state.sessions = [];
  }
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  state.enroll = {
    tokenHash: sha256Hex(rawToken),
    createdAt: now,
    expiresAt: now + ttlMinutes * 60_000,
    usedAt: null,
  };
  writeStateAtomic(options.statePath, state);
  const origin = options.rpOrigin.replace(/\/+$/u, '');
  return `${origin}/_auth/enroll?token=${rawToken}`;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof header !== 'string' || !header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function stripAuthCookies(cookieHeader: string | undefined): string {
  if (typeof cookieHeader !== 'string' || !cookieHeader) return '';
  return cookieHeader
    .split(';')
    .map((p) => p.trim())
    .filter(
      (p) =>
        p &&
        !p.startsWith(`${SESSION_COOKIE}=`) &&
        !p.startsWith(`${PREVIEW_COOKIE}=`),
    )
    .join('; ');
}

function findValidSession(statePath: string, req: IncomingMessage): SessionRecord | null {
  const raw = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!raw) return null;
  const hash = sha256Hex(raw);
  const state = readState(statePath);
  const now = Date.now();
  return (
    state.sessions.find(
      (s) => s.expiresAt > now && timingSafeHexEqual(s.sessionHash, hash),
    ) ?? null
  );
}

function findValidPreviewSession(statePath: string, req: IncomingMessage): SessionRecord | null {
  const raw = parseCookies(req.headers.cookie)[PREVIEW_COOKIE];
  if (!raw) return null;
  const hash = sha256Hex(raw);
  const state = readState(statePath);
  const now = Date.now();
  return (
    state.sessions.find(
      (s) => s.expiresAt > now && timingSafeHexEqual(s.previewHash, hash),
    ) ?? null
  );
}

function issueSessionCookies(state: AuthState, res: ServerResponse, ttlDays: number): void {
  const ttlSeconds = Math.max(60, Math.floor(ttlDays * 24 * 60 * 60));
  const rawSession = crypto.randomBytes(32).toString('base64url');
  const rawPreview = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  pruneSessions(state, now);
  state.sessions.push({
    sessionHash: sha256Hex(rawSession),
    previewHash: sha256Hex(rawPreview),
    createdAt: now,
    expiresAt: now + ttlSeconds * 1000,
  });
  res.setHeader('Set-Cookie', [
    `${SESSION_COOKIE}=${rawSession}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${ttlSeconds}`,
    `${PREVIEW_COOKIE}=${rawPreview}; Path=/api/projects/; HttpOnly; Secure; SameSite=None; Max-Age=${ttlSeconds}`,
  ]);
}

function clearSessionCookies(res: ServerResponse): void {
  res.setHeader('Set-Cookie', [
    `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
    `${PREVIEW_COOKIE}=; Path=/api/projects/; HttpOnly; Secure; SameSite=None; Max-Age=0`,
  ]);
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let bytes = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_JSON_BYTES) {
        reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const parsed = text ? (JSON.parse(text) as unknown) : {};
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('JSON body must be an object'), { statusCode: 400 }));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sendHtml(
  res: ServerResponse,
  status: number,
  title: string,
  rpId: string,
  bodyHtml: string,
  scriptBody = '',
): void {
  const nonce = crypto.randomBytes(16).toString('base64');
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>${escapeHtml(title)} — OpenDesign</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    padding: 24px; background: #0b0d12; color: #eceff4;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
  }
  .card {
    width: 100%; max-width: 440px; padding: 32px; border-radius: 16px;
    background: #141821; border: 1px solid #262c3a; box-shadow: 0 20px 50px rgba(0,0,0,.45);
  }
  .badge {
    display: inline-block; font-size: 11px; letter-spacing: .06em; text-transform: uppercase;
    padding: 4px 10px; border-radius: 999px; background: #1e293b; color: #93c5fd; margin-bottom: 14px;
  }
  h1 { margin: 0 0 10px; font-size: 21px; font-weight: 600; }
  p { margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #a8b3c5; }
  button {
    width: 100%; padding: 12px 16px; border-radius: 10px; border: 0; cursor: pointer;
    font-size: 14px; font-weight: 600; background: #3b82f6; color: #fff;
    transition: background .15s ease, opacity .15s ease;
  }
  button:hover:not(:disabled) { background: #2563eb; }
  button:disabled { opacity: .6; cursor: wait; }
  .secondary { margin-top: 10px; background: #242b38; color: #dbe2ef; }
  .secondary:hover:not(:disabled) { background: #2f3849; }
  .status { margin-top: 16px; font-size: 13px; line-height: 1.5; color: #93c5fd; min-height: 20px; }
  .status.error { color: #fca5a5; }
  .hidden { display: none; }
</style>
</head>
<body>
  <main class="card">
    <div class="badge">${escapeHtml(rpId)}</div>
    ${bodyHtml}
  </main>
  ${scriptBody ? `<script src="/_auth/simplewebauthn-browser.js" nonce="${nonce}"></script><script nonce="${nonce}">${scriptBody}</script>` : ''}
</body>
</html>`;
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
    'Content-Security-Policy':
      `default-src 'none'; script-src 'self' 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  });
  res.end(html);
}

function enrollPageScript(): string {
  return `
    (function () {
      const url = new URL(location.href);
      let token = url.searchParams.get('token');
      if (token) {
        sessionStorage.setItem('od_enroll_token', token);
        history.replaceState(null, '', '/_auth/enroll');
      } else {
        token = sessionStorage.getItem('od_enroll_token');
      }
      const btn = document.getElementById('enroll-btn');
      const fallbackBtn = document.getElementById('fallback-btn');
      const statusEl = document.getElementById('status');

      function setStatus(msg, isError) {
        statusEl.textContent = msg;
        statusEl.className = isError ? 'status error' : 'status';
      }

      async function runEnroll(allowCrossPlatform) {
        if (!token) {
          setStatus('Missing enrollment token. Open the original one-time URL again.', true);
          return;
        }
        btn.disabled = true;
        fallbackBtn.disabled = true;
        setStatus('Requesting passkey registration options…', false);
        try {
          const optRes = await fetch('/_auth/enroll/options', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, allowCrossPlatform }),
          });
          const optData = await optRes.json().catch(() => ({}));
          if (!optRes.ok) {
            throw new Error(optData.error || 'Enrollment link is invalid or expired.');
          }
          setStatus('Confirm the passkey prompt in your browser or OS…', false);
          const regResponse = await window.SimpleWebAuthnBrowser.startRegistration({ optionsJSON: optData });
          setStatus('Verifying passkey and creating session…', false);
          const verRes = await fetch('/_auth/enroll/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, response: regResponse }),
          });
          const verData = await verRes.json().catch(() => ({}));
          if (!verRes.ok || !verData.ok) {
            throw new Error(verData.error || 'Verification failed.');
          }
          sessionStorage.removeItem('od_enroll_token');
          setStatus('Passkey registered. Redirecting to OpenDesign…', false);
          location.assign(verData.redirect || '/');
        } catch (err) {
          btn.disabled = false;
          fallbackBtn.disabled = false;
          if (!allowCrossPlatform && err && (err.name === 'NotSupportedError' || /platform|authenticator/i.test(String(err.message)))) {
            fallbackBtn.classList.remove('hidden');
            setStatus('No platform passkey provider responded directly. Click the fallback button below to register via your browser password manager or security key.', true);
            return;
          }
          setStatus(err && err.message ? err.message : 'Registration cancelled or failed.', true);
        }
      }

      btn.addEventListener('click', () => runEnroll(false));
      fallbackBtn.addEventListener('click', () => runEnroll(true));
    })();
  `;
}

function loginPageScript(): string {
  return `
    (function () {
      const btn = document.getElementById('login-btn');
      const statusEl = document.getElementById('status');
      function setStatus(msg, isError) {
        statusEl.textContent = msg;
        statusEl.className = isError ? 'status error' : 'status';
      }
      async function signIn() {
        btn.disabled = true;
        setStatus('Preparing passkey challenge…', false);
        try {
          const optRes = await fetch('/_auth/login/options', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          });
          const optData = await optRes.json().catch(() => ({}));
          if (!optRes.ok) {
            throw new Error(optData.error || 'Unable to start passkey sign-in.');
          }
          setStatus('Verify with your registered passkey…', false);
          const authResponse = await window.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: optData.options });
          setStatus('Verifying signature…', false);
          const verRes = await fetch('/_auth/login/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ challengeId: optData.challengeId, response: authResponse }),
          });
          const verData = await verRes.json().catch(() => ({}));
          if (!verRes.ok || !verData.ok) {
            throw new Error(verData.error || 'Passkey verification failed.');
          }
          setStatus('Signed in. Opening OpenDesign…', false);
          location.assign(verData.redirect || '/');
        } catch (err) {
          btn.disabled = false;
          setStatus(err && err.message ? err.message : 'Sign-in cancelled or failed.', true);
        }
      }
      btn.addEventListener('click', signIn);
    })();
  `;
}

function clientIp(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0]?.trim() || 'unknown';
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim();
  return req.socket?.remoteAddress || 'unknown';
}

function buildUpstreamHeaders(
  rawHeaders: IncomingMessage['headers'],
  odApiToken: string,
  injectAuth: boolean,
): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (v === undefined) continue;
    const lower = k.toLowerCase();
    if (lower === 'authorization') continue;
    if (lower === 'cookie') {
      const cleaned = stripAuthCookies(Array.isArray(v) ? v.join('; ') : v);
      if (cleaned) headers.cookie = cleaned;
      continue;
    }
    headers[k] = v;
  }
  if (injectAuth) {
    headers.authorization = `Bearer ${odApiToken}`;
  }
  return headers;
}

export function createAuthProxyServer(config: AuthProxyConfig): http.Server {
  const rpId = config.rpId.trim();
  if (!rpId) throw new Error('RP_ID must be set');
  const odApiToken = config.odApiToken.trim();
  if (!odApiToken) throw new Error('OD_API_TOKEN must be set');

  const rpOrigin = (config.rpOrigin || `https://${rpId}`).replace(/\/+$/u, '');
  const rpName = config.rpName || 'OpenDesign';
  const userName = config.userName || 'owner';
  const userDisplayName = config.userDisplayName || 'OpenDesign Owner';
  const upstreamHost = config.upstreamHost || 'open-design';
  const upstreamPort = config.upstreamPort ?? 7456;
  const statePath = config.statePath || '/data/auth-state.json';
  const sessionTtlDays = config.sessionTtlDays ?? DEFAULT_SESSION_TTL_DAYS;
  const bundlePath =
    config.webauthnBundlePath ||
    path.resolve(
      import.meta.dirname,
      'node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js',
    );
  const webauthnBundleJs = fs.readFileSync(bundlePath);

  let pendingEnrollChallenge: PendingChallenge | null = null;
  const loginChallenges = new Map<string, PendingChallenge>();
  let enrollMutex: Promise<void> = Promise.resolve();
  const ipHits = new Map<string, RateLimitRecord>();

  function withEnrollLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = enrollMutex;
    let release!: () => void;
    enrollMutex = new Promise<void>((r) => {
      release = r;
    });
    return prev.then(fn).finally(() => release());
  }

  function checkRateLimit(ip: string, isFailure = false): boolean {
    const now = Date.now();
    let rec = ipHits.get(ip);
    if (!rec) {
      rec = { count: 0, windowEnd: now + 60_000, failures: 0, failWindowEnd: now + 600_000 };
      ipHits.set(ip, rec);
    }
    if (now > rec.windowEnd) {
      rec.count = 0;
      rec.windowEnd = now + 60_000;
    }
    if (now > rec.failWindowEnd) {
      rec.failures = 0;
      rec.failWindowEnd = now + 600_000;
    }
    if (isFailure) {
      rec.failures += 1;
      return false;
    }
    rec.count += 1;
    return rec.count <= 30 && rec.failures < 10;
  }

  function proxyHttp(req: IncomingMessage, res: ServerResponse, injectAuth: boolean): void {
    const headers = buildUpstreamHeaders(req.headers, odApiToken, injectAuth);
    const upReq = http.request(
      {
        hostname: upstreamHost,
        port: upstreamPort,
        path: req.url,
        method: req.method,
        headers,
      },
      (upRes) => {
        res.writeHead(upRes.statusCode || 502, upRes.headers);
        upRes.pipe(res);
      },
    );
    upReq.on('error', () => {
      if (!res.headersSent) {
        sendJson(res, 502, { error: 'Upstream unavailable' });
      } else {
        res.destroy();
      }
    });
    req.pipe(upReq);
  }

  async function handleAuthRoute(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const ip = clientIp(req);
    if (req.method === 'GET' && url.pathname === '/_auth/health') {
      sendJson(res, 200, { ok: true });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/_auth/simplewebauthn-browser.js') {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(webauthnBundleJs);
      return;
    }
    if (!checkRateLimit(ip)) {
      sendJson(res, 429, { error: 'Too many authentication attempts. Try again later.' });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/_auth/enroll') {
      const token = url.searchParams.get('token') || '';
      const state = readState(statePath);
      if (!isEnrollTokenValid(state, token)) {
        checkRateLimit(ip, true);
        sendHtml(
          res,
          410,
          'Link Unavailable',
          rpId,
          '<h1>Enrollment link unavailable</h1><p>This one-time enrollment link is invalid, has expired, or has already been used to register a passkey.</p>',
        );
        return;
      }
      sendHtml(
        res,
        200,
        'Register Passkey',
        rpId,
        '<h1>Register your device passkey</h1><p>This one-time link binds this OpenDesign instance exclusively to a passkey on this device and permanently burns the link once registered.</p><button id="enroll-btn" type="button">Create Passkey for This Device</button><button id="fallback-btn" type="button" class="secondary hidden">Register with Browser / Security Key</button><div id="status" class="status"></div>',
        enrollPageScript(),
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/_auth/enroll/options') {
      const body = await readJsonBody(req);
      const token = typeof body.token === 'string' ? body.token : '';
      const allowCrossPlatform = Boolean(body.allowCrossPlatform);
      const state = readState(statePath);
      if (!isEnrollTokenValid(state, token)) {
        checkRateLimit(ip, true);
        sendJson(res, 410, { error: 'Enrollment link is invalid, expired, or already used.' });
        return;
      }
      const options = await generateRegistrationOptions({
        rpName,
        rpID: rpId,
        userName,
        userDisplayName,
        userID: crypto.randomBytes(32),
        attestationType: 'none',
        ...(allowCrossPlatform
          ? {
              authenticatorSelection: {
                residentKey: 'preferred',
                userVerification: 'preferred',
              },
            }
          : {
              preferredAuthenticatorType: 'localDevice',
              authenticatorSelection: {
                authenticatorAttachment: 'platform',
                residentKey: 'required',
                userVerification: 'preferred',
              },
            }),
      });
      pendingEnrollChallenge = {
        challenge: options.challenge,
        expiresAt: Date.now() + ENROLL_CHALLENGE_TTL_MS,
      };
      sendJson(res, 200, options);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/_auth/enroll/verify') {
      const body = await readJsonBody(req);
      const token = typeof body.token === 'string' ? body.token : '';
      const response = body.response as RegistrationResponseJSON;
      await withEnrollLock(async () => {
        const state = readState(statePath);
        if (!isEnrollTokenValid(state, token)) {
          checkRateLimit(ip, true);
          sendJson(res, 410, { error: 'Enrollment link is invalid, expired, or already used.' });
          return;
        }
        const pending = pendingEnrollChallenge;
        pendingEnrollChallenge = null;
        if (!pending || Date.now() >= pending.expiresAt) {
          sendJson(res, 400, { error: 'Registration challenge expired. Click the button again.' });
          return;
        }
        let verification;
        try {
          verification = await verifyRegistrationResponse({
            response,
            expectedChallenge: pending.challenge,
            expectedOrigin: rpOrigin,
            expectedRPID: rpId,
            requireUserPresence: true,
            requireUserVerification: false,
          });
        } catch (err) {
          checkRateLimit(ip, true);
          const msg = err instanceof Error ? err.message : 'Passkey verification failed.';
          sendJson(res, 400, { error: msg });
          return;
        }
        if (!verification.verified || !verification.registrationInfo) {
          checkRateLimit(ip, true);
          sendJson(res, 400, { error: 'Passkey attestation could not be verified.' });
          return;
        }
        const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
        state.credential = {
          id: credential.id,
          publicKey: Buffer.from(credential.publicKey).toString('base64'),
          counter: credential.counter,
          transports: credential.transports ?? [],
          deviceType: credentialDeviceType,
          backedUp: credentialBackedUp,
          createdAt: Date.now(),
        };
        const now = Date.now();
        state.enroll = {
          tokenHash: null,
          createdAt: state.enroll?.createdAt ?? now,
          expiresAt: state.enroll?.expiresAt ?? now,
          usedAt: now,
        };
        issueSessionCookies(state, res, sessionTtlDays);
        writeStateAtomic(statePath, state);
        sendJson(res, 200, { ok: true, redirect: '/' });
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/_auth/login') {
      if (findValidSession(statePath, req)) {
        res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      const state = readState(statePath);
      if (state.credential === null) {
        sendHtml(
          res,
          200,
          'Enrollment Required',
          rpId,
          '<h1>Enrollment required</h1><p>No passkey has been enrolled for this OpenDesign instance yet. Open the one-time enrollment link generated by the instance operator on your target device.</p>',
        );
        return;
      }
      sendHtml(
        res,
        200,
        'Sign In',
        rpId,
        '<h1>OpenDesign</h1><p>Browser access is restricted to your enrolled passkey.</p><button id="login-btn" type="button">Sign in with Passkey</button><div id="status" class="status"></div>',
        loginPageScript(),
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/_auth/login/options') {
      const state = readState(statePath);
      if (!state.credential) {
        sendJson(res, 403, { error: 'No passkey is enrolled yet.' });
        return;
      }
      const now = Date.now();
      for (const [cid, entry] of loginChallenges) {
        if (now >= entry.expiresAt) loginChallenges.delete(cid);
      }
      const options = await generateAuthenticationOptions({
        rpID: rpId,
        allowCredentials: [
          {
            id: state.credential.id,
            transports: state.credential.transports,
          },
        ],
        userVerification: 'preferred',
      });
      const challengeId = crypto.randomBytes(16).toString('base64url');
      loginChallenges.set(challengeId, {
        challenge: options.challenge,
        expiresAt: now + LOGIN_CHALLENGE_TTL_MS,
      });
      sendJson(res, 200, { challengeId, options });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/_auth/login/verify') {
      const body = await readJsonBody(req);
      const challengeId = typeof body.challengeId === 'string' ? body.challengeId : '';
      const pending = loginChallenges.get(challengeId);
      loginChallenges.delete(challengeId);
      if (!pending || Date.now() >= pending.expiresAt) {
        checkRateLimit(ip, true);
        sendJson(res, 400, { error: 'Login challenge expired. Try again.' });
        return;
      }
      const state = readState(statePath);
      if (!state.credential) {
        sendJson(res, 403, { error: 'No passkey is enrolled.' });
        return;
      }
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response: body.response as AuthenticationResponseJSON,
          expectedChallenge: pending.challenge,
          expectedOrigin: rpOrigin,
          expectedRPID: rpId,
          credential: {
            id: state.credential.id,
            publicKey: new Uint8Array(Buffer.from(state.credential.publicKey, 'base64')),
            counter: state.credential.counter,
            transports: state.credential.transports,
          },
          requireUserVerification: false,
        });
      } catch (err) {
        checkRateLimit(ip, true);
        const msg = err instanceof Error ? err.message : 'Passkey verification failed.';
        sendJson(res, 401, { error: msg });
        return;
      }
      if (!verification.verified) {
        checkRateLimit(ip, true);
        sendJson(res, 401, { error: 'Passkey verification failed.' });
        return;
      }
      state.credential.counter = verification.authenticationInfo.newCounter;
      state.credential.lastUsedAt = Date.now();
      issueSessionCookies(state, res, sessionTtlDays);
      writeStateAtomic(statePath, state);
      sendJson(res, 200, { ok: true, redirect: '/' });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/_auth/logout') {
      const cookies = parseCookies(req.headers.cookie);
      const rawSession = cookies[SESSION_COOKIE];
      const rawPreview = cookies[PREVIEW_COOKIE];
      if (rawSession || rawPreview) {
        const sHash = rawSession ? sha256Hex(rawSession) : null;
        const pHash = rawPreview ? sha256Hex(rawPreview) : null;
        const state = readState(statePath);
        state.sessions = state.sessions.filter(
          (s) =>
            !(sHash && timingSafeHexEqual(s.sessionHash, sHash)) &&
            !(pHash && timingSafeHexEqual(s.previewHash, pHash)),
        );
        writeStateAtomic(statePath, state);
      }
      clearSessionCookies(res);
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', rpOrigin);
      if (url.pathname.startsWith('/_auth/')) {
        await handleAuthRoute(req, res, url);
        return;
      }

      if (findValidSession(statePath, req)) {
        proxyHttp(req, res, true);
        return;
      }

      if (
        (req.method === 'GET' || req.method === 'HEAD') &&
        RAW_ASSET_RE.test(url.pathname) &&
        findValidPreviewSession(statePath, req)
      ) {
        proxyHttp(req, res, true);
        return;
      }

      if (req.method === 'GET' && PREVIEW_SCOPE_RE.test(url.pathname)) {
        proxyHttp(req, res, false);
        return;
      }

      const accept = String(req.headers.accept || '');
      if (req.method === 'GET' && accept.includes('text/html') && !url.pathname.startsWith('/api/')) {
        res.writeHead(302, {
          Location: '/_auth/login',
          'Cache-Control': 'no-store',
        });
        res.end();
        return;
      }

      sendJson(res, 401, { error: 'Passkey authentication required' });
    } catch (err) {
      const status =
        err && typeof err === 'object' && 'statusCode' in err
          ? Number((err as { statusCode?: unknown }).statusCode) || 500
          : 500;
      const msg = err instanceof Error ? err.message : 'Bad request';
      if (!res.headersSent) {
        sendJson(res, status, { error: status >= 500 ? 'Internal server error' : msg });
      }
    }
  });

  server.on('upgrade', (req, socket, head) => {
    if (!findValidSession(statePath, req)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const upSocket = net.connect(upstreamPort, upstreamHost, () => {
      const lines = [`${req.method || 'GET'} ${req.url || '/'} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i] ?? '';
        const val = req.rawHeaders[i + 1] ?? '';
        const lower = name.toLowerCase();
        if (lower === 'authorization') continue;
        if (lower === 'cookie') {
          const cleaned = stripAuthCookies(val);
          if (cleaned) lines.push(`${name}: ${cleaned}`);
          continue;
        }
        lines.push(`${name}: ${val}`);
      }
      lines.push(`Authorization: Bearer ${odApiToken}`);
      lines.push('', '');
      upSocket.write(lines.join('\r\n'));
      if (head && head.length > 0) upSocket.write(head);
      socket.pipe(upSocket);
      upSocket.pipe(socket);
    });

    const closeBoth = () => {
      socket.destroy();
      upSocket.destroy();
    };
    socket.on('error', closeBoth);
    upSocket.on('error', closeBoth);
    socket.on('close', () => upSocket.destroy());
    upSocket.on('close', () => socket.destroy());
  });

  return server;
}

const isMain = process.argv[1]
  ? import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
  : false;

if (isMain) {
  const args = process.argv.slice(2);
  const statePath = process.env.AUTH_STATE_PATH || '/data/auth-state.json';

  if (args.includes('--generate-enroll')) {
    const reset = args.includes('--reset');
    let ttlMinutes = 120;
    const ttlIdx = args.indexOf('--ttl-minutes');
    if (ttlIdx !== -1 && args[ttlIdx + 1]) {
      ttlMinutes = Number(args[ttlIdx + 1]);
    }
    const rpId = (process.env.RP_ID || process.env.OPEN_DESIGN_PASSKEY_RP_ID || '').trim();
    const rpOrigin = (
      process.env.RP_ORIGIN ||
      process.env.OPEN_DESIGN_PASSKEY_RP_ORIGIN ||
      (rpId ? `https://${rpId}` : '')
    ).trim();
    if (!rpOrigin) {
      console.error('Error: RP_ORIGIN or RP_ID must be set to generate an enrollment URL.');
      process.exit(2);
    }
    try {
      const url = generateEnrollmentUrl({ statePath, rpOrigin, reset, ttlMinutes });
      console.log(url);
      process.exit(0);
    } catch (err) {
      console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }
  }

  const rpId = (process.env.RP_ID || '').trim();
  const odApiToken = (process.env.OD_API_TOKEN || '').trim();
  const authPort = Number(process.env.AUTH_PORT || 8080);
  const authBindHost = process.env.AUTH_BIND_HOST || '0.0.0.0';
  const sessionTtlDays = Number(process.env.SESSION_TTL_DAYS || DEFAULT_SESSION_TTL_DAYS);

  const server = createAuthProxyServer({
    rpId,
    rpOrigin: process.env.RP_ORIGIN,
    rpName: process.env.RP_NAME,
    userName: process.env.USER_NAME,
    userDisplayName: process.env.USER_DISPLAY_NAME,
    upstreamHost: process.env.UPSTREAM_HOST,
    upstreamPort: Number(process.env.UPSTREAM_PORT || 7456),
    statePath,
    sessionTtlDays,
    odApiToken,
    webauthnBundlePath: process.env.WEBAUTHN_BUNDLE_PATH,
  });

  server.listen(authPort, authBindHost, () => {
    console.log(`[open-design-auth] listening on ${authBindHost}:${authPort} (rpID=${rpId})`);
  });
}
