import type { IncomingMessage, ServerResponse } from 'node:http';
import { readCookie, type ShareAuthService } from './service.js';

export const SHARE_AUTH_ROUTE_PREFIX = '/api/design/share-auth';

function formatCookie(name: string, value: string, maxAgeSeconds: number, secure: boolean): string {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (secure) parts.splice(2, 0, 'Secure');
  return parts.join('; ');
}

function sendJson(res: ServerResponse, status: number, body: unknown, cookies: string[] = []) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (cookies.length > 0) res.setHeader('Set-Cookie', cookies);
  res.end(JSON.stringify(body));
}

function sendRedirect(res: ServerResponse, status: 302 | 303, location: string, cookies: string[] = []) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Location', location);
  if (cookies.length > 0) res.setHeader('Set-Cookie', cookies);
  res.end();
}

export async function handleShareAuthRequest(
  req: IncomingMessage,
  res: ServerResponse,
  service: ShareAuthService,
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  const pathname = rawUrl.split('?', 1)[0] ?? '/';
  if (!pathname.startsWith(SHARE_AUTH_ROUTE_PREFIX + '/')) return false;

  const sub = pathname.slice(SHARE_AUTH_ROUTE_PREFIX.length);
  const url = new URL(rawUrl, service.config.shellOrigin);
  const secure = service.secureCookies;
  const clearTx = formatCookie(service.transactionCookieName, '', 0, secure);
  const clearSession = formatCookie(service.sessionCookieName, '', 0, secure);

  const checkThrottle = (): boolean => {
    const retryAfter = service.throttle(req.headers, req.socket.remoteAddress);
    if (retryAfter === 0) return false;
    res.setHeader('Retry-After', String(retryAfter));
    sendJson(res, 429, { error: 'rate_limited' });
    return true;
  };

  if (sub === '/start') {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      sendJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }
    if (checkThrottle()) return true;
    const result = await service.start(url.searchParams.get('returnTo') ?? undefined);
    if (!result.ok) {
      sendJson(res, result.status, { error: result.error });
      return true;
    }
    sendRedirect(res, 302, result.authorizationUrl, [
      formatCookie(service.transactionCookieName, result.transactionHandle, service.transactionMaxAgeSeconds, secure),
    ]);
    return true;
  }

  if (sub === '/callback') {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      sendJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }
    if (checkThrottle()) return true;
    const result = await service.callback({
      requestUrl: rawUrl,
      transactionHandle: readCookie(req.headers.cookie, service.transactionCookieName),
    });
    const cookies = [clearTx];
    if (result.ok) {
      cookies.push(formatCookie(service.sessionCookieName, result.sessionToken, result.sessionMaxAgeSeconds, secure));
    }
    sendRedirect(res, 303, result.location, cookies);
    return true;
  }

  if (sub === '/dev-callback' && service.devCallback) {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      sendJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }
    const result = await service.devCallback({
      state: url.searchParams.get('state') ?? undefined,
      transactionHandle: readCookie(req.headers.cookie, service.transactionCookieName),
      overrideUser: {
        ...(url.searchParams.get('userId') ? { appUserId: url.searchParams.get('userId')!, authUserId: url.searchParams.get('userId')! } : {}),
        ...(url.searchParams.get('name') ? { name: url.searchParams.get('name')! } : {}),
      },
    });
    const cookies = [clearTx];
    if (result.ok) {
      cookies.push(formatCookie(service.sessionCookieName, result.sessionToken, result.sessionMaxAgeSeconds, secure));
    }
    sendRedirect(res, 303, result.location, cookies);
    return true;
  }

  if (sub === '/session') {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      sendJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }
    const token = readCookie(req.headers.cookie, service.sessionCookieName);
    const viewer = await service.resolveSessionToken(token);
    if (!viewer) {
      sendJson(res, 200, { authenticated: false }, token ? [clearSession] : []);
      return true;
    }
    sendJson(res, 200, {
      authenticated: true,
      user: {
        name: viewer.name,
        image: viewer.image,
        authorKey: service.authorKeyForAppUser(viewer.appUserId),
      },
    });
    return true;
  }

  if (sub === '/logout') {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      sendJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }
    if (req.headers.origin !== service.config.shellOrigin) {
      sendJson(res, 403, { error: 'forbidden_origin' });
      return true;
    }
    await service.logout(readCookie(req.headers.cookie, service.sessionCookieName));
    res.statusCode = 204;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Set-Cookie', [clearSession]);
    res.end();
    return true;
  }

  sendJson(res, 404, { error: 'not_found' });
  return true;
}
