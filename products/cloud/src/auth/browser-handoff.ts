import { amrAccountResolveUrl } from '../../shared/api-paths.ts';
import {
  AUTH_POPUP_CHANNEL_NAME,
  AUTH_POPUP_MESSAGE_TYPE,
  AUTH_POPUP_STORAGE_KEY,
  sanitizeAuthPopupAttemptId,
  type AuthPopupResultMessage,
  type AuthPopupStatus,
} from '../../shared/auth-popup.ts';
import { assertSafeReturnTo, randomBase64Url, sha256Hex } from './store.ts';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function serializeScriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

// Only the starting tab sees the fragment. Neither it nor the receipt travels to the IdP.
export function studioLoginScript(state: string, scope?: string): string {
  const transaction = sha256Hex('studio-login:' + state);
  const step = scope ? `
    const pending = JSON.parse(storage.getItem(key));
    storage.removeItem(key);
    if (pending && pending.transaction === transaction) {
      storage.setItem('om:studio-login-success', JSON.stringify({
        id: pending.id, transaction, owner: ${serializeScriptJson(sha256Hex(transaction + ':' + scope))}
      }));
    }` : `
    const id = storage.getItem('om:studio-login-start');
    storage.removeItem('om:studio-login-start');
    storage.removeItem(key);
    if (id && window.location.hash === '#' + id) storage.setItem(key, JSON.stringify({ id, transaction }));`;
  return `
  try {
    const storage = window.sessionStorage, key = 'om:studio-login-transaction';
    const transaction = ${serializeScriptJson(transaction)};
    ${step}
  } catch {}`;
}

// A 302 never runs browser code. Publish in the same-origin document before leaving it.
export function redirectWithAccountSwitch(
  headers: Headers, destination: string, script: string,
  hosted?: { apiOrigin: string; errorPath: string; targetOrigin: string; attemptId?: string },
): Response {
  const nonce = randomBase64Url(18);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  const connect = hosted ? ` connect-src ${hosted.apiOrigin};` : '';
  headers.set('Content-Security-Policy',
    `default-src 'none'; script-src 'nonce-${nonce}';${connect} base-uri 'none'; frame-ancestors 'none'; form-action 'none'`);
  const navigate = `${script}
window.location.replace(${serializeScriptJson(destination)});`;
  // A new social session may not have an AMR profile until the browser resolves it.
  // Wait for provisioning before OIDC looks up the identity. Do not forward any account data.
  const handoff = hosted ? `(async () => {
    try {
      const response = await fetch(${serializeScriptJson(amrAccountResolveUrl(hosted.apiOrigin))}, {
        credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000)
      });
      if (!response.ok) throw new Error();
      const account = await response.json();
      if (account.current === null && account.signInHint === 'github_email_unverified') {
        ${popupResultScript({ ...hosted, status: 'provider-error', signInHint: 'github_email_unverified' })}
        return;
      }
      if (!account.current?.appUserId) throw new Error();
    } catch {
      window.location.replace(${serializeScriptJson(hosted.errorPath)});
      return;
    }
    ${navigate}
  })();` : navigate;
  return new Response(`<!doctype html><meta charset="utf-8">
<script nonce="${nonce}">${handoff}</script>
<noscript><meta http-equiv="refresh" content="0;url=${escapeHtmlAttr(destination)}"></noscript>`, { headers });
}

interface PopupResult {
  readonly status: AuthPopupStatus;
  readonly signInHint?: AuthPopupResultMessage['signInHint'];
  readonly attemptId?: string;
  readonly targetOrigin: string;
  readonly switchScript?: string;
}

function popupResultScript(options: PopupResult) {
  const safeAttemptId = sanitizeAuthPopupAttemptId(options.attemptId);
  const attemptField = safeAttemptId ? `, attemptId: ${serializeScriptJson(safeAttemptId)}` : '';
  const hintField = options.signInHint ? `, signInHint: ${serializeScriptJson(options.signInHint)}` : '';
  // Before OIDC starts, deliver the hint in memory only. Do not write a
  // provider rejection to persistent browser storage.
  const storageSignal = options.status === 'provider-error' && options.signInHint ? '' : `
  try {
    window.localStorage.setItem(${serializeScriptJson(AUTH_POPUP_STORAGE_KEY)}, JSON.stringify(payload));
    window.localStorage.removeItem(${serializeScriptJson(AUTH_POPUP_STORAGE_KEY)});
  } catch {}`;
  return `(() => {
  ${options.switchScript ?? ''}
  const payload = { type: ${serializeScriptJson(AUTH_POPUP_MESSAGE_TYPE)}, status: ${serializeScriptJson(options.status)}${attemptField}${hintField}, ts: Date.now() };
  const targetOrigin = ${serializeScriptJson(options.targetOrigin)};
  let deliveredToOpener = false;
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(payload, targetOrigin);
      deliveredToOpener = true;
    }
  } catch {}
  try {
    if (typeof BroadcastChannel === 'function') {
      const channel = new BroadcastChannel(${serializeScriptJson(AUTH_POPUP_CHANNEL_NAME)});
      channel.postMessage(payload);
      channel.close();
    }
  } catch {}
${storageSignal}
  try { window.close(); } catch {}
  if (!deliveredToOpener && ${serializeScriptJson(options.status === 'success')}) {
    window.setTimeout(() => {
      if (!window.closed) {
        const link = document.getElementById('om-popup-continue');
        if (link) link.style.display = 'inline-block';
      }
    }, 350);
  }
})();`;
}

export function renderAuthPopupCallbackResponse(options: PopupResult & {
  readonly returnTo: string;
  readonly httpStatus?: number;
  readonly headers?: Headers;
}): Response {
  const safeReturnTo = assertSafeReturnTo(options.returnTo);
  const nonce = randomBase64Url(18);
  const title =
    options.status === 'success'
      ? 'Sign-in complete'
      : options.status === 'cancelled'
        ? 'Sign-in cancelled'
        : 'Sign-in failed';
  const copy =
    options.status === 'success'
      ? 'You are signed in. This window will close automatically.'
      : options.status === 'cancelled'
        ? 'Sign-in was cancelled. You can close this window.'
        : 'We could not complete sign-in. You can close this window and try again.';

  const scriptBody = popupResultScript(options);
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <title>${escapeHtmlAttr(title)}</title>
  <style>
    :root { color-scheme: dark light; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #111214; color: #f3f4f6; }
    main { max-width: 360px; text-align: center; }
    h1 { margin: 0 0 8px; font-size: 18px; font-weight: 600; }
    p { margin: 0 0 16px; font-size: 14px; opacity: 0.78; line-height: 1.5; }
    a { display: none; padding: 8px 16px; border-radius: 999px; background: #f3f4f6; color: #111214; text-decoration: none; font-size: 13px; font-weight: 600; }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtmlAttr(title)}</h1>
    <p>${escapeHtmlAttr(copy)}</p>
    <a id="om-popup-continue" href="${escapeHtmlAttr(safeReturnTo)}">Continue to OpenDesign</a>
  </main>
  <script nonce="${nonce}">${scriptBody}</script>
</body>
</html>`;

  const headers = options.headers ?? new Headers();
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  // Keep COOP unsafe-none on the callback page so returning from a cross-origin
  // IdP with default COOP does not trigger a BCG switch that severs window.opener.
  headers.set('Cross-Origin-Opener-Policy', 'unsafe-none');
  headers.set(
    'Content-Security-Policy',
    `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
  );
  return new Response(html, { status: options.httpStatus ?? 200, headers });
}
