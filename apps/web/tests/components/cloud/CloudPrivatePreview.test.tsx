// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CloudDocument } from '../../../src/components/cloud/CloudDocument';
import { createDesignCloudClient } from '../../../src/providers/design-cloud-client';
import type { ComponentProps } from 'react';

vi.mock('../../../src/components/cloud/CloudPilot', () => ({ CloudPilotSlot: () => null }));
vi.mock('../../../src/components/SketchEditor', () => ({ SketchEditor: () => null }));
vi.mock('../../../src/i18n', () => ({ useI18n: () => ({ locale: 'en', t: (key: string) => key }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const files = {
  'index.html': '<link rel="stylesheet" href="css/main.css"><img src="image.png?v=2"><img src="/api/other">',
  'css/main.css': 'body {background:url(../image.png)} @font-face {src:url(font.woff2)}',
  'css/font.woff2': 'font',
  'image.png': 'image',
};
const client = createDesignCloudClient('team', undefined, 'member');
function editor() {
  const props = {
    cloud: { client, project: { projectId: 'p', capabilities: { canWrite: false } } },
    controller: { readFileText: async () => files['index.html'], readFile: async () => new Response(files['css/main.css']),
      buildFileUrl: (name: string) => '/api/file?workspaceMemberId=member&path=' + name },
    path: 'index.html', manifest: Object.keys(files).map(path => ({ path })), versionId: 'v1', state: {},
  } as unknown as ComponentProps<typeof CloudDocument>;
  return render(<CloudDocument {...props} />);
}

it('reads the historical page and assets via private tickets without exposing bearer URLs to markup', async () => {
  const requests: string[] = [];
  const origin = 'http://preview.localhost';
  const send = vi.fn(async (url: string, init: RequestInit) => {
    if (url === '/api/design/projects/p/preview-token') {
      const { path, versionId } = JSON.parse(String(init.body));
      expect(versionId).toBe('v1');
      expect(new Headers(init.headers).get('x-od-workspace-member-id')).toBe('member');
      requests.push(path);
      return Response.json({ url: origin + '/private/ticket' + requests.length, expiresAt: Date.now() + 120000 });
    }
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer' });
    return new Response(files[requests[Number(url.slice(-1)) - 1] as keyof typeof files]);
  });
  vi.stubGlobal('fetch', send);
  let next = 0;
  const revoke = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:preview-' + ++next;
    static revokeObjectURL = revoke;
  });
  const { container, unmount } = editor();
  await waitFor(() => expect([...requests].sort()).toEqual(Object.keys(files).sort()));
  await waitFor(() => expect(container.querySelector('iframe')?.srcdoc).toContain('blob:preview-'));
  const frame = container.querySelector('iframe')!;
  expect(frame.srcdoc).toMatch(/blob:preview-\d+#\?v=2/);
  expect(frame.srcdoc).not.toMatch(/private\/ticket|workspaceMemberId|['"]self['"]/);
  expect(frame.getAttribute('sandbox')).toBe('allow-same-origin');
  unmount();
  expect(revoke).toHaveBeenCalledTimes(3);
});

const read = () => createDesignCloudClient('w', undefined, 'm').readPreviewFile('p', 'logo.png', { versionId: 'v2' });
const ticket = (url: string) => Response.json({ url, expiresAt: Date.now() + 120000 });

it('falls back to a scoped, version-pinned read when ticket issuance is unavailable', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ error: 'SERVICE_UNAVAILABLE' }, { status: 503 }))
    .mockResolvedValueOnce(new Response('scoped'));
  vi.stubGlobal('fetch', send);
  expect(await (await read()).text()).toBe('scoped');
  expect(send.mock.calls[1]?.[0]).toBe('/api/design/projects/p/file?workspaceId=w&workspaceMemberId=m&filePath=logo.png&versionId=v2');
  expect(new Headers(send.mock.calls[1]?.[1]?.headers).get('x-od-workspace-member-id')).toBe('m');
});

it.each([401, 403, 404, 410])('never retries denied issuance (%i) through the application file API', async status => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('', { status }));
  vi.stubGlobal('fetch', send);
  await expect(read()).rejects.toMatchObject({ status });
  expect(send).toHaveBeenCalledTimes(1);
});

it('does not fall back after a revoked private resource', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(ticket('https://preview.example/private/ticket'))
    .mockResolvedValueOnce(new Response('', { status: 404 }));
  vi.stubGlobal('fetch', send);
  await expect(read()).rejects.toMatchObject({ status: 404 });
  expect(send).toHaveBeenCalledTimes(2);
});

it.each([location.origin + '/private/ticket', 'https://preview.example/private/ticket?next=elsewhere',
  'https://preview.example/s/public', 'http://preview.example/private/ticket',
  'https://user@preview.example/private/ticket'])('rejects invalid issuer responses before GET (%s)', async url => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(ticket(url));
  vi.stubGlobal('fetch', send);
  await expect(read()).rejects.toMatchObject({ code: 'INVALID_PREVIEW' });
  expect(send).toHaveBeenCalledTimes(1);
});
