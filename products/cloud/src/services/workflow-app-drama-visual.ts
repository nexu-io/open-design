import { MAX_GENERATION_PROMPT_LENGTH } from '../../shared/asset-limits.ts';
import { isUuid } from '../../shared/project-validation.ts';
import { DRAMA_VISUAL_LIMITS, type DramaImageEditMode, type DramaReviewReference, type WorkflowAppRunInput } from '../../shared/workflow-apps.ts';
import { CloudError } from '../contracts/errors.ts';
import { detectDramaScriptLanguage, loadDramaAdDirectorSkill } from './workflow-app-drama-director.ts';

type VisualInput = Pick<WorkflowAppRunInput, 'visualReferences' | 'visualReferenceTargets' | 'visualRequirements' | 'productReference'>;
type ImageTarget = 'turnaround' | 'scene';

export function parseImageReference(raw: unknown, index: number, field: string): DramaReviewReference | undefined {
  if (raw === undefined) return undefined;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const ref = raw as Record<string, unknown>;
    if (Object.keys(ref).length === 2 && isUuid(ref.assetId) && isUuid(ref.versionId)) {
      return { assetId: ref.assetId.toLowerCase(), versionId: ref.versionId.toLowerCase() };
    }
  }
  throw new CloudError('INVALID_ARGUMENT',
    `items[${index}].${field} requires only assetId and versionId UUIDs`, { status: 400 });
}

export function parseDramaVisuals(raw: Record<string, unknown>, index = 0): Omit<VisualInput, 'productReference'> {
  const { visualRequirements: note = '', visualReferences: refs = [] } = raw;
  const { maxRequirementChars, maxReferences } = DRAMA_VISUAL_LIMITS;
  if (typeof note !== 'string' || note.length > maxRequirementChars || note.includes('\u0000')) {
    throw new CloudError('INVALID_ARGUMENT', `Use at most ${maxRequirementChars} characters for visual requirements.`, { status: 400 });
  }
  if (!Array.isArray(refs) || refs.length > maxReferences) {
    throw new CloudError('INVALID_ARGUMENT', `Attach up to ${maxReferences} visual references per script.`, { status: 400 });
  }
  const targets = raw.visualReferenceTargets;
  if (targets !== undefined && (!Array.isArray(targets) || !refs.length || targets.length !== refs.length ||
      targets.some(value => value !== 'turnaround' && value !== 'scene'))) {
    throw new CloudError('INVALID_ARGUMENT', 'Choose one purpose for each visual reference.', { status: 400 });
  }
  const images: DramaReviewReference[] = [];
  for (const [i, value] of refs.entries()) {
    const image = parseImageReference(value, index, `visualReferences[${i}]`);
    if (!image || images.some(ref => ref.assetId === image.assetId && ref.versionId === image.versionId)) {
      throw new CloudError('INVALID_ARGUMENT', 'Use distinct, versioned visual references.', { status: 400 });
    }
    images.push(image);
  }
  return {
    ...(note.trim() && { visualRequirements: note.trim() }),
    ...(images.length && { visualReferences: images }),
    ...(Array.isArray(targets) && { visualReferenceTargets: targets }),
  };
}

/** The planner receives art direction only. It never sees asset IDs or the photos as script lines. */
export function dramaPlannerVisuals(input: Pick<VisualInput, 'visualRequirements' | 'visualReferenceTargets'> & {
  visualReferenceCount?: number;
}) {
  const requirements = input.visualRequirements?.trim();
  if (!requirements && !input.visualReferenceCount) return {};
  return {
    artDirection: {
      requirements,
      referenceCount: input.visualReferenceCount ?? 0,
      ...(input.visualReferenceTargets && { referenceTargets: input.visualReferenceTargets }),
      scope: 'Use the requested medium, appearance, wardrobe, lighting and setting ahead of default art direction. Keep static descriptions in the image briefs. In video, identify subjects by their names and approved images. Numbered photos are supplied to the image generator in upload order. Do not guess their contents or repeat photo numbers in camera prompts. Preserve the script, cast, speaker assignments, spoken words, timing and product reveal. Never turn these notes into dialogue, captions or on-screen text.',
    },
  };
}

/** User numbering stays stable regardless of the product photo or the image being revised. */
export function dramaImageReferences(
  input: VisualInput, target: ImageTarget, previous?: DramaReviewReference,
): DramaReviewReference[] {
  const images = [...input.visualReferences ?? []];
  if (target === 'turnaround' && input.productReference) images.push(input.productReference);
  if (previous) images.push(previous);
  return images;
}

export function dramaImagePrompt(
  basePrompt: string, input: VisualInput, target: ImageTarget, feedback?: string,
  previous?: DramaReviewReference, mode?: DramaImageEditMode, sourceIndices?: readonly number[],
): string {
  const requirements = input.visualRequirements?.trim();
  const changes = feedback?.trim();
  const photos = input.visualReferences ?? [];
  if (!requirements && !photos.length && !changes && !previous) return basePrompt;
  const language = detectDramaScriptLanguage([requirements, changes, basePrompt].join(' '));
  const labels = loadDramaAdDirectorSkill().meta[language === 'zh' ? 'zh' : 'en'].imageDirection;
  const direction = [
    previous && labels.previous.replace('{index}', String(dramaImageReferences(input, target, previous).length)),
    mode === 'reference' && labels.fromReference,
    changes && (previous ? labels.feedback : labels.requirements) + '\n' + JSON.stringify(changes),
    previous && labels.preserve,
    labels[target],
    ...photos.map((_, i) => (previous ? labels.editReference : labels.reference)
      .replace('{index}', String(i + 1)).replace('{source}', String(sourceIndices?.[i] ?? i + 1))),
    target === 'turnaround' && input.productReference && labels.product.replace('{index}', String(photos.length + 1)),
    !previous && requirements && labels.requirements + '\n' + JSON.stringify(requirements),
    !previous && basePrompt,
    labels.guard,
  ].filter(Boolean).join('\n');
  if (direction.length > MAX_GENERATION_PROMPT_LENGTH) {
    throw new CloudError('INVALID_ARGUMENT', 'Shorten the visual direction or edit request.', { status: 400 });
  }
  return direction;
}
