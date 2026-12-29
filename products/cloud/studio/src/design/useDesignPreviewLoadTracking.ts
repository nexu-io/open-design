import { useCallback, useEffect, useRef } from 'react';
import type { DesignProjectDetail } from '../../../shared/design-project';
import { designScenarioToV2WorkType } from '../../../shared/cloud-tracking-bridge';
import {
  generateRandomUuid,
  sanitizeSnakeEnum,
  sanitizeV2EntityId,
} from '../../../tracking/v2/contract.ts';
import type { V2WorkType } from '../../../tracking/v2/enums.ts';
import { trackV2ElementClicked, trackV2WorkLoadFinished } from '../motion/trackingV2';

interface ProjectLoadAttempt {
  projectId: string;
  workId: string | undefined;
  workType: V2WorkType;
  loadId: string;
  startedAt: number;
  settled: boolean;
  handedOffToFrame: boolean;
  projectLoaded: boolean;
  staleError: string | null;
}

interface FrameLoadAttempt {
  projectId: string;
  frameKey: string;
  loadId: string;
  startedAt: number;
  settled: boolean;
  workId: string;
  workType: V2WorkType;
}

export function trackDesignEditorElementClick(
  project: Pick<DesignProjectDetail, 'id' | 'scenario'>,
  element: 'export' | 'open_in_editor',
  optionValue: string,
): void {
  const workId = sanitizeV2EntityId(project.id);
  trackV2ElementClicked(
    {
      page: 'work_detail',
      scene: 'design',
      area: 'design_editor',
      element,
      option_value: sanitizeSnakeEnum(optionValue),
      ...(workId ? { work_id: workId } : {}),
    },
    { studio: 'design', workType: designScenarioToV2WorkType(project.scenario) },
  );
}

