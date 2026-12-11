// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { assertContract, checkProduct, createFakeHost } from '@opendesignai/contracts/testing';
import { mount } from '../../shell/App';
import manifest from '../../shell/open-design.json';
import type { WorkbenchFrameElement } from '../../src/platform/hosted-runtime';
import { insideProduct, shellHref, workbenchPrefixes } from '../../shell/paths';

describe('OpenDesign shell product', () => {
  it('passes the published platform mount, remount and global-effects contract', async () => {
    const report = await checkProduct({
      manifest, load: () => ({ mount }),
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

  it('uses a nested mount path and reflects shell account/locale/route changes', async () => {
    const oldPath = location.pathname;
    history.replaceState(null, '', '/studio/design/projects');
    const host = createFakeHost({
      product: 'design', basePath: '/studio/design',
      state: { account: { state: 'signed-in', user: { id: 'fixture' } }, locale: 'en' },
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
      expect(await bridge.navigate('/design-systems')).toBe(true);
      expect(location.pathname).toBe('/studio/design/design-systems');
      expect(bridge.snapshot().href).toBe('/design-systems');
      expect(listener).toHaveBeenCalled();
      off();
      await expect(bridge.fetch('https://foreign.invalid/studio/api/design/api/health')).rejects.toThrow();
      await handle.unmount();
      expect(el.childElementCount).toBe(0);
      expect(() => connect(window)).toThrow();
    } finally {
      await handle.unmount();
      el.remove();
      history.replaceState(null, '', oldPath);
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
  });
});
