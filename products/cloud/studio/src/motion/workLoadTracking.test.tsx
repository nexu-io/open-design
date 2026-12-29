// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { MotionApp } from './MotionApp';
import { MotionEditorFrame } from './MotionStudioHost';
import { resolveWorkspaceRoute } from './resolveWorkspaceRoute';
import { trackMotion } from './tracking';
import { trackV2WorkLoadFinished } from './trackingV2';

const navCallbacks = vi.hoisted(() => ({
  onNavigate: null as ((href?: string) => void) | null,
}));

vi.mock('./resolveWorkspaceRoute', async importOriginal => ({
  ...await importOriginal<typeof import('./resolveWorkspaceRoute')>(),
  resolveWorkspaceRoute: vi.fn(),
}));
vi.mock('./MotionProjectEditor', () => ({ preloadMotionProjectEditor: vi.fn() }));
vi.mock('./ArtifactViewer', () => ({
  ArtifactViewer: ({ artifact }: { artifact: { projectId: string } }) => (
    <div data-viewer-project={artifact.projectId} />
  ),
}));
vi.mock('./WorkspaceFrame', () => ({
  WorkspaceFrame: ({
    children,
    onNavigate,
  }: {
    children: React.ReactNode;
    onNavigate?: (href?: string) => void;
  }) => {
    navCallbacks.onNavigate = onNavigate ?? null;
    return <div data-testid="workspace-frame">{children}</div>;
  },
  WorkspaceMenuButton: () => null,
  useWorkspaceChrome: () => ({
    settingsOpen: false,
    registerEditor: vi.fn(),
    workspace: {
      projects: [{ id: 'proj-motion-1', title: 'First' }, { id: 'proj-motion-2', title: 'Second' }],
      status: null,
    },
  }),
  useOptionalWorkspaceChrome: () => ({
    settingsOpen: false,
    registerEditor: vi.fn(),
    workspace: {
      projects: [{ id: 'proj-motion-1', title: 'First' }, { id: 'proj-motion-2', title: 'Second' }],
      status: null,
    },
  }),
}));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('./trackingV2', () => ({ trackV2WorkLoadFinished: vi.fn() }));
vi.mock('./googleOneTap', () => ({ MotionGoogleOneTap: () => null }));
vi.mock('../contexts/StudioContext', () => ({
  useStudioShellContext: () => ({
    projectId: 'proj-motion-2',
    waitForPendingDomEditSaves: async () => {},
    writeBlockedReason: null,
    renderQueue: { isRendering: false, jobs: [] },
    showToast: vi.fn(),
  }),
}));
vi.mock('./MotionHistoryState', () => ({
  MotionHistoryProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useMotionHistoryOperation: () => ({ busy: false }),
}));
vi.mock('./MediaGatewayContext', () => ({
  MediaGatewayProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('../hooks/useStudioAutosave', () => ({ useStudioAutosave: vi.fn() }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('Motion work_load_finished tracking', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    navCallbacks.onNavigate = null;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    history.replaceState(null, '', '/');
  });

  it('measures MotionEditorFrame load duration from mount rather than total page lifetime', () => {
    let now = 600_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    function AdvanceClockBeforeEffect() {
      React.useLayoutEffect(() => {
        now = 600_025;
      }, []);
      return <div>editor</div>;
    }

    act(() => {
      root.render(
        <I18nProvider initialLocale="en">
          <MotionEditorFrame>
            <AdvanceClockBeforeEffect />
          </MotionEditorFrame>
        </I18nProvider>,
      );
    });

    expect(trackV2WorkLoadFinished).toHaveBeenCalledTimes(1);
    expect(trackV2WorkLoadFinished).toHaveBeenCalledWith(
      expect.objectContaining({
        work_id: 'proj-motion-2',
        load_scene: 'studio_preview',
        is_owner_view: true,
        outcome: 'success',
        duration_ms: 25,
      }),
      expect.objectContaining({ studio: 'motion', workType: 'motion' }),
    );
    expect(trackMotion).toHaveBeenCalledWith(
      'studio_load_result',
      expect.objectContaining({ outcome: 'success', duration_ms: 25 }),
    );
  });

  it('tracks Motion route failures per work open after an earlier project already succeeded', async () => {
    let now = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    history.replaceState(null, '', '/editor/proj-motion-1');

    const mockedResolve = vi.mocked(resolveWorkspaceRoute);
    mockedResolve
      .mockImplementationOnce(async () => {
        now = 1_120;
        return {
          sessionId: 'sess-1',
          artifact: { projectId: 'proj-motion-1', title: 'First' },
        } as unknown as Awaited<ReturnType<typeof resolveWorkspaceRoute>>;
      })
      .mockImplementationOnce(async () => {
        now = 50_240;
        throw Object.assign(new Error('Project not found in this workspace'), { status: 404 });
      })
      .mockImplementationOnce(async () => {
        now = 55_310;
        throw Object.assign(new Error('Upstream timeout'), { status: 503 });
      });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <MotionApp />
        </I18nProvider>,
      );
    });
    expect(trackV2WorkLoadFinished).not.toHaveBeenCalled();

    // Switch to a second project 49 seconds later via workspace sidebar navigation; it fails with 404.
    now = 50_000;
    await act(async () => {
      navCallbacks.onNavigate?.('/editor/proj-motion-2');
    });

    expect(trackV2WorkLoadFinished).toHaveBeenCalledTimes(1);
    const firstCall = vi.mocked(trackV2WorkLoadFinished).mock.calls[0];
    expect(firstCall?.[0]).toMatchObject({
      work_id: 'proj-motion-2',
      load_scene: 'studio_preview',
      is_owner_view: true,
      outcome: 'failure',
      failure_code: 'not_found',
      failure_category: 'user',
      duration_ms: 240,
    });
    expect(firstCall?.[1]).toMatchObject({ studio: 'motion', workType: 'motion', traceId: firstCall?.[0].load_id });

    // Navigating to a third project that fails emits another distinct load_id measured from its own open.
    now = 55_000;
    await act(async () => {
      navCallbacks.onNavigate?.('/editor/proj-motion-3');
    });

    expect(trackV2WorkLoadFinished).toHaveBeenCalledTimes(2);
    const secondCall = vi.mocked(trackV2WorkLoadFinished).mock.calls[1];
    expect(secondCall?.[0]).toMatchObject({
      work_id: 'proj-motion-3',
      outcome: 'failure',
      failure_code: 'network_error',
      failure_category: 'upstream',
      duration_ms: 310,
    });
    expect(secondCall?.[0].load_id).not.toBe(firstCall?.[0].load_id);
  });
});
