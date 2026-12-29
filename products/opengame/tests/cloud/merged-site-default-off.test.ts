/**
 * Merged-site regression guard: with the merged-site switches unset (the default), or set while a request does not come
 * from the merged host, the Studio document, its Set-Cookie headers and redirect Locations must stay byte-for-byte what
 * the base branch served before the switches existed. The snapshot was recorded on the base commit without any
 * merged-site code; delete the snapshot and rerun on the merge base only when an unrelated, reviewed change moves it.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import {
  MERGED_ORIGIN,
  OLD_HOST_HEADER_VARIANTS,
  SNAPSHOT_PATH,
  SNAPSHOT_REQUESTS,
  captureResponse,
  createMergedSiteTestApp,
  createMergedSiteTestRuntime,
  withoutServerProductLibraryMeta,
} from './merged-site-harness.ts';

/** The Studio document handler's Vary includes the country headers. */
const STUDIO_COUNTRY_VARY_MARK = 'X-Country-Code';

type Snapshot = Record<string, Awaited<ReturnType<typeof captureResponse>>>;

describe('merged site switched off', () => {
  let runtimeRoot = '';
  before(async () => { runtimeRoot = await createMergedSiteTestRuntime(); });
  after(() => rm(runtimeRoot, { recursive: true, force: true }));

  async function expectedSnapshot(actual: Snapshot): Promise<Snapshot> {
    if (!existsSync(SNAPSHOT_PATH)) await writeFile(SNAPSHOT_PATH, `${JSON.stringify(actual, null, 2)}\n`, 'utf8');
    return JSON.parse(await readFile(SNAPSHOT_PATH, 'utf8')) as Snapshot;
  }

  it('serves the base documents, cookies and redirects byte for byte with the switches unset', async () => {
    const app = createMergedSiteTestApp(runtimeRoot);
    const actual: Snapshot = {};
    for (const request of SNAPSHOT_REQUESTS) {
      for (const [variant, extra] of Object.entries(OLD_HOST_HEADER_VARIANTS)) {
        actual[`${request.name} (${variant})`] = await captureResponse(app, request, extra);
      }
    }
    const expected = await expectedSnapshot(actual);
    assert.deepEqual(Object.keys(actual), Object.keys(expected));
    for (const key of Object.keys(expected)) assert.deepEqual(actual[key], expected[key], key);
    for (const value of Object.values(actual)) assert.ok(!value.body.includes('od-public-base') && !value.body.includes('od-product-library'));
  });

  /** While configured, Studio documents also vary on the gateway header; nothing else changes for the old host. */
  const keyedOnGatewayHeader = (response: Snapshot[string]): Snapshot[string] => response.headers.vary?.includes(STUDIO_COUNTRY_VARY_MARK)
    ? { ...response, headers: { ...response.headers, vary: `${response.headers.vary}, X-OD-Public-Origin` } }
    : response;

  it('serves the same bytes to old-host requests while the merged origin is configured, besides the document Vary and product library element', async () => {
    const app = createMergedSiteTestApp(runtimeRoot, { APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN });
    const expected = JSON.parse(await readFile(SNAPSHOT_PATH, 'utf8')) as Snapshot;
    const forged: Record<string, Record<string, string>> = {
      plain: {},
      'another origin': { 'x-od-public-origin': 'https://other.example.test' },
      'a listed origin': { 'x-od-public-origin': `${MERGED_ORIGIN}, ${MERGED_ORIGIN}` },
      'an origin with a path': { 'x-od-public-origin': `${MERGED_ORIGIN}/studio` },
      'only a forwarded host': { 'x-forwarded-host': 'site.example.test' },
    };
    for (const request of SNAPSHOT_REQUESTS) {
      for (const [variant, extra] of Object.entries(forged)) {
        const name = `${request.name} (${variant})`;
        const base = expected[`${request.name} (plain)`];
        assert.deepEqual(withoutServerProductLibraryMeta(await captureResponse(app, request, extra), base, name), keyedOnGatewayHeader(base), name);
      }
    }
  });
});
