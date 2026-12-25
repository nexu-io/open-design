import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, it } from 'vitest';
import { insertLibraryAsset, listLibraryAssets, migrateLibrary } from '../src/library-store.js';

// The free-text `q` filter must treat the search text literally: `%` and `_`
// are not wildcards, and tags are searched by their decoded values rather than
// their stored JSON encoding (quotes and backslashes are JSON-escaped there,
// and the JSON punctuation itself must not match).
describe('Library free-text search', () => {
  let db: Database.Database;
  let seq = 0;

  beforeEach(() => {
    db = new Database(':memory:');
    migrateLibrary(db);
    seq = 0;
  });

  afterEach(() => {
    db.close();
  });

  function insert(
    id: string,
    fields: { caption?: string; ocrText?: string; sourceTitle?: string; sourceUrl?: string; tags?: string[] },
  ) {
    seq += 1;
    insertLibraryAsset(db, {
      id,
      kind: 'image',
      storage: 'owned',
      capturedAt: seq,
      archivedDate: '2026-01-01',
      contentHash: id,
      ...fields,
    });
  }

  const search = (q: string) => listLibraryAssets(db, { q }).map((asset) => asset.id).sort();

  it('treats a percent sign as text, not a wildcard', () => {
    insert('match', { caption: '100% cotton' });
    insert('decoy', { caption: '1000 cotton' });
    assert.deepEqual(search('100%'), ['match']);
  });

  it('treats an underscore as text, not a single-character wildcard', () => {
    insert('match', { caption: 'brand_a palette' });
    insert('decoy', { caption: 'brandXa palette' });
    assert.deepEqual(search('brand_a'), ['match']);
  });

  it('finds URL-encoded source URLs literally', () => {
    insert('match', { sourceUrl: 'https://example.com/a%20b.png' });
    insert('decoy', { sourceUrl: 'https://example.com/x20y.png' });
    assert.deepEqual(search('%20'), ['match']);
  });

  it('matches tags containing quotes and backslashes by their decoded value', () => {
    insert('quote', { tags: ['label "primary"'] });
    insert('backslash', { tags: ['brand\\palette'] });
    insert('other', { tags: ['unrelated'] });
    assert.deepEqual(search('label "primary'), ['quote']);
    assert.deepEqual(search('brand\\pal'), ['backslash']);
  });

  it('does not match the JSON punctuation of the stored tag array', () => {
    insert('two-tags', { tags: ['alpha', 'beta'] });
    insert('one-tag', { tags: ['gamma'] });
    assert.deepEqual(search('","'), []);
    assert.deepEqual(search('["'), []);
  });

  it('keeps case-insensitive substring search across every searchable field', () => {
    insert('caption', { caption: 'Hero Banner' });
    insert('ocr', { ocrText: 'Sign up today' });
    insert('title', { sourceTitle: 'Pricing page' });
    insert('url', { sourceUrl: 'https://example.com/pricing' });
    insert('tag', { tags: ['Brand-Kit'] });
    insert('none', { caption: 'unrelated' });
    assert.deepEqual(search('hero'), ['caption']);
    assert.deepEqual(search('SIGN UP'), ['ocr']);
    assert.deepEqual(search('pricing'), ['title', 'url']);
    assert.deepEqual(search('brand-kit'), ['tag']);
  });

  it('ignores missing or corrupt tag arrays', () => {
    insert('corrupt', { caption: 'x' });
    insert('match', { tags: ['palette'] });
    db.prepare('UPDATE library_assets SET tags_json = ? WHERE id = ?').run('[broken', 'corrupt');
    assert.deepEqual(search('palette'), ['match']);
  });
});
