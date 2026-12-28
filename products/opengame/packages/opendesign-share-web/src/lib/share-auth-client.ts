import { useCallback, useEffect, useState } from 'react';

const SHARE_AUTH_PREFIX = '/api/design/share-auth';
const MAX_RETURN_TO_LENGTH = 2048;

export const shareAuthSessionQueryKey = ['share-auth', 'session'] as const;

export const SHARE_AUTH_ERROR_CODES = [
  'transaction_invalid',
  'access_denied',
  'exchange_failed',
  'identity_rejected',
  'account_unavailable',
  'upstream_session_invalid',
] as const;
export type ShareAuthErrorCode = (typeof SHARE_AUTH_ERROR_CODES)[number];

export type ShareAuthViewer = {
  name: string | null;
  image: string | null;
  authorKey: string | null;
};

export type ShareAuthSession =
  | { authenticated: false }
  | { authenticated: true; user: ShareAuthViewer };

export class ShareAuthRequestError extends Error {
  constructor(readonly status: number) {
    super(`Share sign-in request failed: ${status}`);
  }
}

type FetchOptions = { fetch?: typeof fetch; signal?: AbortSignal };

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function optionalText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new TypeError('Invalid share session');
  return value.trim() ? value : null;
}

export function parseShareAuthSession(value: unknown): ShareAuthSession {
  if (!record(value) || typeof value.authenticated !== 'boolean') {
    throw new TypeError('Invalid share session');
  }
  if (!value.authenticated) return { authenticated: false };
  if (!record(value.user)) throw new TypeError('Invalid share session');
  return {
    authenticated: true,
    user: {
      name: optionalText(value.user.name),
      image: optionalText(value.user.image),
      authorKey: optionalText(value.user.authorKey),
    },
  };
}

export async function readShareAuthSession(
  options: FetchOptions = {},
): Promise<ShareAuthSession> {
  const request = options.fetch ?? fetch;
  const response = await request(`${SHARE_AUTH_PREFIX}/session`, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
    signal: options.signal,
  });
  if (!response.ok) throw new ShareAuthRequestError(response.status);
  return parseShareAuthSession(await response.json());
}

function isShareReturnTo(value: string): boolean {
  if (
    !value ||
    value.length > MAX_RETURN_TO_LENGTH ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    [...value].some(character => {
      const code = character.charCodeAt(0);
      return code < 0x20 || code === 0x7f;
    })
  ) {
    return false;
  }
  const pathname = new URL(value, 'https://share.invalid').pathname;
  return pathname.startsWith('/s/');
}

export function shareAuthStartUrl(returnTo: string): string {
  if (!isShareReturnTo(returnTo)) {
    throw new TypeError('Refusing an unsafe share sign-in return target');
  }
  return `${SHARE_AUTH_PREFIX}/start?${new URLSearchParams({ returnTo })}`;
}

type PageLocation = { pathname: string; search: string; hash: string };

export function shareLocationWithoutAuthError(location: PageLocation): string {
  const params = new URLSearchParams(location.search);
  params.delete('shareAuthError');
  const search = params.toString();
  return `${location.pathname}${search ? `?${search}` : ''}${location.hash}`;
}

export const shareAuthReturnTo = shareLocationWithoutAuthError;

export function readShareAuthError(search: string): ShareAuthErrorCode | 'unknown' | null {
  const code = new URLSearchParams(search).get('shareAuthError');
  if (code === null) return null;
  return (SHARE_AUTH_ERROR_CODES as readonly string[]).includes(code)
    ? (code as ShareAuthErrorCode)
    : 'unknown';
}

const sessionListeners = new Set<() => void>();

export function invalidateShareAuthSession(): void {
  for (const listener of sessionListeners) listener();
}

export type UseShareAuthSessionResult =
  | {
      data: ShareAuthSession;
      isLoading: false;
      isPending: false;
      isError: false;
      isFetching: boolean;
      isSuccess: true;
      refetch: () => void;
    }
  | {
      data: ShareAuthSession | undefined;
      isLoading: boolean;
      isPending: boolean;
      isError: boolean;
      isFetching: boolean;
      isSuccess: false;
      refetch: () => void;
    };

export function useShareAuthSession(): UseShareAuthSessionResult {
  const [data, setData] = useState<ShareAuthSession | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  const [isError, setIsError] = useState(false);
  const [isFetching, setIsFetching] = useState(true);

  const load = useCallback((signal?: AbortSignal) => {
    setIsFetching(true);
    void readShareAuthSession({ signal })
      .then(next => {
        if (signal?.aborted) return;
        setData(next);
        setIsError(false);
        setIsLoading(false);
        setIsFetching(false);
      })
      .catch(() => {
        if (signal?.aborted) return;
        setIsError(true);
        setIsLoading(false);
        setIsFetching(false);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    const refresh = () => load();
    sessionListeners.add(refresh);
    window.addEventListener('focus', refresh);
    return () => {
      controller.abort();
      sessionListeners.delete(refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [load]);

  if (!isLoading && !isError && data !== undefined) {
    return {
      data,
      isLoading: false,
      isPending: false,
      isError: false,
      isFetching,
      isSuccess: true,
      refetch: () => load(),
    };
  }
  return {
    data,
    isLoading,
    isPending: isLoading,
    isError,
    isFetching,
    isSuccess: false,
    refetch: () => load(),
  };
}
