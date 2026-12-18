// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { scrubBeforeSend } from '../../../src/analytics/scrub';
import { clearExceptionTrackingContext, reportHandledException, setExceptionTrackingContext } from '../../../src/analytics/error-tracking';
import { BrowserApp } from '../../../src/App';
import { CloudMcp } from '../../../src/components/cloud/CloudMcp';
import { mcpCopy } from '../../../src/components/cloud/mcp-copy';
import { LOCALES } from '../../../src/i18n/types';
import { I18nProvider } from '../../../src/i18n';
import { createDesignCloudClient } from '../../../src/providers/design-cloud-client';

const project = '/api/design/projects/p';
const path = project + '/mcp-tokens';
const secret = 'od_mcp_' + 'a'.repeat(43);
const token = { credentialId: crypto.randomUUID(), projectId: 'p', workspaceId: 'w', scopes: ['project.read'],
  createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600000).toISOString(), revokedAt: null };

beforeAll(() => {
  const original = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  return () => { HTMLDialogElement.prototype.showModal = original; };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup({ enabled = true, owner = true, writable = true } = {}) {
  const detail = {
    projectId: 'p', workspaceId: 'w', ownerMemberId: owner ? 'm' : 'peer', isOwner: owner,
    projectMode: writable ? 'editable' : 'archived', entryPath: 'index.html', title: 'Example', visibility: 'team',
    filesManifest: [{ path: 'index.html', contentType: 'text/html', sizeBytes: 0, blobSha256: 'abc' }],
    currentVersionId: 'v1', headRevision: '1', capabilities: { canWrite: writable, canExport: true, canComment: false },
  };
  const requests: RequestInit[] = [];
  const send = vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input, location.origin);
    switch (url.pathname) {
      case '/auth/session': return Response.json({ authenticated: true, mode: 'oidc' });
      case '/api/workspace/context': return Response.json({ context: { workspaceId: 'w', workspaceMemberId: 'm' } });
      case project: return Response.json(detail, { headers: enabled ? { 'X-OD-MCP-Enabled': '1' } : {} });
      case project + '/state': return Response.json({ ...detail, versionCount: 1, openCommentCount: 0 });
      case project + '/file': return new Response('content');
      case project + '/comments':
      case project + '/versions': return Response.json([]);
      case path:
        requests.push(init);
        if (init.method === 'POST') return Response.json({ token, bearer: secret }, { status: 201 });
        return Response.json({ tokens: requests.length > 1 || !writable ? [token] : [] });
      case path + '/' + token.credentialId:
        requests.push(init);
        return Response.json({ token: { ...token, revokedAt: new Date().toISOString() } });
      default: throw new Error('Unexpected request');
    }
  });
  vi.stubGlobal('fetch', send);
  window.history.replaceState(null, '', '/projects/p');
  render(<I18nProvider initial="en"><BrowserApp /></I18nProvider>);
  return { requests, send };
}

const click = async (name: string) => {
  const button = await screen.findByRole('button', { name });
  await act(async () => { fireEvent.click(button); });
};

it.each([{ enabled: false }, { owner: false }])('keeps the editor unchanged without admission or ownership %j', async options => {
  const { requests } = setup(options);
  await screen.findByText('Example');
  expect(screen.queryByText('MCP')).toBeNull();
  expect(requests).toHaveLength(0);
});

it('shows a single secret, forgets it on close, and revokes by ID with the original workspace', async () => {
  const { requests } = setup();
  await screen.findByText('Example');
  expect(requests).toHaveLength(0);
  await click('Connect external MCP');
  expect(screen.getByText(/Bearer <PAT>/)).toBeTruthy();
  await click('Create');
  expect(screen.getAllByText(secret)).toHaveLength(1);
  expect(screen.getByRole('dialog').classList.contains('ph-no-capture')).toBe(true);
  expect(screen.getByText(secret).getAttribute('translate')).toBe('no');
  expect(JSON.stringify([localStorage, sessionStorage]).includes(secret)).toBe(false);
  await click('Close');
  await click('Connect external MCP');
  expect(screen.queryByText(secret)).toBeNull();
  await click('Revoke');
  expect(await screen.findByText(/Revoked/)).toBeTruthy();
  expect(requests.map(r => r.method)).toEqual(['GET', 'POST', 'GET', 'DELETE']);
  expect(JSON.parse(String(requests[1]?.body))).toEqual({ scopes: ['project.read'] });
  for (const request of requests) {
    expect(request).toMatchObject({ redirect: 'error', cache: 'no-store', mode: 'same-origin' });
    expect(new Headers(request.headers).get('x-od-workspace-id')).toBe('w');
    expect(new Headers(request.headers).get('x-od-workspace-member-id')).toBe('m');
  }
});

