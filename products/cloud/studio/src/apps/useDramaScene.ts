import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { supportsDramaSceneReference } from '../../../shared/drama-ad-video';
import { isModelRunnableOnProvider } from '../../../shared/gateway';
import type { DramaSceneResult } from '../../../shared/workflow-apps';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { useI18n } from '../i18n/I18n';
import { subscribePrivateStorageInvalidation } from '../motion/swrCache';
import { dramaVideoWarning, type DraftScriptItem, type PlannedDraft } from './dramaAdHelpers';
import type { useDramaAdModels } from './useDramaAdModels';
import {
  generateDramaScene, readDramaScene, WorkflowAppHttpError, WorkflowAppSessionUnavailable,
  type DramaSceneReceipt, type WorkflowAppSessionOwner,
} from './workflowAppsClient';

interface ActiveScene {
  controller: AbortController;
  poll?: () => Promise<void>;
}

interface SceneOptions {
  activeDraft: PlannedDraft | null;
  hasSceneJobs: boolean;
  setDrafts: Dispatch<SetStateAction<DraftScriptItem[]>>;
  owner?: WorkflowAppSessionOwner;
  models: ReturnType<typeof useDramaAdModels>;
  authRequired: boolean;
  submitting: boolean;
  triggerSignIn: (hook: 'studio_generate') => void;
  reportActionError: (error: unknown) => void;
  castUnitUsd?: number;
}

export function useDramaScene(options: SceneOptions) {
  const { t } = useI18n();
  const { activeDraft: draft, models, setDrafts, owner, reportActionError } = options;
  const model = models.selectedImageModel;
  const active = useRef(new Map<string, ActiveScene>());
  useEffect(() => {
    const requests = active.current;
    const abortAll = () => {
      for (const request of requests.values()) request.controller.abort();
    };
    // An authored draft keeps its pinned owner even after its private photos and receipts are cleared.
    const unsubscribe = subscribePrivateStorageInvalidation(leavingAccount => {
      if (leavingAccount) abortAll();
    });
    return () => {
      unsubscribe();
      abortAll();
    };
  }, [owner?.userId, owner?.workspaceId]);

  useVisibilityPolling(async () => {
    await Promise.all(Array.from(active.current.values(), request => request.poll?.()));
  }, { enabled: options.hasSceneJobs, intervalMs: 2500, immediate: false });

  const warning = models.modelCheckWarning ??
    dramaVideoWarning(models.selectedVideoModel, [], t, [], [draft?.aspectRatio ?? '9:16']) ??
    (!model || !models.liveImageModels.some(item => item.id === model.id)
    ? t('Select an available image model.')
    : !supportsDramaSceneReference(models.selectedVideoModel, Boolean(draft?.productPhoto && !draft.templateId))
      ? t('Choose a video model that supports all reference images, including the scene.')
      : undefined);

  const submit = async (description: string, receipt?: DramaSceneReceipt) => {
    if (!draft || options.submitting || active.current.has(draft.id) ||
        draft.sceneJob?.status === 'generating' || draft.scenePhoto?.status === 'uploading') return;
    if (options.authRequired) return options.triggerSignIn('studio_generate');
    if (!receipt) {
      if (warning || !model || draft.sceneJob || (!description.trim() && !draft.script.trim())) return;
      if (models.catalogProviders.length && !isModelRunnableOnProvider(model, models.catalogProviders)) {
        models.openLockedModelGate(model, 'image');
        return;
      }
    }

    const controller = new AbortController();
    const busy = { status: 'generating' as const, controller };
    const { signal } = controller;
    const requestId = receipt?.requestId ?? crypto.randomUUID();
    const request: ActiveScene = { controller };
    active.current.set(draft.id, request);
    const release = () => active.current.delete(draft.id);
    signal.addEventListener('abort', release, { once: true });
    setDrafts(prev => prev.map(d => d.id === draft.id ? { ...d, sceneJob: busy } : d));
    const finish = (patch: Partial<Pick<DraftScriptItem, 'sceneJob' | 'scenePhoto'>>) => {
      signal.removeEventListener('abort', release);
      release();
      setDrafts(prev => prev.map(d => d.sceneJob === busy ? { ...d, sceneJob: undefined, ...patch } : d));
    };
    let jobId = receipt?.jobId;
    const unconfirmed = () => finish({ sceneJob: { status: 'unconfirmed', requestId, jobId } });
    const accept = (result: DramaSceneResult) => {
      if (signal.aborted) return;
      jobId ||= result.jobId;
      if (result.state === 'pending' && jobId) return;
      if (result.state === 'unknown' || result.state === 'pending') return unconfirmed();
      if (result.state !== 'ready') {
        finish({});
        reportActionError(new Error(t('Scene image failed. No automatic retry.')));
        return;
      }
      finish({ scenePhoto: {
        status: 'ready', name: t('Scene image'), reference: result.reference,
        mimeType: result.mimeType, sizeBytes: result.sizeBytes,
      } });
    };
    // A lost response can represent a paid order. All subsequent requests are read-only.
    const check = async () => {
      try {
        accept(await readDramaScene({ requestId, jobId }, signal));
      } catch {
        if (!signal.aborted) unconfirmed();
      }
    };
    try {
      if (receipt) await check();
      else accept(await generateDramaScene({
        description, script: description.trim() ? '' : draft.script, aspectRatio: draft.aspectRatio ?? '9:16',
        imageModel: model!.id, requestId, confirmed: true,
      }, owner, signal));
      if (active.current.get(draft.id) !== request) return;
      const deadline = Date.now() + 5 * 60_000;
      request.poll = async () => {
        if (Date.now() >= deadline) return unconfirmed();
        await check();
      };
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof WorkflowAppSessionUnavailable) {
        finish({});
        reportActionError(error);
      } else if (error instanceof WorkflowAppHttpError && error.status < 500 && error.status !== 408) {
        finish({});
        if (error.reason === 'scene_aspect_ratio') {
          reportActionError(new Error(t('Choose an image model supporting the requested aspect ratio.')));
        } else if (error.reason === 'scene_image_model') {
          reportActionError(new Error(t('Select an available image model.')));
        } else if (error.reason === 'scene_description_length') {
          reportActionError(new Error(t('Enter a shorter scene description.')));
        } else reportActionError(error);
      } else unconfirmed();
    }
  };
  return {
    estimate: options.castUnitUsd,
    warning: options.authRequired ? undefined : warning,
    submit,
    check: () => {
      if (draft?.sceneJob?.status === 'unconfirmed') void submit('', draft.sceneJob);
    },
    dismiss: () => setDrafts(prev => prev.map(d => d.id === draft?.id && d.sceneJob?.status === 'unconfirmed'
      ? { ...d, sceneJob: undefined } : d)),
  };
}
