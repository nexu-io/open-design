import { requiresPlatformResolver } from '../../../../packages/opentv-shared/remake-link.ts';
import { resolver } from './resolver.ts';
import { platformFailureDetail, platformFormats } from './platform-import.ts';
import { runCommand } from '../child-processes.ts';
import { lookup } from 'node:dns/promises';
import { createWriteStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, connect, isIP, type Socket, type TcpNetConnectOpts } from 'node:net';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { resolveMediaBinaries } from '../media/ffmpeg.ts';

const DOWNLOAD_IDLE_MS = 120_000;
const DOWNLOAD_TOTAL_MS = 10 * 60_000;
const MAX_UPSTREAM_BYTES = 600 * 1024 * 1024;
const YTDLP_SOCKET_TIMEOUT_SEC = 25;
const YTDLP_RETRIES = 2;
const YTDLP_EXTRACTOR_RETRIES = 1;

// All HTTP responses and CONNECT tunnels in a single download share one counter.
// Count encrypted tunnel bytes too, including retries and separate DASH streams.
export function upstreamBudget(controller: AbortController, progress: () => void, limit = MAX_UPSTREAM_BYTES) {
  let remaining = limit;
  return () => new Transform({
    transform(chunk, _encoding, done) {
      if (chunk.length > remaining) {
        controller.abort(new RemakeError(413, 'MEDIA_TOO_LARGE', 'Video transfer limit exceeded.'));
        done();
        return;
      }
      remaining -= chunk.length;
      progress();
      done(null, chunk);
    },
  });
}

export function resolverEnvironment(env: NodeJS.ProcessEnv, dir: string) {
  const child: NodeJS.ProcessEnv = { HOME: dir, USERPROFILE: dir, TMPDIR: dir, TEMP: dir, TMP: dir };
  for (const key of ['SystemRoot', 'WINDIR', 'LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR']) {
    if (env[key]) child[key] = env[key];
  }
  // Executables are passed as absolute paths. Never search the application's PATH.
  child.PATH = process.platform === 'win32' ? path.join(env.SystemRoot || 'C:\\Windows', 'System32') : '/usr/bin:/bin';
  return child;
}

export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
export const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.m4v', '.mkv']);

export class RemakeError extends Error {
  status: 400 | 404 | 409 | 413 | 415 | 422 | 429 | 502 | 504;
  code: string;
  constructor(status: RemakeError['status'], code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function checkSize(bytes: number) {
  if (bytes > MAX_UPLOAD_BYTES) throw new RemakeError(413, 'MEDIA_TOO_LARGE', 'The media limit is 500 MB.');
}

const blocked = new BlockList();
for (const range of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
]) {
  const [ip, bits] = range.split('/');
  blocked.addSubnet(ip, Number(bits));
}
// Only globally routed IPv6 unicast, excluding transition and documentation ranges.
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
blocked.addSubnet('2001::', 23, 'ipv6');
blocked.addSubnet('2001:db8::', 32, 'ipv6');
blocked.addSubnet('2002::', 16, 'ipv6');
blocked.addSubnet('3fff::', 20, 'ipv6');

function unsafeUrl() {
  return new RemakeError(400, 'UNSAFE_URL', 'Provide a public HTTP or HTTPS video URL.');
}

type Resolve = (host: string, options: { all: true; order: 'ipv4first' }) =>
  Promise<Array<{ address: string; family: number }>>;

async function resolveDestination(raw: string, resolve: Resolve) {
  let url: URL;
  try { url = new URL(raw); } catch { throw unsafeUrl(); }
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      !host || /(^|\.)(localhost|local|internal)$/.test(host)) throw unsafeUrl();
  // URL parses and bounds the port, and strips the protocol's default port.
  const port = Number(url.port);
  if (url.port && port !== 80 && port !== 443 && port < 1024) throw unsafeUrl();
  const family = isIP(host);
  const addresses = family ? [{ address: host, family }] :
    await resolve(host, { all: true, order: 'ipv4first' }).catch(() => { throw unsafeUrl(); });
  if (!addresses.length || addresses.some(({ address }) =>
    isIP(address) === 4 ? blocked.check(address) :
      isIP(address) !== 6 || !globalV6.check(address, 'ipv6') || blocked.check(address, 'ipv6')
  )) throw unsafeUrl();
  return { url, addresses };
}

export async function resolvePublicUrl(raw: string, resolve = lookup) {
  const { url, addresses } = await resolveDestination(raw, resolve);
  return { url, address: addresses[0].address };
}

