// The same platform check drives both the setup prompt and the server downloader.
export function requiresPlatformResolver(url: URL) {
  if (/(^|\.)(x|twitter)\.com$/i.test(url.hostname)) {
    return /^\/(?:[a-z0-9_]+|i\/web)\/status(?:es)?\/\d+(?:\/|$)/i.test(url.pathname);
  }
  return !/\.(mp4|mov|webm|m4v|mkv)$/i.test(url.pathname) &&
    /(^|\.)(youtube\.com|youtu\.be|bilibili\.com|b23\.tv|douyin\.com|tiktok\.com|xiaohongshu\.com|xhslink\.com)$/i.test(url.hostname);
}
