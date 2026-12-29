// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesignScenarioId } from '../../../shared/design-project';
import { trackV2WorkLoadFinished } from '../motion/trackingV2';
import { useDesignPreviewLoadTracking } from './useDesignPreviewLoadTracking';

vi.mock('../motion/trackingV2', () => ({
  trackV2ElementClicked: vi.fn(),
  trackV2WorkLoadFinished: vi.fn(),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface HarnessProps {
  projectId: string;
  project: { id: string; scenario: DesignScenarioId; revision: string } | null;
  previewFile?: string;
  previewVersionId?: string | null;
  reloadNonce?: number;
  effectiveViewMode?: string;
  hasPreviewSource?: boolean;
  loading: boolean;
  error: string | null;
  onReady: (api: { onPreviewLoad: () => void }) => void;
}

function TrackingHarness(props: HarnessProps) {
  const api = useDesignPreviewLoadTracking({
    projectId: props.projectId,
    project: props.project,
    previewFile: props.previewFile ?? 'index.html',
    previewVersionId: props.previewVersionId ?? null,
    reloadNonce: props.reloadNonce ?? 0,
    effectiveViewMode: props.effectiveViewMode ?? 'preview',
    hasPreviewSource: props.hasPreviewSource ?? Boolean(props.project),
    loading: props.loading,
    error: props.error,
  });
  props.onReady(api);
  return null;
}

describe('useDesignPreviewLoadTracking', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latestApi: { onPreviewLoad: () => void } = { onPreviewLoad: () => {} };

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const renderProps = (props: Omit<HarnessProps, 'onReady'>) => {
    act(() => {
      root.render(
        <TrackingHarness
          {...props}
          onReady={api => {
            latestApi = api;
          }}
        />,
      );
    });
  };

  it('does not retarget an unsettled load on project switch and emits cancelled for project A', () => {
    const projectA = { id: 'proj-a', scenario: 'deck' as const, revision: 'rev-a1' };
    const projectB = { id: 'proj-b', scenario: 'prototype' as const, revision: 'rev-b1' };

    renderProps({ projectId: 'proj-a', project: projectA, loading: false, error: null });
    expect(trackV2WorkLoadFinished).not.toHaveBeenCalled();

    // Switch to project B while A's iframe is still unsettled and useDesignProject still holds stale projectA.
    renderProps({ projectId: 'proj-b', project: projectA, loading: true, error: null });

    expect(trackV2WorkLoadFinished).toHaveBeenCalledTimes(1);
    expect(trackV2WorkLoadFinished).toHaveBeenLastCalledWith(
      expect.objectContaining({
        work_id: 'proj-a',
        load_scene: 'studio_preview',
        is_owner_view: true,
        outcome: 'cancelled',
      }),
      expect.objectContaining({ studio: 'design', workType: 'ppt' }),
    );

    // Project B finishes loading metadata and its iframe loads.
    renderProps({ projectId: 'proj-b', project: projectB, loading: false, error: null });
    act(() => latestApi.onPreviewLoad());

    expect(trackV2WorkLoadFinished).toHaveBeenCalledTimes(2);
    expect(trackV2WorkLoadFinished).toHaveBeenLastCalledWith(
      expect.objectContaining({
        work_id: 'proj-b',
        load_scene: 'studio_preview',
        outcome: 'success',
      }),
      expect.objectContaining({ studio: 'design', workType: 'prototype' }),
    );
  });

  it('does not emit a failure event for background refresh errors after preview settled success', () => {
    const projectA = { id: 'proj-a', scenario: 'website' as const, revision: 'rev-a1' };

    renderProps({ projectId: 'proj-a', project: projectA, loading: false, error: null });
    act(() => latestApi.onPreviewLoad());
    expect(trackV2WorkLoadFinished).toHaveBeenCalledTimes(1);
    expect(trackV2WorkLoadFinished).toHaveBeenLastCalledWith(
      expect.objectContaining({ work_id: 'proj-a', outcome: 'success' }),
      expect.objectContaining({ studio: 'design', workType: 'website' }),
    );

    // Background visibility poll fails after project already loaded and preview settled.
    renderProps({ projectId: 'proj-a', project: projectA, loading: false, error: 'Background refresh failed' });
    expect(trackV2WorkLoadFinished).toHaveBeenCalledTimes(1);
  });

  it('emits a single failure when initial project load fails and does not poison a subsequent project switch', () => {
    renderProps({ projectId: 'proj-fail', project: null, loading: true, error: null });
    renderProps({ projectId: 'proj-fail', project: null, loading: false, error: 'Project not reachable' });

    expect(trackV2WorkLoadFinished).toHaveBeenCalledTimes(1);
    expect(trackV2WorkLoadFinished).toHaveBeenLastCalledWith(
      expect.objectContaining({
        work_id: 'proj-fail',
        outcome: 'failure',
        failure_code: 'network_error',
        failure_category: 'upstream',
      }),
      expect.objectContaining({ studio: 'design', workType: 'design' }),
    );

    // Switching to proj-next while useDesignProject still holds stale error before loading starts must not fail proj-next.
    renderProps({ projectId: 'proj-next', project: null, loading: false, error: 'Project not reachable' });
    expect(trackV2WorkLoadFinished).toHaveBeenCalledTimes(1);

    // Once proj-next loads and its iframe finishes, it emits success cleanly.
    const projectNext = { id: 'proj-next', scenario: 'prototype' as const, revision: 'rev-n1' };
    renderProps({ projectId: 'proj-next', project: projectNext, loading: false, error: null });
    act(() => latestApi.onPreviewLoad());
    expect(trackV2WorkLoadFinished).toHaveBeenCalledTimes(2);
    expect(trackV2WorkLoadFinished).toHaveBeenLastCalledWith(
      expect.objectContaining({ work_id: 'proj-next', outcome: 'success' }),
      expect.objectContaining({ studio: 'design', workType: 'prototype' }),
    );
  });

  it('settles an active unsettled iframe load as failure when error arrives mid-load without emitting cancelled on unmount', () => {
    const projectA = { id: 'proj-a', scenario: 'prototype' as const, revision: 'rev-a1' };
    renderProps({ projectId: 'proj-a', project: projectA, loading: false, error: null });
    renderProps({ projectId: 'proj-a', project: projectA, loading: false, error: 'Iframe load failed' });

    expect(trackV2WorkLoadFinished).toHaveBeenCalledTimes(1);
    expect(trackV2WorkLoadFinished).toHaveBeenLastCalledWith(
      expect.objectContaining({
        work_id: 'proj-a',
        outcome: 'failure',
        failure_code: 'network_error',
        failure_category: 'upstream',
      }),
      expect.objectContaining({ studio: 'design', workType: 'prototype' }),
    );

    // Unmounting after failure settlement must not emit a duplicate cancelled event.
    act(() => root.unmount());
    expect(trackV2WorkLoadFinished).toHaveBeenCalledTimes(1);
  });
});