// A CDN can return several addresses and its first edge can be unreachable.
// Race TCP connections only, using the same checked DNS answer. No new lookup
// and no alternate attempts after a connection (including any HTTP rejection).
export async function platformTunnel(authority: string, resolve: Resolve = lookup): Promise<TcpNetConnectOpts> {
  const { url, addresses } = await resolveDestination('https://' + authority, resolve);
  const records = addresses.slice(0, 4);
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 443),
    autoSelectFamily: true, autoSelectFamilyAttemptTimeout: 1500,
    lookup: (_host, options, done) => {
      if (options.all) done(null, records);
      else done(null, records[0].address, records[0].family);
    },
  };
}

export async function videoLinkCapabilities() {
  return { ytDlpAvailable: !!(await resolver.find()), ytDlpAutoSetup: resolver.autoSetup };
}

// Pin each connection to a checked address. Keep the URL hostname for Host, TLS and SNI.
function requestMedia(url: URL, address: string, signal: AbortSignal) {
  return new Promise<http.IncomingMessage>((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    client.get(url, {
      agent: false, signal, family: isIP(address),
      lookup: (_host, _opts, callback) => callback(null, address, isIP(address)),
    }, resolve).on('error', reject);
  });
}

// yt-dlp follows redirects and obtains additional URLs from the page. Check every
// tunnel and HTTP request at the point of connection, including CDN hosts.
async function downloadPage(url: URL, dir: string, signal: AbortSignal, progress: () => void, meter: () => Transform, onTitle?: (value: string) => void) {
  signal.throwIfAborted();
  const binary = await resolver.ensure().catch(() => {
    throw new RemakeError(502, 'YT_DLP_REQUIRED', 'Could not prepare the video importer. Retry or upload a local file.');
  });
  signal.throwIfAborted();
  progress();
  if (!binary) throw new RemakeError(422, 'YT_DLP_REQUIRED',
    'Could not prepare the platform resolver. Retry or use a direct link or local video.');
  const sockets = new Set<Socket>();
  const proxy = http.createServer(async (req, res) => {
    try {
      const target = await resolvePublicUrl(req.url || '');
      if (signal.aborted || res.destroyed || target.url.protocol !== 'http:') throw unsafeUrl();
      const headers = { ...req.headers, host: target.url.host };
      delete headers['proxy-authorization'];
      const upstream = http.request({
        host: target.address, port: Number(target.url.port || 80), method: req.method, headers,
        path: target.url.pathname + target.url.search, agent: false,
      }, response => {
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.on('error', () => res.destroy());
        response.pipe(meter()).pipe(res);
      });
      upstream.on('error', () => res.destroy());
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
    } catch { res.writeHead(403, 'OpenTV URL blocked').end(); }
  });
  proxy.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
  });
  proxy.on('connect', async (req, socket, head) => {
    try {
      if (!req.url) throw unsafeUrl();
      const target = await platformTunnel(req.url);
      if (socket.destroyed || signal.aborted) throw unsafeUrl();
      const upstream = connect(target, () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) upstream.write(head);
        socket.pipe(upstream);
        upstream.pipe(meter()).pipe(socket);
      });
      upstream.on('error', () => socket.destroy());
      socket.on('close', () => upstream.destroy());
    } catch { socket.destroy(); }
  });
  await new Promise<void>((resolve, reject) => {
    proxy.once('error', reject).listen(0, '127.0.0.1', resolve);
  });
  const disconnect = () => { for (const socket of sockets) socket.destroy(); };
  signal.addEventListener('abort', disconnect, { once: true });
  try {
    signal.throwIfAborted();
    const addr = proxy.address();
    if (!addr || typeof addr === 'string') throw unsafeUrl();
    const { ffmpeg } = await resolveMediaBinaries();
    const { stdout } = await runCommand(binary, [
      ...(ffmpeg ? ['--ffmpeg-location', ffmpeg] : []),
      ...(onTitle ? ['--print', 'after_move:%(title)j', '--no-simulate'] : []),
      '--ignore-config', '--no-plugin-dirs', '--no-playlist', '--no-progress',
      '--proxy', 'http://127.0.0.1:' + addr.port, '--downloader', 'native',
      '--match-filters', '!is_live & !is_upcoming & live_status!=?is_upcoming & duration<=?14400',
      '--no-cache-dir',
      '--socket-timeout', String(YTDLP_SOCKET_TIMEOUT_SEC),
      '--retries', String(YTDLP_RETRIES),
      '--extractor-retries', String(YTDLP_EXTRACTOR_RETRIES),
      '--fragment-retries', String(YTDLP_RETRIES),
      '--max-filesize', '500M', '-f', platformFormats,
      '--merge-output-format', 'mp4', '-o', 'source.%(ext)s', '--', url.href,
    ], { cwd: dir, signal, killSignal: 'SIGKILL',
      env: resolverEnvironment(process.env, dir) });
    signal.throwIfAborted();
    if (onTitle) {
      try {
        const title: unknown = JSON.parse(stdout.trim());
        if (typeof title === 'string' && title.trim()) onTitle(title.trim().slice(0, 240));
      } catch { /* fail-open: Use the page name if this version omits the optional title. */ }
    }
    const file = (await readdir(dir)).find(name =>
      path.parse(name).name === 'source' && VIDEO_EXTENSIONS.has(path.extname(name).toLowerCase()));
    if (!file) throw new Error('Missing download');
    const result = path.join(dir, file);
    checkSize((await stat(result)).size);
    return result;
  } finally {
    signal.removeEventListener('abort', disconnect);
    proxy.close();
    disconnect();
  }
}

