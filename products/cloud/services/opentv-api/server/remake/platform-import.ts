// Keep the native downloader's protocol restrictions on every alternative. Bilibili
// and other DASH sites may publish only a portrait stream or non-M4A audio.
const avc = 'bestvideo[ext=mp4][vcodec^=avc]';
const mp4 = 'bestvideo[ext=mp4][vcodec!^=av01]';
const portrait = '[width<=1080][height<=1920]';
const height = '[height<=1080]';
const audio = '+bestaudio[ext=m4a]';
export const platformFormats = '(' + [
  avc + height + audio, avc + portrait + audio, 'best[ext=mp4][vcodec^=avc]',
  mp4 + height + audio, mp4 + portrait + audio, 'best[ext=mp4]',
  avc + height + '+bestaudio', avc + portrait + '+bestaudio', 'best',
].join('/') + ')[protocol~="^(https?|m3u8_native|http_dash_segments)$"]';

// A warning about premium formats may mention login before the real failure.
// Use the same terminal error for classification and diagnostics. Never keep its text.
export function platformFailureDetail(stderr: string) {
  const reason = (stderr.trim().split(/^ERROR:\s*/im).at(-1) ?? '')
    .replace(/https?:\/\/\S+/gi, '').split(/^\s*WARNING:/im, 1)[0];
  const local = /HTTP Error 403: OpenTV URL blocked/i.test(reason);
  const http = !local && /\bHTTP Error ([45]\d\d)\b/i.exec(reason);
  const bili = /\b(?:code|error|bilibili said)\s*[:=]?\s*(-352|-412)\b/i.exec(reason);
  const upstreamStatus = http ? Number(http[1]) : undefined;
  const platformCode = bili ? Number(bili[1]) : undefined;
  const step = local ? 'proxy'
    : /(?:API|JSON) (?:page|metadata)|download JSON/i.test(reason) ? 'api'
    : /webpage|web page/i.test(reason) ? 'page'
    : /video data|fragment|media segment/i.test(reason) ? 'stream'
    : 'resolver';
  const code = local ? 'UNSAFE_URL' as const : classify(reason, upstreamStatus, platformCode);
  return { code, step, upstreamStatus, platformCode } as const;
}

function classify(reason: string, status?: number, platformCode?: number) {
  if (status === 429 || /too many requests|rate[- ]?limit|访问过于频繁/i.test(reason)) return 'VIDEO_RATE_LIMITED';
  if (status === 408 || status === 504 || status === 524) return 'DOWNLOAD_TIMEOUT';
  if (status === 404 || status === 410) return 'VIDEO_GONE';
  if (status && status >= 500) return 'VIDEO_NETWORK_ERROR';
  if (platformCode || status === 403 || status === 412 || status === 418 || status === 451 ||
      /风控|请求被拦截/i.test(reason)) return 'VIDEO_RESTRICTED';
  if (status === 401 || /login required|requires? (?:a )?login|must (?:log|sign) in|请先登录/i.test(reason)) {
    return 'VIDEO_LOGIN_REQUIRED';
  }
  if (/unsupported url/i.test(reason)) return 'VIDEO_UNSUPPORTED';
  if (/requested format is not available|no (?:video )?formats? (?:found|available)/i.test(reason)) return 'VIDEO_FORMAT_UNAVAILABLE';
  if (/timed out|timeout/i.test(reason)) return 'DOWNLOAD_TIMEOUT';
  if (/postprocessing:|ffmpeg (?:failed|not found)/i.test(reason)) return 'MEDIA_PROCESSING_FAILED';
  if (/no video could be found|video (?:is )?not found|deleted|suspended|does not exist|status.*unavailable/i.test(reason)) {
    return 'VIDEO_GONE';
  }
  if (/private video|guest token|nsfw|age[- ]?restricted|protected tweets|authentication required|unable to extract.*(?:twitter|x\.com)|sign in to confirm/i.test(reason)) {
    return 'VIDEO_RESTRICTED';
  }
  if (/unable to download (?:webpage|api page)|connection (?:refused|reset|aborted)|remote end closed|name resolution|network is unreachable|certificate verify failed|proxyerror|tunnel connection failed/i.test(reason)) {
    return 'VIDEO_NETWORK_ERROR';
  }
  return 'DOWNLOAD_FAILED';
}

export function platformFailure(stderr: string) {
  return platformFailureDetail(stderr).code;
}
