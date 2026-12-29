// Append to the URL path, never to its query or fragment. Preview, SDK and
// direct requests must agree on the exact chat endpoint before sharing history.
export function appendTextPath(url: URL, suffix: '' | 'v1' | 'chat/completions' | 'v1/chat/completions'): URL {
  if (!['http:', 'https:'].includes(url.protocol) || url.href.includes('#')) {
    throw new Error('Invalid text service');
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + (suffix ? '/' + suffix : '');
  return url;
}