export function useDesignPreviewLoadTracking(input: {
  projectId: string;
  project: Pick<DesignProjectDetail, 'id' | 'scenario' | 'revision'> | null;
  previewFile: string | undefined;
  previewVersionId: string | null | undefined;
  reloadNonce: number;
  effectiveViewMode: string;
  hasPreviewSource: boolean;
  loading: boolean;
  error: string | null;
}): { onPreviewLoad: () => void } {
  const currentProject = input.project && input.project.id === input.projectId ? input.project : null;
  const workId = sanitizeV2EntityId(currentProject?.id ?? input.projectId);
  const workType = designScenarioToV2WorkType(currentProject?.scenario);
  const frameKey = currentProject
    ? `${currentProject.id}:${input.previewFile}:${input.previewVersionId ?? currentProject.revision}:${input.reloadNonce}`
    : '';
  const shouldTrackFrame =
    input.effectiveViewMode === 'preview' && Boolean(workId) && Boolean(currentProject && input.hasPreviewSource);

  const projectLoadRef = useRef<ProjectLoadAttempt | null>(null);
  if (!projectLoadRef.current || projectLoadRef.current.projectId !== input.projectId) {
    const isProjectSwitch = projectLoadRef.current !== null;
    projectLoadRef.current = {
      projectId: input.projectId,
      workId,
      workType,
      loadId: generateRandomUuid(),
      startedAt: Date.now(),
      settled: false,
      handedOffToFrame: false,
      projectLoaded: false,
      staleError: isProjectSwitch ? input.error : null,
    };
  }
  const projectAttempt = projectLoadRef.current;
  if (input.loading || !input.error || input.error !== projectAttempt.staleError) {
    projectAttempt.staleError = null;
  }
  if (currentProject && projectAttempt.projectId === currentProject.id) {
    projectAttempt.projectLoaded = true;
    projectAttempt.workId = workId;
    projectAttempt.workType = workType;
  }

  const metaRef = useRef({ projectId: input.projectId, workId, workType, frameKey });
  metaRef.current = { projectId: input.projectId, workId, workType, frameKey };

  const frameLoadRef = useRef<FrameLoadAttempt | null>(null);
  // Only refresh identity metadata when the active attempt matches the current frameKey;
  // never retarget an in-flight attempt from a previous project/frame on route switch.
  if (
    frameLoadRef.current
    && !frameLoadRef.current.settled
    && frameLoadRef.current.frameKey === frameKey
    && workId
  ) {
    frameLoadRef.current.workId = workId;
    frameLoadRef.current.workType = workType;
  }

  const settleFrameLoad = useCallback(
    (
      expectedFrameKey: string,
      outcome: 'success' | 'failure' | 'cancelled',
      failure?: { code: 'network_error' | 'not_found' | 'runtime_error'; category: 'user' | 'upstream' | 'product' },
    ) => {
      const state = frameLoadRef.current;
      if (!state || state.settled || state.frameKey !== expectedFrameKey || !state.workId) return;
      state.settled = true;
      if (projectLoadRef.current && projectLoadRef.current.projectId === state.projectId) {
        projectLoadRef.current.settled = true;
      }
      trackV2WorkLoadFinished(
        {
          load_id: state.loadId,
          work_id: state.workId,
          load_scene: 'studio_preview',
          is_owner_view: true,
          outcome,
          ...(outcome === 'failure' && failure
            ? { failure_code: failure.code, failure_category: failure.category }
            : {}),
          duration_ms: Math.max(0, Date.now() - state.startedAt),
        },
        { studio: 'design', workType: state.workType, traceId: state.loadId },
      );
    },
    [],
  );

  useEffect(() => {
    if (!shouldTrackFrame || !frameKey) {
      frameLoadRef.current = null;
      return;
    }
    const meta = metaRef.current;
    if (!meta.workId) return;
    const pendingProject = projectLoadRef.current;
    const adoptInitialAttempt = Boolean(
      pendingProject
      && pendingProject.projectId === meta.projectId
      && !pendingProject.settled
      && !pendingProject.handedOffToFrame,
    );
    if (adoptInitialAttempt && pendingProject) {
      pendingProject.handedOffToFrame = true;
    }
    const state: FrameLoadAttempt = {
      projectId: meta.projectId,
      frameKey,
      loadId: adoptInitialAttempt && pendingProject ? pendingProject.loadId : generateRandomUuid(),
      startedAt: adoptInitialAttempt && pendingProject ? pendingProject.startedAt : Date.now(),
      settled: false,
      workId: meta.workId,
      workType: meta.workType,
    };
    frameLoadRef.current = state;
    return () => {
      if (!state.settled) {
        state.settled = true;
        if (projectLoadRef.current && projectLoadRef.current.projectId === state.projectId) {
          projectLoadRef.current.settled = true;
        }
        trackV2WorkLoadFinished(
          {
            load_id: state.loadId,
            work_id: state.workId,
            load_scene: 'studio_preview',
            is_owner_view: true,
            outcome: 'cancelled',
            duration_ms: Math.max(0, Date.now() - state.startedAt),
          },
          { studio: 'design', workType: state.workType, traceId: state.loadId },
        );
      }
      if (frameLoadRef.current === state) {
        frameLoadRef.current = null;
      }
    };
  }, [shouldTrackFrame, frameKey]);

  useEffect(() => {
    if (!input.error || input.loading) return;
    const currentAttempt = projectLoadRef.current;
    if (!currentAttempt || currentAttempt.projectId !== input.projectId) return;
    if (currentAttempt.staleError !== null && currentAttempt.staleError === input.error) return;

    const activeFrame = frameLoadRef.current;
    if (activeFrame && !activeFrame.settled && activeFrame.projectId === input.projectId) {
      settleFrameLoad(activeFrame.frameKey, 'failure', {
        code: 'network_error',
        category: 'upstream',
      });
      return;
    }

    // Only emit an initial-load failure while the project has not yet loaded or settled;
    // ignore background polling/refresh failures after a project is already open.
    if (currentAttempt.settled || currentAttempt.projectLoaded || currentAttempt.handedOffToFrame) return;
    if (!currentAttempt.workId) return;
    currentAttempt.settled = true;
    trackV2WorkLoadFinished(
      {
        load_id: currentAttempt.loadId,
        work_id: currentAttempt.workId,
        load_scene: 'studio_preview',
        is_owner_view: true,
        outcome: 'failure',
        failure_code: 'network_error',
        failure_category: 'upstream',
        duration_ms: Math.max(0, Date.now() - currentAttempt.startedAt),
      },
      { studio: 'design', workType: currentAttempt.workType, traceId: currentAttempt.loadId },
    );
  }, [input.error, input.loading, input.projectId, settleFrameLoad]);

  const onPreviewLoad = useCallback(() => {
    settleFrameLoad(metaRef.current.frameKey, 'success');
  }, [settleFrameLoad]);

  return { onPreviewLoad };
}
