// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GalleryTemplate } from '../../../shared/catalog';
import { createRepositoryStarsReader, GITHUB_REPOSITORY, OPENDESIGN_STARS_SNAPSHOT, peekRepositoryStars, templateRepositoryUrl } from './githubRepository';

const RELAY = '/motion-api/github-stars';
const GITHUB_API = 'https://api.github.com/repos/nexu-io/open-design';

beforeEach(() => localStorage.clear());
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Routes the relay and GitHub URLs to their own responders. */
function stubFetch(relay: () => Promise<Response> | Response, github: () => Promise<Response> | Response = () => new Response('', { status: 403 })) {
  const fetcher = vi.fn(async (url: string) => (url === RELAY ? relay() : github()));
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

it('peeks the stored count synchronously and ignores invalid storage', () => {
  expect(peekRepositoryStars()).toBeNull();
  localStorage.setItem('opendesign.github-stars', JSON.stringify({ count: 111646, at: Date.now() }));
  expect(peekRepositoryStars()).toBe(111646);
  localStorage.setItem('opendesign.github-stars', 'invalid');
  expect(peekRepositoryStars()).toBeNull();
});

it('reads the OpenDesign count from the site relay once and shares it across readers', async () => {
  localStorage.setItem('opengame.github-stars', JSON.stringify({ count: 6144, at: Date.now() }));
  const fetcher = stubFetch(() => Response.json({ repository: 'nexu-io/open-design', stars: 111646 }));
  const read = createRepositoryStarsReader();
  expect(await Promise.all([read(), read()])).toEqual([111646, 111646]);
  expect(await createRepositoryStarsReader()()).toBe(111646);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith(RELAY, expect.objectContaining({ credentials: 'same-origin' }));
  expect(fetcher.mock.calls[0][1]).not.toHaveProperty('cache');
});

it('falls back to GitHub directly only when the relay is missing or unreachable', async () => {
  const missing = stubFetch(() => new Response('', { status: 404 }), () => Response.json({ stargazers_count: 111700 }));
  expect(await createRepositoryStarsReader()()).toBe(111700);
  expect(missing).toHaveBeenCalledWith(GITHUB_API, expect.objectContaining({ credentials: 'omit' }));
  localStorage.clear();
  const offline = stubFetch(() => { throw new TypeError('Failed to fetch'); }, () => Response.json({ stargazers_count: 111701 }));
  expect(await createRepositoryStarsReader()()).toBe(111701);
  expect(offline).toHaveBeenCalledTimes(2);
});

it('does not call GitHub directly when the relay answers 503, since the browser would hit the same limit', async () => {
  const fetcher = stubFetch(() => new Response('', { status: 503 }), () => Response.json({ stargazers_count: 1 }));
  expect(await createRepositoryStarsReader()()).toBe(OPENDESIGN_STARS_SNAPSHOT.count);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith(RELAY, expect.anything());
});

it('keeps the last count seen when the relay fails, then retries after the cooldown', async () => {
  let now = 5_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  localStorage.setItem('opendesign.github-stars', JSON.stringify({ count: 110000, at: 1 }));
  let relayUp = false;
  const fetcher = stubFetch(() => (relayUp ? Response.json({ stars: 111800 }) : new Response('', { status: 503 })));
  const read = createRepositoryStarsReader();
  expect(await read()).toBe(110000);
  expect(await read()).toBe(110000);
  expect(fetcher).toHaveBeenCalledTimes(1);
  now += 61_000;
  relayUp = true;
  expect(await read()).toBe(111800);
});

it('shows the verified snapshot when no source or storage has a valid count', async () => {
  localStorage.setItem('opendesign.github-stars', 'invalid');
  stubFetch(() => Response.json({ stars: -1 }), () => Response.json({ stargazers_count: -1 }));
  expect(await createRepositoryStarsReader()()).toBe(OPENDESIGN_STARS_SNAPSHOT.count);
});

it('links repository templates and built-in projects to their exact public directories', () => {
  const template = (id: string) => ({ id }) as GalleryTemplate;
  expect(templateRepositoryUrl(template('product-promo'))).toBe(`${GITHUB_REPOSITORY}/tree/main/template-library/product-promo`);
  expect(templateRepositoryUrl(template('motion-dfb1a35a-a70e-489f-8e02-b74068fc0b8c'))).toBe(`${GITHUB_REPOSITORY}/tree/main/library/templates/catalog/motion-dfb1a35a-a70e-489f-8e02-b74068fc0b8c`);
  expect(templateRepositoryUrl(template('../invalid'))).toBe(`${GITHUB_REPOSITORY}/tree/main/library/templates`);
});

it.each([undefined, null, '111646', -1, 1.5])('rejects an invalid star count (%s)', async count => {
  stubFetch(() => Response.json({ stars: count }), () => Response.json({ stargazers_count: count }));
  expect(await createRepositoryStarsReader()()).toBe(OPENDESIGN_STARS_SNAPSHOT.count);
});

it('accepts zero stars and re-reads the live count after the five-minute refresh window', async () => {
  let now = 5_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const counts = [0, 123];
  const fetcher = stubFetch(() => Response.json({ stars: counts.shift() }));
  const read = createRepositoryStarsReader();
  expect(await read()).toBe(0);
  now += 299_000;
  expect(await read()).toBe(0);
  expect(fetcher).toHaveBeenCalledTimes(1);
  now += 2_000;
  expect(await read()).toBe(123);
});

it('falls back to the snapshot when the relay and GitHub both time out', async () => {
  const timeout = () => { throw new DOMException('Timed out', 'TimeoutError'); };
  stubFetch(timeout, timeout);
  expect(await createRepositoryStarsReader()()).toBe(OPENDESIGN_STARS_SNAPSHOT.count);
});

it('refreshes on the next five-minute poll even when the previous read took time', async () => {
  let now = 5_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const counts = [1, 2];
  const fetcher = stubFetch(async () => { now += 100; return Response.json({ stars: counts.shift() }); });
  const read = createRepositoryStarsReader();
  expect(await read()).toBe(1);
  now = 5_000_000 + 300_000;
  expect(await read()).toBe(2);
  expect(fetcher).toHaveBeenCalledTimes(2);
});
