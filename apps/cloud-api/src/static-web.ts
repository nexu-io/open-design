import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

async function canonical(path: string) {
  try {
    return await realpath(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
}

async function lookup(root: string, path: string) {
  const file = await canonical(join(root, path));
  if (!file) return null;
  // An escaping symlink must never be treated as a client-side route.
  if (file !== root && !file.startsWith(root + sep)) return 'blocked' as const;
  return { file, info: await stat(file) };
}

export async function serveWeb(req: IncomingMessage, res: ServerResponse, raw: string, dir: string) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return 404;
  // Decode before normalization so encoded dot segments cannot disappear.
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch (error) {
    if (error instanceof URIError) return 400;
    throw error;
  }
  if (!decoded.startsWith('/') || decoded.includes('\0') || decoded.includes('\\')) return 400;
  const segments = decoded.split('/').filter(part => part && part !== '.');
  if (segments.includes('..')) return 400;
  const [first] = segments;
  if (first === 'auth' || first === 'api' || first === 'artifacts' || first === 'frames' || first === 'metrics') return 404;

  const root = await canonical(dir);
  const index = root && await lookup(root, 'index.html');
  if (index === 'blocked') return 404;
  if (!root || !index || !index.info.isFile()) return 'unavailable';

  const path = segments.join('/');
  let entry = path ? await lookup(root, path) : index;
  if (entry && entry !== 'blocked' && entry.info.isDirectory()) {
    entry = await lookup(root, join(path, 'index.html'));
  }
  if (entry === 'blocked') return 404;
  if (!entry) {
    const accept = req.headers.accept?.toLowerCase();
    if (first === '_next' || extname(path) ||
        (accept && !accept.includes('text/html') && !accept.includes('*/*'))) return 404;
    entry = index;
  }
  if (!entry.info.isFile()) return 404;

  const ext = extname(entry.file).toLowerCase();
  const cache = ext === '.html' ? 'no-cache'
    : path.startsWith('_next/static/') ? 'public, max-age=31536000, immutable'
    : 'public, max-age=3600';
  res.writeHead(200, {
    'Content-Type': mime[ext] ?? 'application/octet-stream',
    'Content-Length': entry.info.size,
    'Cache-Control': cache,
  });
  if (req.method === 'HEAD') res.end();
  else await pipeline(createReadStream(entry.file), res);
  return 200;
}
