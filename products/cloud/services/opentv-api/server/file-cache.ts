import type { Stats } from 'node:fs';
import { stat } from 'node:fs/promises';

// Include replacement and metadata changes even when a copy preserves mtime.
export function fileVersion(info: Stats): string {
  return [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join('-');
}

export class FileCache<T> {
  private entries = new Map<string, { version: string; value: T }>();
  private limit: number;
  private cacheable?: (value: T) => boolean;

  constructor(limit: number, cacheable?: (value: T) => boolean) {
    this.cacheable = cacheable;
    this.limit = limit;
  }

  async read(file: string, load: () => Promise<T>, info?: Stats, variant = ''): Promise<T> {
    const version = fileVersion(info ?? await stat(file));
    const key = variant + '\0' + file;
    const cached = this.entries.get(key);
    if (cached?.version === version) {
      this.entries.delete(key);
      this.entries.set(key, cached);
      // Project metadata and asset indexes are mutated by callers.
      return structuredClone(cached.value);
    }
    const value = await load();
    if (this.cacheable && !this.cacheable(value)) return value;
    this.entries.delete(key);
    this.entries.set(key, { version, value: structuredClone(value) });
    if (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!);
    return value;
  }
}

// Weak validators describe the same local file version, not a byte hash.
export function fileValidator(request: Request, info: Stats, cacheControl: string) {
  const etag = 'W/"' + fileVersion(info) + '"';
  // HTTP dates lose fractional seconds. Don't advertise an ambiguous date
  // that a media client could use to resume across two versions of the file.
  const modified = info.mtimeMs % 1000 === 0 ? info.mtime.toUTCString() : undefined;
  const headers = { ETag: etag, 'Cache-Control': cacheControl, ...(modified && { 'Last-Modified': modified }) };
  const tags = request.headers.get('if-none-match');
  const since = request.headers.get('if-modified-since');
  const matches = tags !== null
    ? tags.split(',').some(value => value.trim() === '*' || value.trim().replace(/^W\//, '') === etag.slice(2))
    : since !== null && info.mtimeMs <= Date.parse(since);
  // Weak ETags and dates that could still change in the same second cannot resume a range.
  const ifRange = request.headers.get('if-range');
  const rangeAllowed = ifRange === null || (ifRange === modified && Date.now() - info.mtimeMs >= 1000);
  return { headers, rangeAllowed, response: matches ? new Response(null, { status: 304, headers }) : null };
}
