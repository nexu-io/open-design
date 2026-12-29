// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWorkbenchHost,
  workbenchHost,
  type WorkbenchHost,
} from '../../../packages/opendesign-studio/src/platform/hosted-runtime';
import {
  navigate,
  OpenDesignRouterProvider,
  type OpenDesignRoute,
} from '../../../packages/opendesign-studio/src/router';
import * as accountLogin from '../motion/accountLogin';
import * as directSignIn from '../motion/directSignIn';
import OpenDesignStudioSurface from './OpenDesignStudioSurface';
import { I18nProvider } from '../i18n/I18n';

vi.mock('../../../packages/opendesign-studio/src/components/cloud/useCloudWorkspaceSession', () => ({
  useCloudWorkspaceSession: () => ({
    runtime: {
      session: { authenticated: false, mode: 'oidc', pilotEnabled: false },
      context: null,
    },
    failed: false,
    workspaceRevoked: false,
    recovering: false,
    refresh: vi.fn(async () => {}),
    select: vi.fn(async () => {}),
    logout: vi.fn(async () => {}),
  }),
}));

vi.mock('../../../packages/opendesign-studio/src/components/cloud/CloudWorkspace', () => ({
  CloudWorkspace: () => <div data-testid="mock-cloud-workspace" />,
}));