export function downloadTimers(controller: AbortController) {
  const deadline = setTimeout(() => controller.abort(), DOWNLOAD_TOTAL_MS);
  const idle = setTimeout(() => controller.abort(), DOWNLOAD_IDLE_MS);
  const progress = () => { idle.refresh(); };
  return { progress, dispose() { clearTimeout(deadline); clearTimeout(idle); } };
}

export async function downloadVideo(raw: string, dir: string, options?: {
  signal?: AbortSignal; onTitle?: (value: string) => void;
}): Promise<string> {
  const controller = new AbortController();
  const signal = options?.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  const { progress, dispose } = downloadTimers(controller);
  const meter = upstreamBudget(controller, progress);
  try {
    for (let redirects = 0; redirects <= 5; redirects++) {
      const { url, address } = await resolvePublicUrl(raw);
      signal.throwIfAborted();
      const ext = path.extname(url.pathname).toLowerCase();
      if (requiresPlatformResolver(url)) {
        return await downloadPage(url, dir, signal, progress, meter, options?.onTitle);
      }
      const response = await requestMedia(url, address, signal);
      try {
        const status = response.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
          raw = new URL(response.headers.location, url).href;
          continue;
        }
        if ([401, 403, 451].includes(status)) throw new RemakeError(422, 'VIDEO_RESTRICTED', 'Access denied.');
        if ([404, 410].includes(status)) throw new RemakeError(422, 'VIDEO_GONE', 'Video unavailable.');
        if (status < 200 || status >= 300) throw new Error('HTTP download failed');
        const mime = response.headers['content-type']?.split(';')[0].toLowerCase() || '';
        if (!VIDEO_EXTENSIONS.has(ext) && !mime.startsWith('video/')) {
          response.destroy();
          return await downloadPage(url, dir, signal, progress, meter, options?.onTitle);
        }
        checkSize(Number(response.headers['content-length']));
        const suffix = VIDEO_EXTENSIONS.has(ext) ? ext :
          mime === 'video/webm' ? '.webm' : mime === 'video/quicktime' ? '.mov' : '.mp4';
        const file = path.join(dir, 'source' + suffix);
        let bytes = 0;
        await pipeline(response, async function* (chunks) {
          for await (const chunk of chunks) {
            progress();
            checkSize(bytes += chunk.length);
            yield chunk;
          }
        }, createWriteStream(file, { flags: 'wx' }), { signal });
        return file;
      } finally { response.destroy(); }
    }
    throw unsafeUrl();
  } catch (error) {
    if (signal.reason instanceof RemakeError) throw signal.reason;
    if (error instanceof RemakeError) throw error;
    if (signal.aborted) throw new RemakeError(504, 'DOWNLOAD_TIMEOUT', 'The video download timed out.');
    const reason = error instanceof Error && 'stderr' in error ? String(error.stderr) : '';
    const detail = platformFailureDetail(reason);
    const { code } = detail;
    const message = {
      DOWNLOAD_TIMEOUT: 'The video download timed out.',
      UNSAFE_URL: 'Blocked video URL.',
      VIDEO_RATE_LIMITED: 'Too many requests. Try again later.',
      VIDEO_LOGIN_REQUIRED: 'The video platform requires sign-in.',
      VIDEO_RESTRICTED: 'The platform declined this request.',
      VIDEO_GONE: 'Video unavailable.',
      VIDEO_UNSUPPORTED: 'Unsupported link.',
      VIDEO_FORMAT_UNAVAILABLE: 'No compatible video format is available.',
      VIDEO_NETWORK_ERROR: 'Could not reach the video site.',
      MEDIA_PROCESSING_FAILED: 'Could not process the downloaded streams.',
      DOWNLOAD_FAILED: 'Could not download the video. Try a direct MP4 URL or local upload.',
    }[code];
    const failure = new RemakeError(code === 'DOWNLOAD_TIMEOUT' ? 504 : 422, code, message);
    throw reason ? Object.assign(failure, detail) : failure;
  } finally {
    dispose();
  }
}
