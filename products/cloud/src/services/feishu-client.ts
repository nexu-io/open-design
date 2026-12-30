import { format } from 'node:url';

// Pin the public API host and transport independently of operator-supplied table IDs.
const origin = format({ protocol: 'https:', hostname: 'open.feishu.cn', pathname: '/open-apis' });
type Reply = {
  code?: number;
  tenant_access_token?: string;
  expire?: number;
  data?: { message_id?: string; record?: { record_id?: string } };
};

export function createFeishuClient(appId: string, secret: string, fetchImpl: typeof fetch = fetch) {
  // One sequential sender per worker. Never persist bearer credentials with feedback.
  let token = '';
  let expiresAt = 0;

  async function request(path: string, body: unknown, bearer?: string, method = 'POST') {
    const response = await fetchImpl(origin + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(8_000),
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(bearer && { Authorization: `Bearer ${bearer}` }) },
      body: JSON.stringify(body),
    });
    const reply = await response.json() as Reply;
    const code = Number.isInteger(reply?.code) ? reply.code : undefined;
    const error = response.ok && code === 0 ? undefined : `http_${response.status}_code_${code ?? 'invalid'}`;
    return { reply, error, ambiguous: response.status >= 500 || code === undefined };
  }

  return async (path: string, body: unknown, method: 'POST' | 'PATCH' = 'POST') => {
    let creating = false;
    try {
      if (!token || Date.now() >= expiresAt) {
        const { reply, error } = await request('/auth/v3/tenant_access_token/internal', {
          app_id: appId, app_secret: secret,
        });
        if (error || !reply.tenant_access_token) return { error: error ?? 'missing_token', ambiguous: false };
        token = reply.tenant_access_token;
        expiresAt = Date.now() + Math.max(0, Math.min(reply.expire ?? 0, 7200) - 120) * 1000;
      }
      creating = true;
      const { reply, error, ambiguous } = await request(path, body, token, method);
      if (error) {
        token = '';
        return { error, ambiguous };
      }
      return { data: reply.data };
    } catch {
      // Both request URLs and response bodies can contain sensitive data.
      return { error: creating ? 'create_unavailable' : 'auth_unavailable', ambiguous: creating };
    }
  };
}
