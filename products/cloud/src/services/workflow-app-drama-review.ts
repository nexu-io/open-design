import { visualSourceIndices } from '../../shared/drama-ad-visual.ts';
import {
  workflowAssetContentPath,
  type DramaReviewImageEdit,
  type DramaReviewReference,
  type DramaReviewVersions,
  type WorkflowAppRunInput,
  type WorkflowAppRunRecord,
  type WorkflowAppRunState,
  type WorkflowAppTurnaroundState,
} from '../../shared/workflow-apps.ts';
import { CloudError } from '../contracts/errors.ts';
import { upsertStep } from './workflow-app-runner-helpers.ts';

type ImageTarget = DramaReviewImageEdit['target'];

function conflict(message: string): never {
  throw new CloudError('VERSION_CONFLICT', message, { status: 409 });
}

export function checkReviewVersions(run: WorkflowAppRunRecord, expected?: DramaReviewVersions) {
  const { scene, turnaround } = run.state;
  if (!scene && !run.input.generateScene) {
    // Legacy clients did not send a version. New clients pin a standalone cast too.
    if (expected && (expected.scene !== undefined || turnaround?.status !== 'succeeded' ||
        expected.turnaround !== turnaround.version || !turnaround.assetId || !turnaround.versionId)) {
      conflict('The turnaround changed. Review the latest image before confirming.');
    }
    return;
  }
  if (!scene || !turnaround || scene.status !== 'succeeded' || turnaround.status !== 'succeeded' ||
      !scene.assetId || !scene.versionId || !turnaround.assetId || !turnaround.versionId ||
      !expected || expected.scene !== scene.version || expected.turnaround !== turnaround.version ||
      scene.assetId !== run.input.sceneReference?.assetId || scene.versionId !== run.input.sceneReference.versionId) {
    conflict('The images have changed. Review the latest turnaround and scene before confirming.');
  }
}

export function checkReviewBatch(
  runs: readonly WorkflowAppRunRecord[], expected?: Readonly<Record<string, DramaReviewVersions>>,
) {
  if (expected && Object.keys(expected).some(id => !runs.some(run => run.runId === id))) {
    conflict('Some selected runs are no longer awaiting approval. Refresh the queue.');
  }
  for (const run of runs) checkReviewVersions(run, expected?.[run.runId]);
}

export function reviewedSceneInput(input: WorkflowAppRunInput, scene?: WorkflowAppTurnaroundState) {
  // A fresh scene order supersedes the old pin. Keep its version in history,
  // reserving a video reference slot until the new asset is ready.
  if (input.sceneReference && scene && scene.status !== 'succeeded' &&
      (scene.editMode === 'regenerate' || scene.editMode === 'reference')) {
    const next = { ...input, generateScene: true };
    delete next.sceneReference;
    return next;
  }
  if (scene?.status !== 'succeeded' || !scene.assetId || !scene.versionId) return input;
  // This exact version also drives video retries, alternate model checks and clones.
  const next = { ...input, sceneReference: { assetId: scene.assetId, versionId: scene.versionId } };
  delete next.generateScene;
  return next;
}

/** A queued edit can lose model or asset access before a worker picks it up. */
export function failUnsubmittedImageEdit(state: WorkflowAppRunState, error: string) {
  const target = (['turnaround', 'scene'] as const).find(key => {
    const image = state[key];
    // Legacy redraws advance the version without editReferences. Allow a free restore on rejection.
    return image?.status === 'pending' && !image.mediaJobId && (image.editReferences || image.version > 1);
  });
  if (!target) return state;
  return { ...state, [target]: { ...state[target], status: 'failed', error } };
}

export function saveReviewImage(
  state: WorkflowAppRunState,
  target: ImageTarget,
  image: WorkflowAppTurnaroundState,
  createdAt: string,
  mimeType = 'image/png',
): WorkflowAppRunState {
  const { assetId, versionId, version, prompt, feedback, mediaJobId } = image;
  if (!assetId || !versionId) throw new Error('Missing review image reference.');
  const url = workflowAssetContentPath(assetId, versionId);
  const versions = [
    ...(image.versions ?? []).filter(v => v.version !== version),
    { version, prompt, note: feedback, mediaJobId, assetId, versionId, url, createdAt,
      redrawRequirements: image.redrawRequirements, videoDirection: image.videoDirection },
  ];
  const label = (target === 'turnaround' ? 'Turnaround' : 'Scene') + ' V' + version;
  return {
    ...state,
    [target]: { ...image, url, status: 'succeeded', stage: 'completed', progress: 100, versions },
    outputs: {
      ...state.outputs,
      [target]: { slot: target, label, kind: 'image', mimeType, assetId, versionId, url, summary: label },
    },
  };
}

