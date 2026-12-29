import type { IncomingHttpHeaders } from 'node:http';

const countryHeaders = ['CF-IPCountry', 'X-Vercel-IP-Country', 'CloudFront-Viewer-Country', 'X-Country-Code'];
export const studioCountryVary = ['Accept-Encoding', ...countryHeaders].join(', ');

function normalizeCountry(value?: string | null): string | undefined {
  const raw = value?.trim();
  if (!raw || !/^[a-z]{2}$/i.test(raw)) return undefined;
  const code = raw.toUpperCase();
  return code === 'XX' ? undefined : code;
}

/** CDN country hints select publishing suggestions in Studio. */
export function detectRequestCountry(req?: { headers: IncomingHttpHeaders | Headers }): string | undefined {
  if (!req?.headers) return undefined;
  const { headers } = req;
  for (const name of countryHeaders) {
    const raw = headers instanceof Headers ? headers.get(name) : headers[name.toLowerCase()];
    const code = normalizeCountry(Array.isArray(raw) ? raw[0] : raw);
    if (code) return code;
  }
  return undefined;
}

export function injectRuntimeCountry(html: string, country?: string): string {
  const code = normalizeCountry(country);
  if (!code) return html;
  const tag = `<script type="application/json" id="__OM_IP_COUNTRY__">${JSON.stringify(code)}</script>`;
  const head = /<head(?:\s[^>]*)?>/i;
  return head.test(html) ? html.replace(head, match => `${match}${tag}`) : `${tag}${html}`;
}
