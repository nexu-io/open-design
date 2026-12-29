import { useRef, type Dispatch, type SetStateAction } from 'react';
import { hashMessageKey } from '../../../shared/message-key';
import type { GenerationJob } from '../../../shared/gateway';
import type { SkillParameters } from './skillCatalog';
import type { AssetDraft } from './AssetComposer';
import { readPersistedStudioDrafts } from './authRecoveryStore';
import { useUnsentContent } from './unsentContent';

function contentKey(draft: AssetDraft) {
  if (!draft) return;
  const prompt = typeof draft.prompt === 'string' ? draft.prompt.trim() : '';
  const references = Array.isArray(draft.references) ? draft.references.map(item =>
    [item?.reference?.assetId, item?.reference?.versionId, item?.reference?.role]) : [];
  const options = { ...draft.relight, ...draft.videoChoices, ...draft.capabilityOptions };
  const keys = Array.isArray(draft.chosenParameterKeys) ? draft.chosenParameterKeys : ['negative_prompt'];
  const parameters = keys.flatMap(key => {
    const value = draft.parameters?.[key];
    return value === undefined || (typeof value === 'string' && !value.trim()) ? [] : [[key, value]];
  });
  // Options alone are not content. They only matter next to text or references.
  if (!prompt && !references.length && !parameters.some(([key]) => key === 'negative_prompt')) return;
  // Avoid retaining a second copy of the submitted text after the user edits it.
  return hashMessageKey(JSON.stringify([
    draft.modality, prompt, references, Object.entries(options).sort(), parameters.sort(),
    draft.shotPreferences?.aspect, draft.shotPreferences?.duration, draft.chosenModel,
  ]));
}

function isUnsent(draft: AssetDraft) {
  const key = contentKey(draft);
  return key !== undefined && key !== draft.submittedContentKey;
}

/** Content filled in by the app. It counts as unsent only after an edit. */
export function asPrefilled(draft: AssetDraft): AssetDraft {
  return { ...draft, submittedContentKey: contentKey(draft) };
}

export function hasSkillBriefContent(brief: SkillParameters) {
  return Boolean(brief.subject.trim() || brief.style.trim() || brief.reference);
}

/** Add content picked by the app without hiding text the user has not sent yet. */
export function addPrefill(draft: AssetDraft, changes: Partial<AssetDraft>): AssetDraft {
  const next = { ...draft, ...changes };
  return isUnsent(draft) ? next : asPrefilled(next);
}

export function hasUnsentStudioDrafts(drafts: Map<string, AssetDraft>, libraryMounted: boolean) {
  for (const draft of drafts.values()) if (isUnsent(draft)) return true;
  // Match CreativeWorkspace restoration: the live draft wins, even when empty.
  return Object.entries(readPersistedStudioDrafts<AssetDraft>()).some(([key, draft]) =>
    !(libraryMounted && key === 'assets/create') && !drafts.has(key) && isUnsent(draft));
}

export function recordSubmission(setDraft: Dispatch<SetStateAction<AssetDraft>>, submitted: AssetDraft, job: GenerationJob) {
  if (job.state === 'failed' || job.state === 'cancelled') return;

  // Keep edits made during the request. Only the submitted snapshot was accepted.
  setDraft(current => {
    // The image dock clears accepted text but keeps references and options.
    const submittedContentKey = contentKey(submitted.modality === 'image' && current.prompt === ''
      ? { ...submitted, prompt: '' } : submitted);
    return current.submittedContentKey === submittedContentKey ? current : { ...current, submittedContentKey };
  });
}

export function useAssetDraftContent(draft: AssetDraft, localEditor: boolean, uploading: boolean) {
  const referenceUploadPending = useRef(false);
  useUnsentContent(() => (uploading && referenceUploadPending.current) || (localEditor && isUnsent(draft)));
  return referenceUploadPending;
}