describe('OPEND-9261 OpenDesign module singleton cleanup on unmount', () => {
  const roots: Array<{ root: Root; host: HTMLDivElement }> = [];

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    installWorkbenchHost(undefined);
  });

  afterEach(async () => {
    while (roots.length > 0) {
      const entry = roots.pop()!;
      await act(async () => {
        entry.root.unmount();
      });
      entry.host.remove();
    }
    installWorkbenchHost(undefined);
  });

  function createMount() {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push({ root, host });
    return {
      root,
      host,
      render: async (next: React.ReactNode) => {
        await act(async () => {
          root.render(next);
        });
      },
      unmount: async () => {
        await act(async () => {
          root.unmount();
        });
        host.remove();
      },
    };
  }

  it('uses the shared login handoff when direct sign-in fails inside Agent', async () => {
    const original = location.href;
    const navigateLogin = vi.spyOn(accountLogin, 'navigateToHostedLogin').mockResolvedValue(true);
    const direct = vi.spyOn(directSignIn, 'startDirectAccountSignIn').mockImplementation(async (_, fallback) => fallback?.());
    try {
      history.replaceState(null, '', '/agent?utm_source=demo&ref=invite_1&shareId=post&channel=qr');
      await createMount().render(
        <I18nProvider>
          <OpenDesignStudioSurface scene="prototype" projectId={null} catalogOnly onNavigateDesign={vi.fn()} />
        </I18nProvider>,
      );
      workbenchHost()!.signIn();
      expect(navigateLogin).toHaveBeenCalledOnce();
      const login = new URL(navigateLogin.mock.calls[0][0], location.origin);
      expect(login.pathname).toBe('/auth/login');
      expect(Object.fromEntries(login.searchParams)).toMatchObject({
        surface: 'cloud_web', studio: 'design', returnTo: location.pathname + location.search,
        utm_source: 'demo', ref: 'invite_1', shareId: 'post', channel: 'qr',
      });
    } finally {
      history.replaceState(null, '', original);
      direct.mockRestore();
      navigateLogin.mockRestore();
    }
  });

  it('releases workbenchHost and OpenDesignRouterProvider activeNavigate when OpenDesignStudioSurface unmounts', async () => {
    const onNavigateDesign = vi.fn();
    const mounted = createMount();
    await mounted.render(
      <I18nProvider>
        <OpenDesignStudioSurface
          scene="prototype"
          projectId={null}
          catalogOnly
          onNavigateDesign={onNavigateDesign}
        />
      </I18nProvider>,
    );

    expect(workbenchHost()).toBeDefined();
    navigate({ kind: 'project', projectId: 'proj_1', fileName: null });
    expect(onNavigateDesign).toHaveBeenCalledTimes(1);

    await mounted.unmount();

    // After unmount, neither module singleton may retain the unmounted surface or its callbacks.
    expect(workbenchHost()).toBeUndefined();
    navigate({ kind: 'project', projectId: 'proj_2', fileName: null });
    expect(onNavigateDesign).toHaveBeenCalledTimes(1);
  });

  it('restores the previous mounted surface bridge and router handler when an overlapping surface unmounts', async () => {
    const outerNavigate = vi.fn();
    const innerNavigate = vi.fn();
    const outer = createMount();
    await outer.render(
      <I18nProvider>
        <OpenDesignStudioSurface
          scene="prototype"
          projectId={null}
          catalogOnly
          onNavigateDesign={outerNavigate}
        />
      </I18nProvider>,
    );
    const outerBridge = workbenchHost() as WorkbenchHost;
    expect(outerBridge).toBeDefined();

    const inner = createMount();
    await inner.render(
      <I18nProvider>
        <OpenDesignStudioSurface
          scene="projects"
          projectId="proj_inner"
          embedded
          onNavigateDesign={innerNavigate}
        />
      </I18nProvider>,
    );
    const innerBridge = workbenchHost() as WorkbenchHost;
    expect(innerBridge).toBeDefined();
    expect(innerBridge).not.toBe(outerBridge);

    navigate({ kind: 'home', view: 'studio' });
    expect(innerNavigate).toHaveBeenCalledTimes(1);
    expect(outerNavigate).toHaveBeenCalledTimes(0);

    await inner.unmount();

    // Unmounting the overlapping inner surface restores the still-mounted outer surface.
    expect(workbenchHost()).toBe(outerBridge);
    navigate({ kind: 'project', projectId: 'proj_after_inner', fileName: null });
    expect(outerNavigate).toHaveBeenCalledTimes(1);
    expect(innerNavigate).toHaveBeenCalledTimes(1);

    await outer.unmount();

    // Once all surfaces unmount, both singletons are cleared completely.
    expect(workbenchHost()).toBeUndefined();
    navigate({ kind: 'project', projectId: 'proj_after_all', fileName: null });
    expect(outerNavigate).toHaveBeenCalledTimes(1);
  });

  it('clears OpenDesignRouterProvider activeNavigate when unmounted standalone', async () => {
    const onNavigate = vi.fn<(next: OpenDesignRoute) => void>();
    const mounted = createMount();
    await mounted.render(
      <OpenDesignRouterProvider route={{ kind: 'home', view: 'studio' }} onNavigate={onNavigate}>
        <div />
      </OpenDesignRouterProvider>,
    );

    navigate({ kind: 'project', projectId: 'p1', fileName: null });
    expect(onNavigate).toHaveBeenCalledTimes(1);

    await mounted.unmount();

    navigate({ kind: 'project', projectId: 'p2', fileName: null });
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it('keeps inner overlapping surface active when outer surface re-renders with fresh callbacks', async () => {
    const outerNavigate1 = vi.fn();
    const outerNavigate2 = vi.fn();
    const innerNavigate = vi.fn();
    const outer = createMount();
    await outer.render(
      <I18nProvider>
        <OpenDesignStudioSurface
          scene="prototype"
          projectId={null}
          catalogOnly
          onNavigateDesign={outerNavigate1}
        />
      </I18nProvider>,
    );

    const inner = createMount();
    await inner.render(
      <I18nProvider>
        <OpenDesignStudioSurface
          scene="projects"
          projectId="proj_inner"
          embedded
          onNavigateDesign={innerNavigate}
        />
      </I18nProvider>,
    );
    const innerBridge = workbenchHost() as WorkbenchHost;
    expect(innerBridge.embedded).toBe(true);

    // Re-rendering the outer surface with new callbacks/props must NOT hijack the inner surface.
    await outer.render(
      <I18nProvider>
        <OpenDesignStudioSurface
          scene="deck"
          projectId={null}
          catalogOnly
          onNavigateDesign={outerNavigate2}
        />
      </I18nProvider>,
    );
    expect(workbenchHost()).toBe(innerBridge);
    expect(workbenchHost()?.embedded).toBe(true);
    navigate({ kind: 'home', view: 'studio' });
    expect(innerNavigate).toHaveBeenCalledTimes(1);
    expect(outerNavigate2).toHaveBeenCalledTimes(0);

    // Once inner unmounts, outer's latest updated callback and bridge become active.
    await inner.unmount();
    expect(workbenchHost()?.embedded).toBe(false);
    navigate({ kind: 'project', projectId: 'proj_after_inner', fileName: null });
    expect(outerNavigate2).toHaveBeenCalledTimes(1);
  });

  it('preserves outer OpenDesignRouterProvider when two overlapping providers share the same handler reference', async () => {
    const sharedNavigate = vi.fn<(next: OpenDesignRoute) => void>();
    const outer = createMount();
    await outer.render(
      <OpenDesignRouterProvider route={{ kind: 'home', view: 'studio' }} onNavigate={sharedNavigate}>
        <div />
      </OpenDesignRouterProvider>,
    );
    const inner = createMount();
    await inner.render(
      <OpenDesignRouterProvider route={{ kind: 'project', projectId: 'p_in', fileName: null }} onNavigate={sharedNavigate}>
        <div />
      </OpenDesignRouterProvider>,
    );

    await inner.unmount();

    // Unmounting inner must NOT remove outer's entry even though both passed `sharedNavigate`.
    navigate({ kind: 'project', projectId: 'p_outer', fileName: null });
    expect(sharedNavigate).toHaveBeenCalledTimes(1);

    await outer.unmount();
    navigate({ kind: 'project', projectId: 'p_none', fileName: null });
    expect(sharedNavigate).toHaveBeenCalledTimes(1);
  });
});
