import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Browser, Page } from 'playwright';

type PreviewResult = {
  status: number | null;
  finalOrigin: string | null;
  outcome: 'ready' | 'sign-in-required' | 'unexpected-destination' | 'unexpected-content' | 'blocked';
};

const headingTimeout = 4_000;
const navigationTimeout = 15_000;

function publicHttpsUrl(value: string): URL {
  const url = new URL(value);
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password || isIP(hostname) ||
      !hostname.includes('.') || /\.(?:localhost|local|internal)$/i.test(hostname)) {
    throw new Error('Use an approved public HTTPS preview URL.');
  }
  return url;
}

async function signInPrompt(page: Page): Promise<boolean> {
  const heading = page.getByRole('heading', { name: /^(?:sign\s*in|log\s*in|login)\b/i }).first();
  return await heading.isVisible() || await page.locator('input[type=password]:visible').count() > 0;
}

export async function checkPreview(browser: Browser, url: URL, expectedHeading: string): Promise<PreviewResult> {
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
  try {
    const page = await context.newPage();
    let status: number | null = null;
    page.on('response', response => {
      const request = response.request();
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) status = response.status();
    });
    const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: navigationTimeout });
    status = response?.status() ?? status;
    const firstOrigin = new URL(page.url()).origin;
    if (firstOrigin !== url.origin) return { status, finalOrigin: firstOrigin, outcome: 'unexpected-destination' };
    if (status === 401 || status === 403) {
      return { status, finalOrigin: firstOrigin, outcome: await signInPrompt(page) ? 'sign-in-required' : 'blocked' };
    }
    if (status === null || status < 200 || status >= 300) return { status, finalOrigin: firstOrigin, outcome: 'blocked' };

    const marker = page.getByRole('heading', { name: expectedHeading, exact: true });
    await marker.first().waitFor({ state: 'visible', timeout: headingTimeout }).catch(() => {});
    const finalOrigin = new URL(page.url()).origin;
    if (finalOrigin !== url.origin) return { status, finalOrigin, outcome: 'unexpected-destination' };
    if (status === 401 || status === 403) {
      return { status, finalOrigin, outcome: await signInPrompt(page) ? 'sign-in-required' : 'blocked' };
    }
    if (status === null || status < 200 || status >= 300) return { status, finalOrigin, outcome: 'blocked' };
    if (await marker.count() === 1 && await marker.isVisible()) return { status, finalOrigin, outcome: 'ready' };
    return { status, finalOrigin, outcome: await signInPrompt(page) ? 'sign-in-required' : 'unexpected-content' };
  } catch {
    return { status: null, finalOrigin: null, outcome: 'blocked' };
  } finally {
    await context.close();
  }
}

async function main(args: string[]): Promise<void> {
  const [rawUrl, expected, provider, ...extra] = args;
  let url: URL;
  try {
    if (!rawUrl || !expected?.trim() || (provider && provider !== '--cloudbrowser') || extra.length) {
      throw new Error('Missing or invalid arguments');
    }
    url = publicHttpsUrl(rawUrl);
  } catch {
    console.error('Usage: node check-preview.ts <public-https-preview-url> <expected-heading> [--cloudbrowser]');
    process.exitCode = 2;
    return;
  }

  let browser: Browser | undefined;
  try {
    const require = createRequire(resolve(process.cwd(), 'package.json'));
    const { chromium } = require('playwright') as typeof import('playwright');
    if (provider === '--cloudbrowser') {
      const endpoint = process.env.CLOUDBROWSER_CDP_URL;
      if (!endpoint || new URL(endpoint).protocol !== 'wss:') {
        console.error('Set CLOUDBROWSER_CDP_URL privately with an existing HTTPS-backed browser WebSocket.');
        process.exitCode = 2;
        return;
      }
      browser = await chromium.connectOverCDP(endpoint, { timeout: navigationTimeout, noDefaults: true });
    } else {
      browser = await chromium.launch({ channel: 'chrome' });
    }

    const result = await checkPreview(browser, url, expected.trim());
    console.log(JSON.stringify(result));
    process.exitCode = result.outcome === 'ready' ? 0 : 1;
  } catch {
    console.log(JSON.stringify({ status: null, finalOrigin: null, outcome: 'blocked' }));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main(process.argv.slice(2));
}
