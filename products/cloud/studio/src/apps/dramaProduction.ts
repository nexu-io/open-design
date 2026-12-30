import { supportsDramaImageReferences, supportsDramaSceneReference } from '../../../shared/drama-ad-video';
import type { LibraryAsset } from '../../../shared/asset-library';
import { assetRequest } from '../motion/assetClient';
import type { Model } from '../../../shared/gateway';
import { generationOptions } from '../../../shared/generation-options';
import { DRAMA_VISUAL_LIMITS, type DramaReviewVersions, type WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import type { Translate } from '../i18n/messages';
import type { DraftProductPhoto, DraftScriptItem, PlannedDraft } from './dramaAdHelpers';

// Reserve room for the cast and any direct product photo before adding an optional scene.
// Never replace a pinned image or start a second order for a pending scene.
export function shouldGenerateScene(draft: PlannedDraft, image?: Model, video?: Model) {
  if (draft.scenePhoto || draft.sceneJob || !supportsDramaSceneReference(video, Boolean(draft.productPhoto && !draft.templateId))) return false;
  const ratios = image && generationOptions(image, Boolean(draft.visualPhotos?.some(p => p.status === 'ready' && p.target === 'scene')))
    ?.fields.find(field => field.key === 'aspect_ratio')?.choices;
  return !ratios?.length || ratios.some(choice => choice.value === (draft.aspectRatio ?? '9:16'));
}

export function needsProductionSettings(draft: PlannedDraft) {
  return Boolean(draft.generateScene || draft.visualPhotos?.length || draft.visualRequirements?.trim() ||
    draft.targetDurationSec !== undefined);
}

export function visualWarning(
  drafts: readonly PlannedDraft[], enabled: boolean | undefined, image: Model | undefined, t: Translate, checkModels = true,
) {
  for (const draft of drafts) {
    const photos = draft.visualPhotos ?? [];
    if ((draft.visualRequirements?.length ?? 0) > DRAMA_VISUAL_LIMITS.maxRequirementChars) {
      return t('Shorten the visual requirements to {max} characters.', { max: DRAMA_VISUAL_LIMITS.maxRequirementChars });
    }
    if (enabled === false && needsProductionSettings(draft)) return t('This server does not support the new production settings yet.');
    if (photos.some(p => p.status === 'uploading')) return t('Uploading reference...');
    const pinned = draft.scenePhoto?.status === 'ready' && !draft.generateScene;
    if (photos.some(p => p.status !== 'ready' && !(pinned && p.status === 'unavailable'))) {
      return t('Replace or remove the flagged references.');
    }
    const ready = photos.filter(p => p.status === 'ready');
    if (new Set(ready.map(p => JSON.stringify(p.reference))).size !== ready.length) return t('Remove duplicate references.');
    if (ready.some(p => !p.target)) return t('Choose a use for each reference image.');
    if (!checkModels) continue;
    const cast = ready.filter(p => p.target === 'turnaround');
    const scene = ready.filter(p => p.target === 'scene');
    if (scene.length && !draft.generateScene && !draft.scenePhoto) {
      return t('Change models or remove the scene references.');
    }
    if (draft.productPhoto?.status === 'ready') cast.push(draft.productPhoto);
    if ((ready.length && !supportsDramaImageReferences(image, cast)) ||
        (draft.generateScene && !supportsDramaImageReferences(image, scene))) {
      return t('Remove references or choose an image model that supports them.');
    }
  }
}

export function reviewVersions(run: WorkflowAppRunRecord, production = false): DramaReviewVersions | undefined {
  const { turnaround, scene } = run.state;
  return turnaround && (scene || production) ? { turnaround: turnaround.version, scene: scene?.version } : undefined;
}

export function retireUploads(draft: DraftScriptItem) {
  for (const photo of [draft.productPhoto, draft.scenePhoto, ...draft.visualPhotos ?? []]) {
    if (photo?.status === 'uploading') photo.controller.abort();
  }
  if (draft.sceneJob?.status === 'generating') draft.sceneJob.controller.abort();
}

export function nextDraft(draft?: DraftScriptItem): DraftScriptItem {
  // A pinned scene is not carried forward. Its original source images must
  // not silently become active inputs for a new scene.
  const visualPhotos = draft?.visualPhotos?.filter(photo =>
    photo.status === 'ready' && !(draft.scenePhoto && photo.target === 'scene'));
  return {
    id: crypto.randomUUID(), title: '', script: '', selected: true, aspectRatio: draft?.aspectRatio,
    targetDurationSec: draft?.targetDurationSec,
    // Free-form instructions can refer to the original image numbers in any language.
    visualRequirements: visualPhotos?.length === draft?.visualPhotos?.length ? draft?.visualRequirements : undefined,
    visualPhotos,
    productPhoto: draft?.productPhoto?.status === 'ready' ? draft.productPhoto : undefined,
  };
}

export async function copyRunDraft(run: WorkflowAppRunRecord, t: Translate): Promise<DraftScriptItem> {
  const input = run.input;
  const photo = async (reference: NonNullable<typeof input.productReference>, name: string): Promise<DraftProductPhoto> => {
    const asset = await assetRequest<{ asset: LibraryAsset }>({ action: 'get', ...reference })
      .then(result => result.asset, error => {
        if (error?.status === 404) return undefined;
        throw error;
      });
    if (!asset || asset.trashedAt != null) return { status: 'failed' };
    const version = asset.versions.find(v => v.id === reference.versionId);
    if (asset.id !== reference.assetId || !version || asset.modality !== 'image') return { status: 'failed' };
    return { status: 'ready', name, reference, mimeType: version.mimeType, sizeBytes: version.bytes };
  };
  const [visualPhotos, productPhoto, scenePhoto] = await Promise.all([
    Promise.all((input.visualReferences ?? []).map(async (ref, i): Promise<DraftProductPhoto> => {
      // Untagged legacy sources also feed the cast, even when the director
      // selected them for the set. Only explicit scene-only sources can be idle.
      const idle = input.sceneReference && input.visualReferenceTargets?.[i] === 'scene';
      const result = await photo(ref, t('Image {n}', { n: i + 1 }));
      if (idle && result.status === 'failed') {
        return { status: 'unavailable', reference: ref, target: 'scene' };
      }
      const target = input.visualReferenceTargets?.[i] ??
        (run.state.plan?.sceneReferenceIndices?.includes(i + 1) ? 'scene' as const : undefined);
      return result.status === 'ready' ? { ...result, target } : result;
    })),
    input.productReference && photo(input.productReference, t('Product photo')),
    input.sceneReference && photo(input.sceneReference, t('Scene image')),
  ]);
  return {
    ...nextDraft(), title: t('{name} copy', { name: run.title }), script: input.script ?? '',
    aspectRatio: input.aspectRatio, timingMode: input.timingMode, targetDurationSec: input.targetDurationSec,
    // Older orders kept a separate batch note. Make it visible only on this copied draft.
    visualRequirements: [input.visualRequirements, input.adaptationNote].filter(Boolean).join('\n') || undefined,
    visualPhotos, productPhoto, scenePhoto,
  };
}