it('distinguishes project restrictions from granted scopes and still allows revocation', async () => {
  setup({ writable: false });
  await click('Connect external MCP');
  expect(screen.getByText(/temporarily read-only/)).toBeTruthy();
  expect(screen.getByRole('option', { name: 'Read/write' }).hasAttribute('disabled')).toBe(true);
  await click('Revoke');
  expect(await screen.findByText(/Revoked/)).toBeTruthy();
});

it('does not accept admission from a JSON field, a development identity or a missing member', async () => {
  for (const [client, enabled] of [
    [createDesignCloudClient('w'), true], [createDesignCloudClient('w', { userId: 'dev' }, 'm'), true],
    [createDesignCloudClient('w', undefined, 'm'), false],
  ] as const) {
    vi.stubGlobal('fetch', async () => Response.json({ mcpEnabled: true }, {
      headers: enabled ? { 'X-OD-MCP-Enabled': '1' } : {},
    }));
    expect((await client.getProject('p')).mcpEnabled).toBeFalsy();
  }
});

it('discards an outstanding one-time response when leaving the page', async () => {
  const { send } = setup();
  await click('Connect external MCP');
  let resolve!: (value: Response) => void;
  send.mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; }));
  await click('Create');
  const signal = send.mock.lastCall![1].signal;
  await act(async () => { window.dispatchEvent(new Event('pagehide')); });
  expect(signal?.aborted).toBe(true);
  await act(async () => { resolve(Response.json({ token, bearer: secret }, { status: 201 })); });
  expect(screen.queryByRole('dialog')).toBeNull();
  await click('Connect external MCP');
  expect(screen.queryByText(secret)).toBeNull();
});

it('requests write explicitly and displays a safe restriction on denial', async () => {
  const { send } = setup();
  await click('Connect external MCP');
  fireEvent.change(screen.getByRole('combobox', { name: 'Connect external MCP' }), { target: { value: 'write' } });
  send.mockResolvedValueOnce(Response.json({ error: { code: 'INSUFFICIENT_SCOPE', message: 'upstream-content' } }, { status: 403 }));
  await click('Create');
  expect(JSON.parse(String(send.mock.lastCall![1].body))).toEqual({ scopes: ['project.read', 'project.write'] });
  expect(screen.getByRole('alert').textContent).toContain('temporarily read-only');
  expect(document.body.textContent).not.toContain('upstream-content');
});

it.each(LOCALES)('localizes token actions, restrictions and states in %s', async locale => {
  const client = createDesignCloudClient('w', undefined, 'm');
  vi.stubGlobal('fetch', async () => Response.json({ tokens: [
    { ...token, revokedAt: token.createdAt }, { ...token, credentialId: crypto.randomUUID(), expiresAt: '2000-01-01T00:00:00Z' },
  ] }));
  render(<I18nProvider initial={locale}><CloudMcp client={client} projectId="p" writable={false} /></I18nProvider>);
  const [title, info, read, write, restricted, , , revoked, expired] = mcpCopy[locale];
  await click(title);
  const text = screen.getByRole('dialog').textContent;
  for (const message of [title, info, read, write, restricted, revoked, expired]) expect(text).toContain(message);
});

it.each(LOCALES)('offers a localized refresh action after a management failure in %s', async locale => {
  const client = createDesignCloudClient('w', undefined, 'm');
  vi.stubGlobal('fetch', async () => Response.json({}, { status: 503 }));
  render(<I18nProvider initial={locale}><CloudMcp client={client} projectId="p" writable /></I18nProvider>);
  await click(mcpCopy[locale][0]);
  const label = (await screen.findByRole('alert')).querySelector('button')?.textContent;
  expect(label).toBeTruthy();
  expect(label === 'Refresh').toBe(locale === 'en');
});

it('redacts PATs in nested autocapture properties and copy text', () => {
  const text = 'prefix ' + secret + ' / ' + secret + ' suffix';
  const event = scrubBeforeSend({
    uuid: crypto.randomUUID(), event: '$copy_autocapture', properties: { $elements: [{ tag_name: 'code', $el_text: text }],
      $elements_chain: text, copied_text: text, count: 2 },
  });
  expect(JSON.stringify(event).includes(secret)).toBe(false);
  expect(event?.properties.copied_text).toBe('prefix [REDACTED] / [REDACTED] suffix');
  expect(event?.properties.count).toBe(2);
});

it('redacts PATs in the direct exception transport including raw stack frames', () => {
  const send = vi.fn(async (_url: string, _init: RequestInit) => new Response(''));
  vi.stubGlobal('fetch', send);
  try {
    setExceptionTrackingContext({ apiKey: 'test', host: 'https://example.invalid', distinctId: 'test',
      clientType: 'web', osName: 'Linux' });
    const error = new Error('Failed ' + secret);
    error.stack = 'Error\nraw ' + secret;
    reportHandledException(error);
    const body = String(send.mock.lastCall?.[1].body);
    expect(body.includes(secret)).toBe(false);
    expect(JSON.parse(body).properties.$exception_message).toBe('Failed [REDACTED]');
  } finally {
    clearExceptionTrackingContext();
  }
});
