import { createHash, randomBytes } from 'node:crypto';

export class AuthError extends Error {
  constructor(readonly status: number, code: string) { super(code); }
}

export const randomToken = () => randomBytes(32).toString('base64url');
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export function required(value: string | undefined, name: string) {
  if (!value?.trim()) throw new Error(`${name} is required for OIDC`);
  return value;
}

export function httpUrl(value: string) {
  if (!URL.canParse(value)) throw new Error('Invalid authentication URL');
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Invalid authentication URL');
  }
  return url;
}

export async function upstream(url: URL, init: RequestInit = {}, fetcher: typeof fetch = fetch) {
  return fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(5000) });
}
