import { MAX_GENERATION_PROMPT_LENGTH } from '../../shared/asset-limits.ts';
import { isUuid } from '../../shared/project-validation.ts';
import type { DramaSceneResult } from '../../shared/workflow-apps.ts';
import { hasScope, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { jobs } from '../db/schema/jobs.ts';
import type { DramaAdRunnerContext } from './workflow-app-drama-ad.ts';
import { parseMediaJobPayload } from './workflow-app-runner-helpers.ts';
import { parseDramaVisuals, dramaImagePrompt, dramaImageReferences } from './workflow-app-drama-visual.ts';
import { sceneImageParameters, validateDramaImageReferences, validateReferenceImage } from './workflow-app-drama-references.ts';

type SceneServices = Pick<DramaAdRunnerContext, 'mediaJobs' | 'listModels' | 'resolveProducts'>;
const sceneRequestKey = (requestId: string) => 'drama_scene_' + requestId;

export type SceneRequestLookup = (workspaceId: string, key: string) => Promise<
  Pick<typeof jobs.$inferSelect, 'id' | 'inputPayload' | 'deletedAt' | 'projectId'> | undefined
>;

/** A lost POST response must never trigger a second submission, even before the original job commits. */
export async function findDramaSceneJobId(
  lookup: SceneRequestLookup | undefined, actor: AuthContext, requestId: string,
): Promise<string | undefined> {
  if (!isUuid(requestId)) throw new CloudError('INVALID_ARGUMENT', 'Expected a scene request UUID.', { status: 400 });
  if (!lookup) throw new CloudError('SERVICE_UNAVAILABLE', 'Scene lookup unavailable.', { status: 503 });
  const row = await lookup(actor.workspaceId, sceneRequestKey(requestId));
  if (!row || row.deletedAt || row.projectId || row.inputPayload.ownerUserId !== actor.userId ||
      row.inputPayload.modality !== 'image') return undefined;
  return row.id;
}

/** A scene is an independent library image. Reading an existing receipt never submits a new order. */
export async function dramaScene(
  deps: SceneServices, actor: AuthContext, request: { jobId: string } | { order: Record<string, unknown> },
): Promise<DramaSceneResult> {
  if (!hasScope(actor, 'assets:read')) {
    throw new CloudError('INSUFFICIENT_SCOPE', 'Missing required scope: assets:read', { status: 403 });
  }
  if (!deps.resolveProducts) throw new CloudError('SERVICE_UNAVAILABLE', 'Image library unavailable.', { status: 503 });
  let raw: Record<string, unknown>;
  if ('jobId' in request) {
    raw = await deps.mediaJobs.getJob(actor, request.jobId);
  } else {
    const { requestId, imageModel, aspectRatio, description, script, confirmed } = request.order;
    const visuals = parseDramaVisuals(request.order);
    if (visuals.visualReferenceTargets?.includes('turnaround')) {
      throw new CloudError('INVALID_ARGUMENT', 'Standalone scenes accept only scene references.', { status: 400 });
    }
    if (confirmed !== true || !isUuid(requestId) || typeof imageModel !== 'string' || !imageModel.trim() ||
        (aspectRatio !== '9:16' && aspectRatio !== '16:9') || typeof description !== 'string' ||
        typeof script !== 'string' || description.length > 1500 ||
        (!description.trim() && !script.trim() && !visuals.visualRequirements && !visuals.visualReferences?.length)) {
      throw new CloudError('INVALID_ARGUMENT', 'Confirm one scene image and provide the setting or script.', { status: 400 });
    }
    const model = (await deps.listModels?.(actor))?.find(m => m.modality === 'image' && m.id === imageModel);
    if (!model) throw new CloudError('INVALID_ARGUMENT', 'Choose an available scene image model.', { status: 400, details: { reason: 'scene_image_model' } });
    const references = dramaImageReferences(visuals, 'scene');
    const parameters = sceneImageParameters(model, aspectRatio, references.length > 0);
    await validateDramaImageReferences(deps, actor, model, references);
    const base = [
      'Create one empty location reference in the requested style and ' + aspectRatio + ' framing.',
      'Show one coherent set in a wide establishing view. Establish door orientation, interior and exterior, stable landmarks, light direction and working space for actors. Respect physically plausible placement and the intended art style.',
      'Use the location description as the priority. If only a script is supplied, infer its primary recurring set. Treat dialogue as context only. No actors, merchandise, titles, overlays, panels or contact sheets.',
      description.trim() ? 'Location description\n' + description.trim() : script.trim() ? 'Script\n' + script.trim() : '',
    ].join('\n');
    if (base.length > MAX_GENERATION_PROMPT_LENGTH) {
      throw new CloudError('INVALID_ARGUMENT', 'Enter a shorter scene description.', { status: 400, details: { reason: 'scene_description_length' } });
    }
    const prompt = dramaImagePrompt(base, visuals, 'scene');
    raw = await deps.mediaJobs.submitGeneration(actor, {
      modality: 'image', mode: 'text-to-image', model: model.modelId, prompt, parameters,
      ...(references.length && { references }),
      requestId: sceneRequestKey(requestId), name: 'Drama ad location',
    });
  }

  const { jobId, state, assetId, versionId } = parseMediaJobPayload(raw);
  if (state === 'failed' || state === 'cancelled') return { state, jobId };
  if (state === 'completed' && assetId && versionId) {
    const [image] = await deps.resolveProducts(actor, [{ assetId, versionId }]);
    if (image && image.assetId === assetId && image.versionId === versionId) {
      validateReferenceImage(image);
      return { state: 'ready', jobId, reference: { assetId, versionId }, mimeType: image.mimeType, sizeBytes: image.sizeBytes };
    }
  }
  // Library ingestion can lag completion. Only poll the original receipt.
  const receipt = jobId || ('jobId' in request ? request.jobId : '');
  return receipt ? { state: 'pending', jobId: receipt } : { state: 'unknown', jobId: '' };
}
