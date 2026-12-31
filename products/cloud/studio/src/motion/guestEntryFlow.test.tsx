// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { MotionStudioPage } from './MotionStudioPage';
import { consumeSuperAgentHandoff } from './superAgentHandoff';
import { setPrivateSwrIdentity } from './swrCache';
import { TemplateLibraryDialog } from './TemplateLibraryDialog';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { preloadEntitlementPromoModal } from './EntitlementModalHost';
import * as trackingV2 from './trackingV2';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { captureGuestEvents } from './guestComposerTrackingTestUtils';
import { collectOneTapAttribution } from './googleOneTap';
import { buildLoginUrl } from './accountLogin';
import { WorkspaceFrame } from './WorkspaceFrame';
import { subscribeEntitlementModal, type EntitlementModalRequest } from './entitlementModalBus';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';
import {
  cancelAuthPendingIntent,
  clearAuthPendingDraft,
  consumeAuthCancelledFromUrl,
  readAuthPendingDraft,
  saveAuthPendingDraft,
} from './authRecoveryStore';
import type { GalleryTemplate } from '../../../shared/catalog';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('./useCoveredTemplates', async (importOriginal) => ({
  ...await importOriginal<typeof import('./useCoveredTemplates')>(),
  readCachedCoveredTemplates: () => null,
  useCoveredTemplates: () => ({
    catalog: [],
    firstPage: { items: [], total: 0 },
    failed: false,
    retry: vi.fn(),
  }),
}));