export function imageToReplace(run: WorkflowAppRunRecord, edit: DramaReviewImageEdit) {
  const failed = run.status === 'failed' && run.currentStep === 'turnaround';
  const current = run.state[edit.target];
  if (!(run.status === 'awaiting_confirmation' || failed) || !run.state.plan ||
      !current || current.confirmedAt || current.version !== edit.version ||
      current.status !== (failed ? 'failed' : 'succeeded') ||
      run.state.shots?.some(shot => shot.mediaJobId || shot.status !== 'pending')) {
    conflict('Review image changed or video already started. Refresh before editing.');
  }
  return current;
}

export function reviewReplacement(run: WorkflowAppRunRecord, edit: DramaReviewImageEdit): DramaReviewReference | undefined {
  const image = imageToReplace(run, edit);
  if (edit.action === 'regenerate') return undefined;
  if (edit.action === 'replace') return edit.replacement;
  const chosen = image.versions?.find(v => v.version === edit.restoreVersion && v.version !== image.version);
  if (!chosen?.assetId || !chosen.versionId) conflict('Image version unavailable. Refresh before editing.');
  return { assetId: chosen.assetId, versionId: chosen.versionId };
}

export function updateReviewImage(run: WorkflowAppRunRecord, edit: DramaReviewImageEdit, now: string, mimeType?: string) {
  const current = imageToReplace(run, edit);
  // Always advance the revision even for a restore. A stale modal cannot approve a later upload.
  const version = current.version + 1;
  const versions = current.versions ?? [];
  if (edit.action === 'regenerate') {
    if (!edit.confirmed) conflict('Confirm the image charge before requesting another version.');
    const feedback = edit.feedback?.trim();
    const references = edit.references ?? [];
    const mode = edit.mode ?? (current.status === 'succeeded' && (feedback || references.length)
      ? 'adjust' : references.length ? 'reference' : 'regenerate');
    // Pin the exact displayed version before clearing the output. History can be incomplete
    // or end with a different successful revision after a failed order.
    const editBase = mode === 'adjust' && current.status === 'succeeded' && current.assetId && current.versionId
      ? { assetId: current.assetId, versionId: current.versionId } : undefined;
    if (mode === 'adjust' && !editBase) conflict('The original image is unavailable. Select a new generation instead.');
    const redrawRequirements = mode === 'regenerate' && feedback ? feedback : current.redrawRequirements;
    const instructions = mode === 'regenerate' ? redrawRequirements : feedback;
    // Photo indices are local to each order. Only carry standalone notes to the video.
    const usesPhotos = references.length || (mode === 'regenerate' &&
      visualSourceIndices(run.input, edit.target, run.state.plan?.sceneReferenceIndices).length);
    const videoDirection = usesPhotos ? undefined : instructions;
    const outputs = { ...run.state.outputs };
    delete outputs[edit.target];
    const steps = upsertStep(run.state.steps, 'turnaround', {
      status: 'pending', finishedAt: undefined, error: undefined, summary: 'Regenerating ' + edit.target,
    });
    const state: WorkflowAppRunState = {
      ...run.state,
      [edit.target]: {
        version, versions, prompt: '', status: 'pending', feedback: instructions, editReferences: references,
        editMode: mode, editBase, redrawRequirements, videoDirection,
      },
      outputs,
      steps: upsertStep(steps, 'confirm_turnaround', { status: 'pending', finishedAt: undefined }),
    };
    // A manual repair cancels auto-render consent, even if the original order used auto.
    const input = edit.target === 'scene' ? reviewedSceneInput(run.input, state.scene) : run.input;
    return { input, state, review: 'pending' as const };
  }
  const replacement = reviewReplacement(run, edit)!;
  const restored = edit.action === 'restore' ? versions.find(v => v.version === edit.restoreVersion) : undefined;
  const state = saveReviewImage(run.state, edit.target, {
    ...replacement, version, versions, status: 'succeeded', prompt: restored?.prompt ?? '',
    feedback: restored?.note, editReferences: [], redrawRequirements: restored?.redrawRequirements,
    videoDirection: restored?.videoDirection,
  }, now, mimeType);
  const ready = state.turnaround?.status === 'succeeded' && (!state.scene || state.scene.status === 'succeeded');
  const steps = upsertStep(state.steps, 'turnaround', {
    status: ready ? 'succeeded' : 'failed', finishedAt: now, error: undefined,
  });
  return {
    input: reviewedSceneInput(run.input, state.scene),
    state: { ...state, steps: upsertStep(steps, 'confirm_turnaround', {
      status: ready ? 'awaiting_confirmation' : 'pending', finishedAt: undefined,
    }) },
    review: ready ? 'ready' as const : 'pending' as const,
  };
}
