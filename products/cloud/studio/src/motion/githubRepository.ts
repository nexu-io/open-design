import type { GalleryTemplate } from '../../../shared/catalog';
export const GITHUB_REPOSITORY = 'https://github.com/nexu-io/openmotion';
export const repositorySupportLinks = [
  { label: 'Feedback', href: `${GITHUB_REPOSITORY}/issues/new/choose`, icon: 'chat-1-line' },
] as const;
const OPENDESIGN_REPOSITORY_SLUG = 'nexu-io/open-design';
export const OPENDESIGN_GITHUB_REPOSITORY = `https://github.com/${OPENDESIGN_REPOSITORY_SLUG}`;
const STARS_API = `https://api.github.com/repos/${OPENDESIGN_REPOSITORY_SLUG}`;
const STARS_RELAY = '/motion-api/github-stars';
const CACHE_KEY = 'opendesign.github-stars';
// Matches the relay's own refresh window: reading sooner would only return the same server-cached count.
export const STARS_REFRESH_MS = 5 * 60 * 1000;
const CACHE_TTL = STARS_REFRESH_MS;
type StarsCache = { count: number; at: number };
/**
 * Last verified count, shown while GitHub cannot answer. Anonymous api.github.com calls share 60 per hour per IP,
 * so offices and NATs behind one address often get 403; the count must not disappear from the header then.
 */
export const OPENDESIGN_STARS_SNAPSHOT = { count: 111646, verifiedAt: '2026-12-09T10:30:00Z' } as const;

export function templateRepositoryUrl(template: GalleryTemplate): string {
  if (['product-promo', 'nyt-graph', 'decision-tree'].includes(template.id)) return `${GITHUB_REPOSITORY}/tree/main/template-library/${template.id}`;
  if (/^motion-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(template.id)) return `${GITHUB_REPOSITORY}/tree/main/library/templates/catalog/${template.id}`;
  return `${GITHUB_REPOSITORY}/tree/main/library/templates`;
}

/** Marks a relay that does not exist or cannot be reached, the only case worth asking GitHub directly. */
class RelayAbsent extends Error {}

async function readRelayStars(): Promise<number> {
  // This site's server reads GitHub once per refresh for every visitor, so shared office IPs never hit GitHub's per-IP limit.
  let response: Response;
  try {
    response = await fetch(STARS_RELAY, { credentials: 'same-origin', signal: AbortSignal.timeout(5000) });
  } catch {
    throw new RelayAbsent('Star relay unreachable');
  }
  if (response.status === 404) throw new RelayAbsent('Star relay missing');
  // 503 means the server is rate-limited or down: a direct browser call would hit the same limit, so wait instead.
  if (!response.ok) throw new Error('Star relay unavailable');
  return validStars((await response.json())?.stars);
}

async function readGitHubStars(): Promise<number> {
  const response = await fetch(STARS_API, { credentials: 'omit', headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('GitHub unavailable');
  return validStars((await response.json())?.stargazers_count);
}

function validStars(count: unknown): number {
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new Error('Invalid star count');
  return count;
}

function storedStars(): StarsCache | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as StarsCache | null;
    if (value && Number.isSafeInteger(value.count) && value.count >= 0 && Number.isFinite(value.at) && value.at <= Date.now()) return value;
  } catch { /* Unavailable or invalid storage must not affect navigation. */ }
  return undefined;
}

/** The last count seen in this browser, read synchronously so the badge renders it on first paint without flicker. */
export function peekRepositoryStars(): number | null {
  return storedStars()?.count ?? null;
}

/** OpenDesign's public repository star count (nexu-io/open-design), one request shared by both headers; persisted successes survive reloads. */
export function createRepositoryStarsReader(): () => Promise<number> {
  let cached: StarsCache | undefined;
  let pending: Promise<number> | undefined;
  let retryAt = 0;
  return function readStars(): Promise<number> {
    if (!cached) cached = storedStars();
    // A stale count beats none: GitHub failures fall back to the last count seen here, then to the verified snapshot.
    const fallback = () => cached?.count ?? OPENDESIGN_STARS_SNAPSHOT.count;
    if (Date.now() < retryAt) return Promise.resolve(fallback());
    if (cached && Date.now() - cached.at < CACHE_TTL) return Promise.resolve(cached.count);
    if (pending) return pending;
    // Stamp the cache when the read starts, so a poll every CACHE_TTL finds it expired instead of skipping a round.
    const startedAt = Date.now();
    pending = (async () => {
      try {
        const count = await readRelayStars().catch(error => { if (error instanceof RelayAbsent) return readGitHubStars(); throw error; });
        cached = { count, at: startedAt };
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(cached)); } catch { /* Memory cache remains available. */ }
        return count as number;
      } catch {
        retryAt = Date.now() + 60_000;
        return fallback();
      } finally { pending = undefined; }
    })();
    return pending;
  };
}

export const readRepositoryStars = createRepositoryStarsReader();
