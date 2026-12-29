import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { z } from 'zod';

export type PrismEnvelopeSourceIdentity = {
  publicationId: string;
  generation: number;
};

export interface PrismManifestLike {
  resourceId: string;
  environment: string;
  channel: string;
  versionId: string;
  version: string;
  generation: number;
  publicationId: string;
  defaultLocale: string;
  localeVersion?: 'v1';
  versionRevision?: number;
  schemaId?: string;
  schemaVersion?: number;
  mainUrl: string;
  contents: ReadonlyArray<{
    locale: string;
    contentUrl: string;
    byteLength: number;
    sha256: string;
  }>;
}

export interface PrismLocaleEnvelopeLike {
  resourceId: string;
  environment: string;
  channel: string;
  versionId: string;
  version: string;
  generation: number;
  publicationId: string;
  defaultLocale: string;
  versionRevision?: number;
  schemaId?: string;
  schemaVersion?: number;
  locale: string;
  content?: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function verifyPrismManifestPaths(
  manifest: PrismManifestLike,
  environment: string,
  channelPath: string,
  maxPublicationBytes: number,
): void {
  assert.equal(manifest.environment, environment, 'Unexpected Prism environment');
  const versionPrefix = channelPath + '/versions/';
  const address = decodeURIComponent(manifest.mainUrl.split('/')[6] ?? '');
  assert(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,511}$/.test(address), 'Invalid Prism version address');
  const versionPath = versionPrefix + encodeURIComponent(address);
  assert.equal(manifest.mainUrl, versionPath + '/main.json', 'Invalid Prism version path');
  const locales = new Set<string>();
  let totalBytes = 0;
  for (const entry of manifest.contents) {
    assert(!locales.has(entry.locale.toLowerCase()), 'Duplicate manifest locale');
    locales.add(entry.locale.toLowerCase());
    assert.equal(entry.contentUrl, `${versionPath}/${entry.locale}.json`, 'Invalid Prism locale path');
    totalBytes += entry.byteLength;
  }
  assert(manifest.contents.some(entry => entry.locale === manifest.defaultLocale), 'Default locale missing from manifest');
  assert(totalBytes <= maxPublicationBytes, 'Prism publication exceeds maximum bytes');
}

export function parsePrismLocalePayload(
  body: Buffer,
  manifest: PrismManifestLike,
  entry: PrismManifestLike['contents'][number],
  envelopeSchema: z.ZodType<PrismLocaleEnvelopeLike>,
  sharedEnvelopeSource: { value?: PrismEnvelopeSourceIdentity },
): unknown {
  const parsed: unknown = JSON.parse(body.toString('utf8'));
  if (manifest.localeVersion !== undefined || (isPlainObject(parsed) && Object.hasOwn(parsed, 'localeVersion'))) {
    const envelope = envelopeSchema.parse(parsed);
    assert(isPlainObject(parsed) && Object.hasOwn(parsed, 'content'), 'Prism locale envelope missing content');
    assert.equal(envelope.resourceId, manifest.resourceId, 'Prism locale resource mismatch');
    assert.equal(envelope.environment, manifest.environment, 'Prism locale environment mismatch');
    assert.equal(envelope.channel, manifest.channel, 'Prism locale channel mismatch');
    assert.equal(envelope.versionId, manifest.versionId, 'Prism locale versionId mismatch');
    assert.equal(envelope.version, manifest.version, 'Prism locale version mismatch');
    assert.equal(envelope.defaultLocale, manifest.defaultLocale, 'Prism locale defaultLocale mismatch');
    if (manifest.versionRevision !== undefined) {
      assert.equal(envelope.versionRevision, manifest.versionRevision, 'Prism locale versionRevision mismatch');
    }
    if (manifest.schemaId !== undefined) {
      assert.equal(envelope.schemaId, manifest.schemaId, 'Prism locale schemaId mismatch');
    }
    if (manifest.schemaVersion !== undefined) {
      assert.equal(envelope.schemaVersion, manifest.schemaVersion, 'Prism locale schemaVersion mismatch');
    }
    assert.equal(envelope.locale, entry.locale, 'Prism locale mismatch');
    if (envelope.generation === manifest.generation) {
      assert.equal(envelope.publicationId, manifest.publicationId, 'Prism locale publication mismatch');
    } else {
      assert(envelope.generation < manifest.generation, 'Prism locale generation mismatch');
      assert.notEqual(envelope.publicationId, manifest.publicationId, 'Prism locale generation mismatch');
    }
    const existingSource = sharedEnvelopeSource.value;
    if (existingSource) {
      assert.equal(envelope.publicationId, existingSource.publicationId, 'Prism locale publication mismatch across locales');
      assert.equal(envelope.generation, existingSource.generation, 'Prism locale generation mismatch across locales');
    } else {
      sharedEnvelopeSource.value = { publicationId: envelope.publicationId, generation: envelope.generation };
    }
    return envelope.content;
  }
  assert.equal(body.length, entry.byteLength, 'Prism locale length mismatch');
  assert.equal(createHash('sha256').update(body).digest('hex'), entry.sha256, 'Prism locale SHA-256 mismatch');
  return parsed;
}
