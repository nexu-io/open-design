// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { WebPublishPopover } from './WebPublishPopover';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function flushUi(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  setCachedCloudDisklessMode(null);
  vi.restoreAllMocks();
});

it.each([true, false])('describes read-only Motion project sharing (signed in: %s)', async signedIn => {
  const accountState = signedIn ? 'signed-in' : 'signed-out';
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith(apiUrl('settings/account'))) {
      return jsonResponse({ state: accountState, user: signedIn ? { id: 'u1' } : undefined });
    }
    if (url.includes(apiUrl('web-publish/motion/reel'))) {
      return jsonResponse({
        targetKind: 'motion', targetId: 'reel', title: 'Product Reel',
        accountSignedIn: signedIn, accountState, freshness: 'unknown',
        fileCount: 3, totalBytes: 512, publications: [], deployments: [], active: null,
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover targetKind="motion" targetId="reel" title="Product Reel" />
      </I18nProvider>,
    );
  });
  await act(async () => container!.querySelector<HTMLButtonElement>('.om-web-publish-trigger')!.click());
  await flushUi();

  const popover = document.querySelector('.om-web-publish-popover');
  expect(popover?.textContent).toContain(signedIn
    ? 'Publishes a read-only browser preview of your current saved project. Viewers cannot edit it.'
    : 'Sign in to OpenDesign to publish a read-only browser preview of your current saved project.');
  expect(popover?.textContent).toContain('Publish project preview');
  expect(popover?.textContent).not.toMatch(/video preview|no source code/i);
  if (signedIn) expect(popover?.textContent).toContain('Publish project preview & copy link');
});