const editableTemplate: GalleryTemplate = {
  id: 'custom-agents',
  title: 'Custom Agents.',
  description: 'Editable template',
  kind: 'builtin',
  collection: 'builtin',
  tags: [],
  duration: 10,
  width: 1920,
  height: 1080,
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setCachedCloudDisklessMode(true);
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/motion');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setCachedCloudDisklessMode(null);
  clearAuthPendingDraft();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Guest creation entry points (OPEND-5648)', () => {
  it.each(['/agent', '/studio/agent'])('pairs one creator arrival with OIDC and One Tap on %s', async path => {
    if (path.startsWith('/studio/')) {
      document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
        origin: 'https://open-design.ai', pagePrefix: '/studio', apiPrefix: '/studio/_api/site',
        authPrefix: '/studio/_api/game', assetPrefix: '/studio-assets/game',
      }));
    }
    resetPublicBaseCache();
    onTestFinished(() => {
      document.querySelector('meta[name="od-public-base"]')?.remove();
      resetPublicBaseCache();
    });
    const utm = { utm_source: 'demo', utm_medium: 'creator', utm_campaign: 'launch', utm_content: 'clip' };
    const query = new URLSearchParams({ ...utm, ref: 'invite_1', shareId: 'post', channel: 'qr' });
    history.replaceState(null, '', path + '?' + query);
    const events = captureGuestEvents();
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <WorkspaceFrame waitForSaves={async () => {}} onNavigate={vi.fn()}><div /></WorkspaceFrame>
      </I18nProvider>,
    ));
    trackingV2.setTrackingV2SessionIdentity({ signedIn: false });
    expect((await events()).filter(packet => packet.event_name === 'page_viewed')).toMatchObject([{
      surface: 'cloud_web', properties: { page: 'home', ...utm, referral_code: 'invite_1' },
    }]);
    history.replaceState(null, '', path);
    const login = new URL(buildLoginUrl(), location.origin);
    expect(login.pathname).toBe(path === '/agent' ? '/auth/login' : '/studio/_api/game/auth/login');
    expect(Object.fromEntries(login.searchParams)).toMatchObject({ ...Object.fromEntries(query), returnTo: '/agent' });
    expect(collectOneTapAttribution()).toMatchObject({
      referralCode: 'invite_1', shareId: 'post', channel: 'qr',
      attribution: { utmSource: 'demo', utmMedium: 'creator', utmCampaign: 'launch', utmContent: 'clip' },
    });
  });

  it.each(['verified', 'no account', 'cancelled', 'another tab'])('guards the Motion scene handoff after login (%s)', async outcome => {
    const requests: EntitlementModalRequest[] = [];
    const unsubscribe = subscribeEntitlementModal(request => requests.push(request));
    const onOpenAgent = vi.fn();
    const chrome = { guestMode: true, workspace: { projects: [] } } as unknown as WorkspaceChrome;
    try {
      setPrivateSwrIdentity(null);
      consumeSuperAgentHandoff();
      await act(async () => root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <MotionStudioPage active={false} editorDisabled={false} onOpenEditor={vi.fn()} onOpenAgent={onOpenAgent} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      ));
      await act(async () => host.querySelector<HTMLButtonElement>('.om-motion-scene')!.click());
      expect(requests).toHaveLength(1);
      const request = requests[0]!;
      await act(async () => {
        if (outcome === 'cancelled') cancelAuthPendingIntent();
        if (outcome !== 'no account') setPrivateSwrIdentity({ userId: 'scene-user', workspaceId: 'scene-workspace' });
        if (outcome === 'another tab') return;
        await request.onAuthSuccess?.();
        await request.onAuthSuccess?.();
      });
      const opened = outcome === 'verified' || outcome === 'no account';
      expect(onOpenAgent).toHaveBeenCalledTimes(opened ? 1 : 0);
      const handoff = consumeSuperAgentHandoff();
      if (opened) expect(handoff).toMatchObject({ mode: 'motion', autoSend: outcome === 'verified' });
      else expect(handoff).toBeNull();
    } finally {
      unsubscribe();
      cancelAuthPendingIntent();
      setPrivateSwrIdentity(null);
    }
  });

  it('keeps Open Motion Editor and New project enabled for guests and routes clicks into login intent', async () => {
    const startGuestSignIn = vi.fn();
    const onOpenEditor = vi.fn(() => startGuestSignIn({ action: 'open_editor' }));
    const create = vi.fn();

    const chrome = {
      workspace: {
        projects: [],
        activeProjectId: null,
        trashedProjects: [],
        sessions: [],
        session: undefined,
        status: null,
        authRequired: true,
        busy: false,
        actingRef: { current: false },
        navigationError: null,
        connectionError: '',
        error: '',
        errorSource: 'connection' as const,
        checkingConnection: false,
        retryConnection: vi.fn(),
        open: vi.fn(),
        followActiveProject: vi.fn(),
        create,
        home: vi.fn(),
        rename: vi.fn(),
        startSession: vi.fn(),
        openSession: vi.fn(),
        createArtifact: vi.fn(),
        renameSession: vi.fn(),
        clearError: vi.fn(),
      },
      switchingDisabled: false,
      guestMode: true,
      startGuestSignIn,
      saveState: '',
      openLibrary: vi.fn(),
      openConnections: vi.fn(),
      openModelSettings: vi.fn(),
      openHome: vi.fn(),
      openAssets: vi.fn(),
      assetsOpen: false,
      openSkills: vi.fn(),
      skillsOpen: false,
      toggleSidebar: vi.fn(),
      sidebarOpen: false,
      navigationCollapsed: true,
      registerEditor: vi.fn(),
      beforeViewChange: async () => {},
    } as unknown as WorkspaceChrome;

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <WorkspaceChromeContext.Provider value={chrome}>
            <MotionStudioPage active editorDisabled={false} onOpenEditor={onOpenEditor} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });

    const buttons = [...host.querySelectorAll<HTMLButtonElement>('button')];
    const openEditorBtn = buttons.find(btn => btn.textContent?.includes('打开 Motion 编辑器'));
    const newProjectBtn = buttons.find(btn => btn.getAttribute('aria-label') === '新建项目');

    expect(openEditorBtn).toBeDefined();
    expect(openEditorBtn?.disabled).toBe(false);
    expect(newProjectBtn).toBeDefined();
    expect(newProjectBtn?.disabled).toBe(false);

    await act(async () => {
      openEditorBtn!.click();
    });
    expect(startGuestSignIn).toHaveBeenCalledWith({ action: 'open_editor' });

    await act(async () => {
      newProjectBtn!.click();
    });
    expect(startGuestSignIn).toHaveBeenCalledWith({ action: 'create_project' });
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps Open and edit enabled on editable templates for guests and triggers guest login with an idempotency key', async () => {
    const onGuestTemplateSignIn = vi.fn();
    const onPrepareTemplate = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ items: [editableTemplate], total: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <TemplateLibraryDialog
            open
            detailOnly
            initialTemplate={editableTemplate}
            templateId={editableTemplate.id}
            busy={false}
            openingDisabled={false}
            guestMode
            onGuestTemplateSignIn={onGuestTemplateSignIn}
            onPrepareTemplate={onPrepareTemplate}
            error=""
            onClose={() => {}}
            onOpen={() => {}}
          />
        </I18nProvider>,
      );
    });

    const openEditBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find(btn =>
      btn.textContent?.includes('打开并编辑'),
    );
    expect(openEditBtn).toBeDefined();
    expect(openEditBtn?.disabled).toBe(false);

    await act(async () => {
      openEditBtn!.click();
    });

    expect(onGuestTemplateSignIn).toHaveBeenCalledTimes(1);
    const [templateId, requestId] = onGuestTemplateSignIn.mock.calls[0] as [string, string];
    expect(templateId).toBe('custom-agents');
    expect(typeof requestId).toBe('string');
    expect(requestId.length).toBeGreaterThan(8);
    expect(onPrepareTemplate).not.toHaveBeenCalled();
  });

  it('retains a single idempotencyKey for login resume and clears autoResume if login is cancelled', () => {
    const saved = saveAuthPendingDraft({
      action: 'use_template',
      templateId: 'custom-agents',
      returnTo: '/explore?template=custom-agents',
      autoResume: true,
    });
    expect(readAuthPendingDraft()?.autoResume).toBe(true);
    expect(readAuthPendingDraft()?.idempotencyKey).toBe(saved.idempotencyKey);

    window.history.replaceState(null, '', '/explore?template=custom-agents&auth_cancelled=1');
    expect(consumeAuthCancelledFromUrl()).toBe(true);
    expect(window.location.search).toBe('?template=custom-agents');
    expect(readAuthPendingDraft()).toBeNull();
  });

  it('waits for the project catalog before resuming open_editor so existing projects are opened instead of creating a duplicate blank project', async () => {
    window.history.replaceState(null, '', '/motion');
    saveAuthPendingDraft({
      action: 'open_editor',
      returnTo: '/motion',
      autoResume: true,
    });

    let resolveCatalog!: (response: Response) => void;
    const catalogPromise = new Promise<Response>((resolve) => {
      resolveCatalog = resolve;
    });
    const requests: Array<{ url: string; method: string }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      requests.push({ url, method });
      if (url.includes('/motion-api/project/status')) {
        return new Response(
          JSON.stringify({ projectId: 'proj-existing', projectTitle: 'Existing', revision: 'rev-1', exportJob: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/motion-api/projects') && method === 'GET') {
        return catalogPromise;
      }
      if (url.includes('/motion-api/projects/proj-existing/open') && method === 'POST') {
        return new Response(
          JSON.stringify({ projectId: 'proj-existing', projectTitle: 'Existing', revision: 'rev-1', exportJob: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const onNavigate = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceFrame waitForSaves={async () => {}} onNavigate={onNavigate}>
            <div>Editor</div>
          </WorkspaceFrame>
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });

    // Status has resolved, but catalog is still pending: pending intent must NOT be consumed or POST /projects.
    expect(readAuthPendingDraft()?.action).toBe('open_editor');
    expect(requests.some(r => r.url.endsWith('/motion-api/projects') && r.method === 'POST')).toBe(false);

    // Now resolve the delayed catalog containing an existing project.
    await act(async () => {
      resolveCatalog(
        new Response(
          JSON.stringify({
            activeId: 'proj-existing',
            projects: [{ id: 'proj-existing', title: 'Existing' }],
            sessions: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await new Promise(resolve => setTimeout(resolve, 30));
    });

    expect(readAuthPendingDraft()).toBeNull();
    expect(requests.some(r => r.url.endsWith('/motion-api/projects') && r.method === 'POST')).toBe(false);
    expect(requests.some(r => r.url.includes('/motion-api/projects/proj-existing/open') && r.method === 'POST')).toBe(true);
  });

  it('retries a failing auto-resume with the same idempotencyKey, then keeps the intent for manual retry and passes requestId through createArtifact', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.history.replaceState(null, '', '/editor?session=sess-1');
    const saved = saveAuthPendingDraft({
      action: 'use_template',
      templateId: 'custom-agents',
      returnTo: '/editor?session=sess-1',
      autoResume: true,
    });

    let artifactAttempts = 0;
    const artifactBodies: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/motion-api/project/status')) {
        return new Response(
          JSON.stringify({ projectId: 'proj-1', projectTitle: 'P1', revision: 'rev-1', exportJob: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/motion-api/projects') && method === 'GET') {
        return new Response(
          JSON.stringify({ activeId: 'proj-1', projects: [{ id: 'proj-1', title: 'P1' }], sessions: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/motion-api/sessions/sess-1/artifacts') && method === 'POST') {
        artifactAttempts += 1;
        artifactBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        // The initial attempt and all three automatic retries fail; the manual retry succeeds.
        if (artifactAttempts <= 4) {
          return new Response(JSON.stringify({ error: 'Temporary conflict' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({ projectId: 'proj-2', sessionId: 'sess-1', projectTitle: 'Template', revision: 'rev-2', exportJob: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceFrame sessionId="sess-1" waitForSaves={async () => {}} onNavigate={vi.fn()}>
            <div>Editor</div>
          </WorkspaceFrame>
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 40));
    });

    // First auto-resume attempt failed with 500: the intent stays automatic while retries are pending.
    expect(artifactAttempts).toBe(1);
    expect(artifactBodies[0]?.requestId).toBe(saved.idempotencyKey);
    expect(artifactBodies[0]?.templateId).toBe('custom-agents');
    expect(readAuthPendingDraft()?.autoResume).toBe(true);
    expect(host.querySelector('[data-kind="pending_draft"]')).toBeNull();

    for (const delay of [1_000, 3_000, 6_000]) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(delay);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(40);
      });
    }

    // Every automatic retry reused the saved key; after the last one the intent is kept for manual retry.
    expect(artifactAttempts).toBe(4);
    expect(artifactBodies.every(body => body.requestId === saved.idempotencyKey)).toBe(true);
    const retained = readAuthPendingDraft();
    expect(retained?.idempotencyKey).toBe(saved.idempotencyKey);
    expect(retained?.autoResume).toBeUndefined();

    // AuthRecoveryNotice should now offer the manual Continue button.
    const continueBtn = [...host.querySelectorAll<HTMLButtonElement>('[data-kind="pending_draft"] button')].find(btn =>
      btn.textContent?.includes('Continue'),
    );
    expect(continueBtn).toBeDefined();

    await act(async () => {
      continueBtn!.click();
      await new Promise(resolve => setTimeout(resolve, 40));
    });

    // Manual retry succeeds with the exact same idempotencyKey and clears the draft.
    expect(artifactAttempts).toBe(5);
    expect(artifactBodies[4]?.requestId).toBe(saved.idempotencyKey);
    expect(readAuthPendingDraft()).toBeNull();
  });

  it('keeps the project drawer sign-in entry through the modal, CTA click and hosted handoff', async () => {
    await preloadEntitlementPromoModal();
    const viewed = vi.spyOn(trackingV2, 'trackV2ElementViewedWithEntryId');
    const clicked = vi.spyOn(trackingV2, 'trackV2ElementClicked');
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    window.history.replaceState(null, '', '/?project=proj-1');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/motion-api/project/status') || url.endsWith('/motion-api/projects')) {
        return new Response(
          JSON.stringify({ error: 'Authentication required', code: 'UNAUTHORIZED', errorCode: 'auth_required', sessionExpired: false }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <WorkspaceFrame projectId="proj-1" waitForSaves={async () => {}} onNavigate={vi.fn()}>
            <div>Editor</div>
          </WorkspaceFrame>
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 40));
    });

    expect(host.querySelector('[data-testid="project-list-skeleton"]')).toBeNull();
    const guestState = host.querySelector('[data-testid="project-list-guest"]');
    expect(guestState).not.toBeNull();
    expect(guestState?.textContent).toContain('使用 OpenDesign 登录以查看你的项目');
    await act(async () => guestState!.querySelector<HTMLButtonElement>('button')!.click());
    const gate = viewed.mock.calls.find(([event]) => event.area === 'entitlement_gate')?.[0];
    expect(gate).toMatchObject({ hook_id: 'other_hook', entry_id: expect.any(String) });
    expect(clicked).toHaveBeenCalledWith(expect.objectContaining({
      element: 'sign_in', hook_id: gate!.hook_id, entry_id: gate!.entry_id,
    }), expect.anything());
    const login = new URL(String(assign.mock.calls[0]?.[0]), window.location.origin);
    expect(login.pathname).toBe('/auth/login');
    expect(login.searchParams.get('hook_id')).toBe(gate!.hook_id);
    expect(login.searchParams.get('entry_id')).toBe(gate!.entry_id);
  });

  it('reports the button that started guest sign-in: viewing projects is not generation', async () => {
    window.history.replaceState(null, '', '/?project=proj-1');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/motion-api/project/status') || url.endsWith('/motion-api/projects')) {
        return new Response(
          JSON.stringify({ error: 'Authentication required', code: 'UNAUTHORIZED', errorCode: 'auth_required', sessionExpired: false }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    const requests: EntitlementModalRequest[] = [];
    onTestFinished(subscribeEntitlementModal(request => { requests.push(request); }));
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <WorkspaceFrame projectId="proj-1" waitForSaves={async () => {}} onNavigate={vi.fn()}>
            <div>Editor</div>
          </WorkspaceFrame>
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 40));
    });
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="project-list-guest"] button')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="新建项目"]')!.click());
    expect(requests.map(request => request.hookId)).toEqual(['other_hook', 'studio_generate']);
  });
});
