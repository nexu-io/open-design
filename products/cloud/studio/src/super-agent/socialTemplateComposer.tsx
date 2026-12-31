import { useCallback, useEffect, useRef } from 'react';
import { Button } from 'open-design-ui/button';
import type { SuperAgentContextTag, SuperAgentPromptSegment, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { RemixIcon } from '../icons/RemixIcons';
import type { ComposerSnapshot } from './ComposerPromptEditor';
import { manualDraft, type ComposerExample } from './composerExample';
import './socialTemplate.css';

export function stripSocialTemplateAttachments(
  items: readonly SuperAgentResourceAttachment[],
): SuperAgentResourceAttachment[] {
  return items.filter(att => att.kind !== 'social-template');
}

export function removeSocialTemplatesFromRef(
  attachmentsRef: { current: SuperAgentResourceAttachment[] },
  onAttachmentsChange: (items: SuperAgentResourceAttachment[]) => void,
): void {
  const next = stripSocialTemplateAttachments(attachmentsRef.current);
  if (next.length !== attachmentsRef.current.length) {
    attachmentsRef.current = next;
    onAttachmentsChange(next);
  }
}

export function stageGuestFilesForSignIn(
  files: File[],
  stageGuestFiles: (files: File[]) => void,
  inputs: ReadonlyArray<{ current: HTMLInputElement | null }>,
  startSignIn: () => void,
): void {
  stageGuestFiles(files);
  for (const input of inputs) {
    if (input.current) input.current.value = '';
  }
  startSignIn();
}

export function pickerAuthSuccessHandler(
  entryId: string,
  intentRef: { current: string | null },
  guestRef: { current: boolean },
  clearDraft: () => void,
): { onAuthSuccess: () => void } {
  return {
    onAuthSuccess: () => {
      if (intentRef.current === entryId) intentRef.current = null;
      if (!guestRef.current) clearDraft();
    },
  };
}

export function usePendingGuestUploads(
  cloudGuest: boolean,
  awaitingCloudIdentity: boolean,
  onFlush: (files: File[]) => void,
) {
  const pendingFilesRef = useRef<File[]>([]);
  const onFlushRef = useRef(onFlush);
  onFlushRef.current = onFlush;

  useEffect(() => {
    if (cloudGuest || awaitingCloudIdentity || pendingFilesRef.current.length === 0) return;
    const files = pendingFilesRef.current;
    pendingFilesRef.current = [];
    onFlushRef.current(files);
  }, [cloudGuest, awaitingCloudIdentity]);

  const stageGuestFiles = useCallback((files: File[]) => {
    if (files.length > 0) pendingFilesRef.current = [...pendingFilesRef.current, ...files];
  }, []);

  const clearStagedGuestFiles = useCallback(() => {
    pendingFilesRef.current = [];
  }, []);

  return { stageGuestFiles, clearStagedGuestFiles };
}

export function applyPreservedDraftSeed(params: {
  addition: string;
  existingSnapshot: ComposerSnapshot;
  exampleDraft: ComposerExample | null;
  hasSocialAttachment: boolean;
  hiddenInstructions?: string;
  contextTags?: SuperAgentContextTag[];
  clearExampleDraft: () => void;
  clearStarterContext?: () => void;
  setText: (next: string) => void;
  setSegments: (next: SuperAgentPromptSegment[]) => void;
  setInlineMentions: (next: SuperAgentResourceAttachment[]) => void;
  clearInlineKeys: () => void;
  setPlainText: (next: string) => void;
  setStructuredContent: (
    text: string,
    segments: SuperAgentPromptSegment[],
    mentions: SuperAgentResourceAttachment[],
  ) => void;
  setPendingHidden: (next: string | undefined) => void;
  setPendingTags: (next: SuperAgentContextTag[] | undefined) => void;
  scrollTop: () => void;
  focusComposer: () => void;
}): void {
  const manual = manualDraft(params.existingSnapshot, params.exampleDraft);
  const strippedExample = manual !== params.existingSnapshot;
  params.clearExampleDraft();
  params.clearStarterContext?.();
  const trimmed = params.addition.trim();
  if (trimmed) {
    if (!manual.text.trim() && !manual.mentions.length) {
      params.setText(trimmed);
      params.setSegments([]);
      params.setInlineMentions([]);
      params.clearInlineKeys();
      params.setPlainText(trimmed);
    } else {
      const suffix = (manual.text && !manual.text.endsWith('\n') ? '\n' : '') + trimmed;
      const combined = manual.text + suffix;
      const nextSegments: SuperAgentPromptSegment[] = [...manual.segments, { type: 'text', text: suffix }];
      params.setText(combined);
      params.setSegments(nextSegments);
      params.setInlineMentions(manual.mentions);
      params.setStructuredContent(combined, nextSegments, manual.mentions);
    }
  } else if (strippedExample) {
    params.setText(manual.text);
    params.setSegments(manual.segments);
    params.setInlineMentions(manual.mentions);
    if (!manual.text && !manual.mentions.length) {
      params.clearInlineKeys();
      params.setPlainText('');
    } else {
      params.setStructuredContent(manual.text, manual.segments, manual.mentions);
    }
  }
  params.setPendingHidden(params.hasSocialAttachment ? undefined : (params.hiddenInstructions?.trim() || undefined));
  if (params.contextTags?.length) {
    params.setPendingTags(params.contextTags);
  }
  params.scrollTop();
  requestAnimationFrame(params.focusComposer);
}

export function applyFullDraftSeed(params: {
  text: string;
  hiddenInstructions?: string;
  contextTags?: SuperAgentContextTag[];
  remix?: boolean;
  setText: (next: string) => void;
  setSegments: (next: SuperAgentPromptSegment[]) => void;
  setInlineMentions: (next: SuperAgentResourceAttachment[]) => void;
  clearInlineKeys: () => void;
  setPlainText: (next: string) => void;
  setPendingHidden: (next: string | undefined) => void;
  setPendingTags: (next: SuperAgentContextTag[] | undefined) => void;
  resetModeOptions: () => void;
  applyMode: () => void;
  triggerRemixAttention: () => void;
  focusComposer: () => void;
}): void {
  params.setText(params.text);
  params.setSegments([]);
  params.setInlineMentions([]);
  params.clearInlineKeys();
  params.setPlainText(params.text);
  params.setPendingHidden(params.hiddenInstructions?.trim() || undefined);
  params.setPendingTags(params.contextTags?.length ? params.contextTags : undefined);
  params.resetModeOptions();
  params.applyMode();
  if (params.remix) params.triggerRemixAttention();
  requestAnimationFrame(params.focusComposer);
}

export function mergeSocialHandoffAttachments(
  existing: readonly SuperAgentResourceAttachment[],
  incoming: readonly SuperAgentResourceAttachment[] | undefined,
  keepExisting: boolean,
  resourceKey: (att: Pick<SuperAgentResourceAttachment, 'kind' | 'id' | 'versionId'>) => string,
): SuperAgentResourceAttachment[] {
  const incomingHasSocial = (incoming ?? []).some(att => att.kind === 'social-template');
  // Replace the previous video starter before the workspace caps attachments.
  const next: SuperAgentResourceAttachment[] = keepExisting
    ? (incomingHasSocial ? existing.filter(att => att.kind !== 'social-template' && att.kind !== 'motion-template') : [...existing])
    : [];
  for (const att of incoming ?? []) {
    if (!next.some(item => resourceKey(item) === resourceKey(att))) {
      next.push(att);
    }
  }
  return next;
}

export function findSocialTemplateAttachment(
  attachments: readonly SuperAgentResourceAttachment[],
): SuperAgentResourceAttachment | undefined {
  return attachments.find(att => att.kind === 'social-template');
}

export function buildSocialTemplateHiddenDirective(
  attachments: readonly SuperAgentResourceAttachment[],
): string | undefined {
  const att = findSocialTemplateAttachment(attachments);
  if (!att) return undefined;
  return `Use social-viral video template "${att.title}" (id="${att.id}"). Call opendesign_catalog(kind="templates", action="get", studio="motion", category="social-viral", id="${att.id}") first and follow its authoritative recipe and guardrails verbatim.`;
}

export function getSocialUploadChipLabel(
  attachments: readonly SuperAgentResourceAttachment[],
): string | null {
  const socialTemplate = attachments.find(att => att.kind === 'social-template' && Boolean(att.uploadLabel));
  if (!socialTemplate?.uploadLabel) return null;
  const hasAttachedImage = attachments.some(att =>
    (att.kind === 'asset' && att.modality === 'image')
    || (att.kind === 'file' && (
      att.mimeType?.startsWith('image/')
      || /\.(?:png|jpe?g|webp|gif|avif|bmp)$/i.test(att.filePath ?? att.title ?? '')
    )),
  );
  return hasAttachedImage ? null : socialTemplate.uploadLabel;
}

export function SocialTemplateUploadChip({
  label,
  onUploadClick,
}: {
  label: string | null;
  onUploadClick: () => void;
}) {
  if (!label) return null;
  return (
    <Button
      variant="plain"
      type="button"
      className="om-sa-attachment-chip om-sa-social-upload-chip"
      onClick={onUploadClick}
    >
      <RemixIcon name="image-line" size={13} />
      <span>{label}</span>
    </Button>
  );
}
