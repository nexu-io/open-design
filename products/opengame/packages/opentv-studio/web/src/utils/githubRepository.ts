import { BRAND } from '../../../../../packages/opentv-shared/brand.ts';

declare const __OPENTV_REPO_SLUG__: string;
const OPENTV_REPOSITORY_SLUG = typeof __OPENTV_REPO_SLUG__ === 'string' && __OPENTV_REPO_SLUG__
  ? __OPENTV_REPO_SLUG__ : BRAND.repositorySlug;
export const OPENTV_GITHUB_REPOSITORY = `https://github.com/${OPENTV_REPOSITORY_SLUG}`;
const STARS_API = `https://api.github.com/repos/${OPENTV_REPOSITORY_SLUG}`;
const STARS_RELAY = '/api/github-stars';
// The local relay only knows the default repository.
const useRelay = OPENTV_REPOSITORY_SLUG === BRAND.repositorySlug;
const CACHE_KEY = useRelay ? 'opentv.github-stars' : `opentv.github-stars.${OPENTV_REPOSITORY_SLUG}`;

export const STARS_REFRESH_MS = 5 * 60 * 1000;
const CACHE_TTL = STARS_REFRESH_MS;

type StarsCache = { count: number; at: number };

const envSnapshot = import.meta.env?.VITE_OPENTV_GITHUB_STARS;

/**
 * Last verified count, shown while GitHub cannot answer. Anonymous api.github.com calls share 60 per hour per IP,
 * so offices and NATs behind one address often get 403; the count must not disappear from the header then.
 */
export const OPENTV_STARS_SNAPSHOT = {
  count: typeof envSnapshot === 'string' && /^\d+$/.test(envSnapshot) ? Number(envSnapshot) : useRelay ? 6 : undefined,
  verifiedAt: '2026-12-16T04:00:00Z',
} as const;

class RelayAbsent extends Error {}

function validStars(count: unknown): number {
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
    throw new Error('Invalid star count');
  }
  return count;
}

async function readRelayStars(): Promise<number> {
  if (!useRelay) return readGitHubStars();
  let response: Response;
  try {
    response = await fetch(STARS_RELAY, {
      credentials: 'same-origin',
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new RelayAbsent('Star relay unreachable');
  }
  if (response.status === 404) throw new RelayAbsent('Star relay missing');
  if (!response.ok) throw new Error('Star relay unavailable');
  return validStars((await response.json())?.stars);
}

async function readGitHubStars(): Promise<number> {
  const response = await fetch(STARS_API, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('GitHub unavailable');
  return validStars((await response.json())?.stargazers_count);
}

function storedStars(): StarsCache | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as StarsCache | null;
    if (
      value &&
      Number.isSafeInteger(value.count) &&
      value.count >= 0 &&
      Number.isFinite(value.at) &&
      value.at <= Date.now()
    ) {
      return value;
    }
  } catch {
    /* Unavailable or invalid storage must not affect navigation. */
  }
  return undefined;
}

/** The last count seen in this browser (or verified snapshot), read synchronously so the badge renders without flicker. */
export function peekRepositoryStars() {
  return storedStars()?.count ?? OPENTV_STARS_SNAPSHOT.count;
}

export function createRepositoryStarsReader() {
  let cached: StarsCache | undefined;
  let pending: Promise<number | undefined> | undefined;
  let retryAt = 0;

  return function readStars(): Promise<number | undefined> {
    if (!cached) cached = storedStars();
    const fallback = () => cached?.count ?? OPENTV_STARS_SNAPSHOT.count;
    if (Date.now() < retryAt) return Promise.resolve(fallback());
    if (cached && Date.now() - cached.at < CACHE_TTL) return Promise.resolve(cached.count);
    if (pending) return pending;

    const startedAt = Date.now();
    pending = (async () => {
      try {
        const count = await readRelayStars().catch((error) => {
          if (error instanceof RelayAbsent) return readGitHubStars();
          throw error;
        });
        cached = { count, at: startedAt };
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(cached));
        } catch {
          /* Memory cache remains available. */
        }
        return count;
      } catch {
        retryAt = Date.now() + 60_000;
        return fallback();
      } finally {
        pending = undefined;
      }
    })();
    return pending;
  };
}

export const readRepositoryStars = createRepositoryStarsReader();
