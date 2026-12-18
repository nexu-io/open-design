// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertContract, checkProduct, createFakeHost } from '@opendesignai/contracts/testing';
import { mount } from '../../shell/App';
import manifest from '../../shell/open-design.json';
import type { WorkbenchFrameElement } from '../../src/platform/hosted-runtime';
import { insideProduct, shellHref, workbenchPrefixes } from '../../shell/paths';

const account = { state: 'signed-in' as const, user: { id: 'fixture' },
  workspace: { id: 'space', name: 'Workspace', role: 'editor' as const } };
const sharedHost = { env: { features: { platformSession: true } }, state: { account } };

describe('OpenDesign shell product', () => {
  beforeEach(() => { vi.stubGlobal('crypto', webcrypto); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('passes the published platform mount, remount and global-effects contract', async () => {
    const report = await checkProduct({
      manifest, host: sharedHost, load: () => ({ mount }),
      async exercise({ element }) {
        const frame = element.querySelector<WorkbenchFrameElement>('iframe')!;
        expect(frame.getAttribute('src')).toBe('/api/design/__od_frame/development/index.html');
        const connection = frame.connectWorkbench!(frame.contentWindow!);
        await connection.storage.write('local', '{"test":"value"}');
        expect(await connection.storage.read('local')).toBe('{"test":"value"}');
        connection.track('design_mount_test', {});
        connection.setLocale('en');
        connection.openSettings();
      },
    });
    assertContract(report);
    expect(report.runtimeChecks?.every(check => check.status !== 'fail')).toBe(true);
  });

  it('waits for an account event without flashing an error or accepting a stale lookup', async () => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const getAccount = vi.fn(async () => {
      await pending;
      return { ok: true as const, data: { state: 'signed-out' } };
    });
    const host = createFakeHost({ product: 'design', ...sharedHost, handlers: { 'session@1': { getAccount } } });
    const el = document.createElement('div');
    document.body.append(el);
    const rendered = vi.fn();
    const mounting = mount(el, host.context()).then(handle => { rendered(); return handle; });
    try {
      await vi.waitFor(() => expect(getAccount).toHaveBeenCalledOnce());
      expect(el.textContent).toBe('');
      expect(rendered).not.toHaveBeenCalled();
      host.emit('session@1', 'accountChanged', account);
      await mounting;
      const frame = el.querySelector<WorkbenchFrameElement>('iframe');
      expect(frame?.connectWorkbench).toBeTypeOf('function');
      finish();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(el.querySelector('iframe')).toBe(frame);
    } finally {
      finish();
      await (await mounting).unmount();
      el.remove();
    }
  });

  it('settles on an unavailable status when the initial session request fails', async () => {
    const host = createFakeHost({ product: 'design', ...sharedHost, handlers: {
      'session@1': { getAccount: () => { throw new Error('offline'); } },
    } });
    const el = document.createElement('div');
    const handle = await mount(el, host.context());
    try {
      expect(el.textContent).toContain('unavailable');
      expect(el.querySelector('iframe')).toBeNull();
    } finally {
      await handle.unmount();
    }
  });

  it.each([
    { ...account, user: { id: '  ' } },
    { ...account, workspace: { ...account.workspace, id: '\t' } },
    { ...account, workspace: { id: 'space', name: 'Workspace' } },
    { ...account, workspace: { ...account.workspace, role: ' ' } },
    { ...account, workspace: { ...account.workspace, role: 'unknown' } },
  ])('rejects an incomplete shell identity %#', async invalid => {
    const host = createFakeHost({ product: 'design', ...sharedHost, handlers: {
      'session@1': { getAccount: () => ({ ok: true, data: invalid }) },
    } });
    const el = document.createElement('div');
    const handle = await mount(el, host.context());
    try {
      expect(el.textContent).toContain('unavailable');
      expect(el.querySelector('iframe')).toBeNull();
    } finally {
      await handle.unmount();
    }
  });

  it('uses a nested mount path and reflects shell account/locale/route changes', async () => {
    const oldPath = location.pathname;
    history.replaceState(null, '', '/studio/design/projects');
    const host = createFakeHost({
      product: 'design', basePath: '/studio/design',
      ...sharedHost,
      handlers: { 'chrome@1': {
        navigate: ({ to }) => {
          history.pushState(null, '', String(to));
          window.dispatchEvent(new PopStateEvent('popstate'));
          return { ok: true, data: null };
        },
      } },
    });
    const el = document.createElement('div');
    document.body.append(el);
    const handle = await mount(el, host.context());
    try {
      const frame = el.querySelector<WorkbenchFrameElement>('iframe')!;
      const connect = frame.connectWorkbench!;
      const bridge = connect(frame.contentWindow!);
      expect(bridge.apiPrefix).toBe('/studio/api/design');
      expect(bridge.assetPrefix).toBe('/studio/api/design/__od_frame/development/');
      expect(bridge.snapshot().href).toBe('/projects');
      await vi.waitFor(() => expect(bridge.snapshot().account.state).toBe('signed-in'));
      const listener = vi.fn();
      const off = bridge.subscribe(listener);
      expect(bridge.snapshot().theme).toBe('light');
      document.documentElement.dataset.theme = 'dark';
      await vi.waitFor(() => expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'dark' })));
      document.documentElement.dataset.theme = 'system';
      await vi.waitFor(() => expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'light' })));
      bridge.signIn();
      await vi.waitFor(() => expect(host.state.chrome).toContainEqual({ method: 'requestSignIn', params: { returnTo: '/studio/design/projects' } }));
      host.emit('i18n@1', 'localeChanged', { locale: 'zh-CN' });
      expect(bridge.snapshot().locale).toBe('zh-CN');
      expect(await bridge.navigate('/design-systems')).toBe(true);
      expect(location.pathname).toBe('/studio/design/design-systems');
      expect(bridge.snapshot().href).toBe('/design-systems');
      expect(listener).toHaveBeenCalled();
      off();
      await expect(bridge.fetch('https://foreign.invalid/studio/api/design/api/health')).rejects.toThrow();
      await handle.unmount();
      expect(el.childElementCount).toBe(0);
      expect(host.activeSubscriptions()).toBe(0);
      expect(() => connect(window)).toThrow();
    } finally {
      await handle.unmount();
      el.remove();
      delete document.documentElement.dataset.theme;
      history.replaceState(null, '', oldPath);
    }
  });

  it.each([false, true])('gates the frame and reports cloud 401 to the shell (enabled=%s)', async (shared) => {
    const host = createFakeHost({
      product: 'design', env: { features: { platformSession: shared } },
      state: { account },
    });
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const el = document.createElement('div');
    document.body.append(el);
    const handle = await mount(el, host.context());
    try {
      if (!shared) {
        expect(el.querySelector('iframe')).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
        return;
      }
      const frame = el.querySelector<WorkbenchFrameElement>('iframe')!;
      const connection = frame.connectWorkbench!(frame.contentWindow!);
      expect((await connection.fetch('/api/design/api/health')).status).toBe(401);
      const signal = fetchMock.mock.calls[0]?.[1]?.signal;
      expect(signal?.aborted).toBe(false);
      await vi.waitFor(() => {
        expect(host.calls.some(call => call.kind === 'invoke' && call.capability === 'session@1' && call.method === 'reportAuthFailure')).toBe(shared);
      });
      await handle.unmount();
      expect(signal?.aborted).toBe(true);
      await expect(connection.fetch('/api/design/api/health')).rejects.toThrow();
    } finally {
      await handle.unmount();
      el.remove();
      vi.unstubAllGlobals();
    }
  });

  it('revokes the frame and partitions storage on shared account/workspace changes', async () => {
    const host = createFakeHost({
      product: 'design', env: { features: { platformSession: true } },
      state: { account },
    });
    const el = document.createElement('div');
    document.body.append(el);
    const handle = await mount(el, host.context());
    const connected = async () => {
      await vi.waitFor(() => expect(el.querySelector<WorkbenchFrameElement>('iframe')?.connectWorkbench).toBeTypeOf('function'));
      const frame = el.querySelector<WorkbenchFrameElement>('iframe')!;
      return { frame, bridge: frame.connectWorkbench!(frame.contentWindow!) };
    };
    try {
      const old = await connected();
      await old.bridge.storage.write('local', 'account-a-value');
      expect(await old.bridge.storage.read('local')).toBe('account-a-value');
      await old.bridge.storage.write('session', 'draft');
      host.emit('session@1', 'accountChanged', { ...account, workspace: { ...account.workspace, id: 'team' } });
      const team = await connected();
      expect(await team.bridge.storage.read('session')).toBeNull();
      expect(await team.bridge.storage.read('local')).toBeNull();
      await team.bridge.storage.write('session', 'team-draft');
      host.emit('session@1', 'accountChanged', { ...account, workspace: { ...account.workspace, id: 'team', role: 'viewer' } });
      const viewer = await connected();
      expect(await viewer.bridge.storage.read('session')).toBeNull();
      expect(() => team.bridge.snapshot()).toThrow();
      host.emit('session@1', 'accountChanged', { ...account, user: { id: 'fixture-b' } });
      const replacement = await connected();
      expect(replacement.frame).not.toBe(old.frame);
      expect(old.frame.isConnected).toBe(false);
      expect(await replacement.bridge.storage.read('local')).toBeNull();
      expect(await old.bridge.navigate('/projects')).toBe(false);
      await expect(old.bridge.fetch('/api/design/api/health')).rejects.toThrow();
      host.emit('session@1', 'accountChanged', { state: 'signed-out' });
      await vi.waitFor(() => expect(el.querySelector('iframe')).toBeNull());
      expect(el.textContent).toContain('Sign in');
      host.emit('session@1', 'accountChanged', { state: 'signed-in', user: account.user });
      await vi.waitFor(() => expect(el.textContent).toContain('unavailable'));
      expect(el.querySelector('iframe')).toBeNull();
      host.emit('session@1', 'accountChanged', account);
      const returned = await connected();
      expect(await returned.bridge.storage.read('local')).toBe('account-a-value');
    } finally {
      await handle.unmount();
      el.remove();
      vi.unstubAllGlobals();
    }
  });

  it('serializes navigation and never grants a wildcard approval after a no-op Back', async () => {
    const previous = location.pathname;
    history.replaceState({ idx: 0 }, '', '/design');
    let busy = false;
    const host = createFakeHost({
      product: 'design', ...sharedHost,
      handlers: { 'chrome@1': {
        navigate: ({ to }) => {
          if (!busy) {
            busy = true;
            window.setTimeout(() => {
              history.pushState({ idx: 1 }, '', String(to));
              busy = false;
              window.dispatchEvent(new PopStateEvent('popstate'));
            }, 15);
          }
          return { ok: true, data: null };
        },
      } },
    });
    const el = document.createElement('div');
    document.body.append(el);
    const handle = await mount(el, host.context());
    try {
      const frame = el.querySelector<WorkbenchFrameElement>('iframe')!;
      const bridge = frame.connectWorkbench!(frame.contentWindow!);
      expect(await bridge.back('/')).toBe(true);
      const guard = vi.fn(async () => false);
      bridge.setLeaveGuard(guard);
      history.pushState({ idx: 1 }, '', '/design/projects');
      window.dispatchEvent(new PopStateEvent('popstate'));
      await vi.waitFor(() => expect(location.pathname).toBe('/design'));
      expect(guard).toHaveBeenCalledTimes(1);
      bridge.setLeaveGuard(null);
      expect(await Promise.all([bridge.navigate('/projects'), bridge.navigate('/design-systems')])).toEqual([true, true]);
      expect(bridge.snapshot().href).toBe('/design-systems');
    } finally {
      await handle.unmount();
      el.remove();
      history.replaceState(null, '', previous);
    }
  });

  it('relays landing prompts only on a live mount without enabling embedded controls', async () => {
    const previous = location.href;
    history.replaceState(null, '', '/design/projects');
    const el = document.createElement('div');
    document.body.append(el);
    const handle = await mount(el, createFakeHost({ product: 'design', basePath: '/design', ...sharedHost }).context());
    try {
      const frame = el.querySelector<WorkbenchFrameElement>('iframe')!;
      const bridge = frame.connectWorkbench!(frame.contentWindow!);
      expect(bridge.snapshot().href).toBe('/projects');
      expect(bridge.embedded).toBe(false);
      const prompt = { type: 'prompt' as const, prompt: 'Design a store', scenario: 'prototype' };
      expect(bridge.onCompanionEvent!(prompt)).toBe(false);
      const events: unknown[] = [];
      el.addEventListener('od:design-companion', event => {
        events.push((event as CustomEvent).detail);
        event.preventDefault();
      });
      expect(bridge.onCompanionEvent!(prompt)).toBe(true);
      expect(bridge.onCompanionEvent!({ type: 'attachments', attachments: [] })).toBe(false);
      expect(bridge.onCompanionEvent!({ type: 'layout', fullscreen: true, collapseNavigation: true })).toBe(false);
      await handle.unmount();
      expect(bridge.onCompanionEvent!(prompt)).toBe(false);
      expect(events).toEqual([prompt]);
    } finally {
      await handle.unmount();
      el.remove();
      history.replaceState(null, '', previous);
    }
  });

  it('scopes companion events to the live mount and restores shell layout on teardown', async () => {
    const el = document.createElement('div');
    document.body.append(el);
    const host = createFakeHost({
      product: 'design', state: sharedHost.state, env: { features: { ...sharedHost.env.features, embedded: true } },
    });
    const handle = await mount(el, host.context());
    try {
      const frame = el.querySelector<WorkbenchFrameElement>('iframe')!;
      const bridge = frame.connectWorkbench!(frame.contentWindow!);
      expect(bridge.embedded).toBe(true);
      const batch = { type: 'attachments' as const, attachments: [] };
      expect(bridge.onCompanionEvent!(batch)).toBe(false);
      const events: unknown[] = [];
      el.addEventListener('od:design-companion', event => {
        events.push((event as CustomEvent).detail);
        event.preventDefault();
      });
      expect(bridge.onCompanionEvent!(batch)).toBe(true);
      const layout = { type: 'layout' as const, fullscreen: true, collapseNavigation: true };
      bridge.onCompanionEvent!(layout);
      await handle.unmount();
      expect(bridge.onCompanionEvent!(batch)).toBe(false);
      expect(events).toEqual([batch, layout, { type: 'layout', fullscreen: false, collapseNavigation: false }]);
    } finally {
      await handle.unmount();
      el.remove();
    }
  });

  it('validates routing and prefixes without fixing the public host', () => {
    expect(workbenchPrefixes('/studio/design')).toEqual({
      apiPrefix: '/studio/api/design', assetPrefix: '/studio/api/design/__od_frame/',
    });
    expect(workbenchPrefixes('/studio/workbench', '/studio/service/design', '/studio/product-assets/design')).toEqual({
      apiPrefix: '/studio/service/design', assetPrefix: '/studio/product-assets/design/',
    });
    expect(() => workbenchPrefixes('/design', '//foreign.invalid')).toThrow();
    expect(() => workbenchPrefixes('/design', '/api/../other')).toThrow();
    expect(insideProduct('/studio/design', '/studio/design/projects?tab=all#file')).toBe('/projects?tab=all#file');
    expect(insideProduct('/studio/design', '/studio/designer')).toBeNull();
    expect(shellHref('/studio/design', '/projects')).toBe('/studio/design/projects');
    expect(() => shellHref('/studio/design', '//other.invalid')).toThrow();
    expect(() => shellHref('/studio/design', '/%2e%2e/settings')).toThrow();
  });
});
