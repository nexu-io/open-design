import type { DramaReviewImageEdit, DramaReviewVersions } from '../../shared/workflow-apps.ts';
import { CloudError } from '../contracts/errors.ts';
import { parseDramaVisuals, parseImageReference } from '../services/workflow-app-drama-visual.ts';

function invalid(message: string): never {
  throw new CloudError('INVALID_ARGUMENT', message, { status: 400 });
}

function revision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) invalid('Specify an image version.');
  return value;
}

export function parseReviewEdit(body: Record<string, unknown>): DramaReviewImageEdit {
  const { target, action } = body;
  if (target !== 'turnaround' && target !== 'scene') invalid('Specify a turnaround or scene.');
  const version = revision(body.version);
  if (action === 'replace') {
    const replacement = parseImageReference(body.replacement, 0, 'replacement');
    if (!replacement) invalid('Select a replacement image.');
    return { target, version, action, replacement };
  }
  if (action === 'restore') return { target, version, action, restoreVersion: revision(body.restoreVersion) };
  if (action !== 'regenerate' || body.confirmed !== true) invalid('Confirm the charge for generating a new image.');
  const { visualRequirements: feedback, visualReferences: references } = parseDramaVisuals({
    visualRequirements: body.feedback, visualReferences: body.references,
  });
  const mode = body.mode;
  const order = { target, version, action, feedback, references, confirmed: true } as const;
  if (mode === undefined) return order;
  if (mode !== 'adjust' && mode !== 'regenerate' && mode !== 'reference') {
    invalid('Select an image editing mode.');
  }
  if (mode === 'adjust' && !feedback) invalid('Describe what to change in this image.');
  if (mode === 'reference' && !references?.length) invalid('Choose at least one new reference image.');
  if (mode === 'regenerate' && references?.length) invalid('Use reference generation to attach new images.');
  return { ...order, mode };
}

export function parseReviewVersions(value: unknown): DramaReviewVersions | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Specify review image versions.');
  const pair = value as Record<string, unknown>;
  return { turnaround: revision(pair.turnaround), ...(pair.scene !== undefined && { scene: revision(pair.scene) }) };
}

export function parseReviewBatch(value: unknown) {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Specify review versions by run.');
  return Object.fromEntries(Object.entries(value).map(([id, pair]) => [id, parseReviewVersions(pair)!]));
}
