import { expect, it } from 'vitest';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { mentionsWithAutoSpace, removeMentions } from './composerInput';
import { DEFAULT_MODE_COMPOSER_OPTIONS } from './modeComposerHelpers';
import { buildGuestSendDraftSnapshot, guestComposerSnapshot } from './useGuestSendDraft';

it('keeps the public card fields of a social template and drops everything else', () => {
  const card: SuperAgentResourceAttachment = {
    id: 'surprise-unboxing', kind: 'social-template', title: 'Surprise Unboxing', subtitle: '9:16 · 10s',
    previewUrl: 'https://example.test/cover.webp', uploadLabel: 'Upload photo', submitHint: 'Add one photo',
  };
  const upload: SuperAgentResourceAttachment = { id: 'upload', kind: 'file', title: 'private.png', filePath: '/private.png' };
  const { draft } = buildGuestSendDraftSnapshot({
    text: '', gameTemplate: null, attachments: [upload, card], templateAttachment: { ...card, filePath: '/private.png' },
    modeId: null, modeOptions: DEFAULT_MODE_COMPOSER_OPTIONS, appliedMoneyDefaultPortrait: false, cloneUrl: '',
  });
  expect(draft.templateAttachment).toEqual(card);
  expect(draft.attachments).toEqual([card]);
});

it('retains only catalog workflow mentions and distinguishes them from identical typed text', () => {
  const workflow = { id: 'campaign', kind: 'workflow', title: 'Campaign' } as const;
  const prefix = '🎨 @Campaign\n';
  const mention = { type: 'mention', attachmentKey: 'workflow:campaign:', kind: 'workflow', label: 'Campaign' } as const;
  const { draft, serializedDraft } = buildGuestSendDraftSnapshot({
    text: prefix + '@Campaign @File', gameTemplate: null,
    segments: [
      { type: 'text', text: prefix }, mention, { type: 'text', text: ' ' },
      { type: 'mention', attachmentKey: 'file:private:', kind: 'file', label: 'File' },
    ],
    attachments: [
      { ...workflow, filePath: '/private' }, { ...workflow, runId: 'private-run' },
      { ...workflow, versionId: 'private-version' }, { kind: 'file', id: 'private', title: 'File' },
    ],
    modeId: null, modeOptions: DEFAULT_MODE_COMPOSER_OPTIONS, appliedMoneyDefaultPortrait: false, cloneUrl: '',
  });
  expect(serializedDraft).not.toContain('private');
  expect(draft.attachments).toEqual([workflow]);
  expect(guestComposerSnapshot(draft)).toEqual({
    text: draft.text, mentions: [workflow],
    segments: [{ type: 'text', text: prefix }, mention, { type: 'text', text: ' @File' }],
  });
  expect(guestComposerSnapshot({ ...draft, text: 'edited' }).mentions).toEqual([]);
});

it('removes only the automatic separator when deleting a skill after a guest refresh', () => {
  const skill = { id: 'campaign', kind: 'workflow', title: 'Campaign' } as const;
  const mention = { type: 'mention', attachmentKey: 'workflow:campaign:', kind: 'workflow', label: 'Campaign' } as const;
  const restore = (text: string) => {
    const { serializedDraft } = buildGuestSendDraftSnapshot({
      text: '@Campaign' + text, gameTemplate: null, attachments: [skill],
      segments: [mention, { type: 'text', text }],
      modeId: null, modeOptions: DEFAULT_MODE_COMPOSER_OPTIONS, appliedMoneyDefaultPortrait: false, cloneUrl: '',
    });
    const restored = guestComposerSnapshot(JSON.parse(serializedDraft));
    return removeMentions(restored.segments, () => true);
  };
  // Existing drafts and manually typed spaces have no ownership marker.
  expect(restore(' 20')).toEqual([{ type: 'text', text: ' 20' }]);
  mentionsWithAutoSpace.add(mention);
  expect(restore(' ')).toEqual([]);
  expect(restore('  20')).toEqual([{ type: 'text', text: ' 20' }]);
  expect(restore('20')).toEqual([{ type: 'text', text: '20' }]);
});

it.each([
  ['Create 2', ' 30-second clips', 'Create 2 30-second clips'],
  ['Render 4', ' 8K shots', 'Render 4 8K shots'],
  ['Render 4 ', ' 8K shots', 'Render 4 8K shots'],
  ['Render 4', '  8K shots', 'Render 4 8K shots'],
  ['Render 4', ' ', 'Render 4'],
])('keeps the boundary in a restored native draft: %s | %s', (prefix, suffix, expected) => {
  const restored = guestComposerSnapshot({
    composer: 'agent', text: prefix + '@Campaign' + suffix, example: false, gameTemplate: null,
    attachments: [{ id: 'campaign', kind: 'workflow', title: 'Campaign' }],
    inlineMentions: [{ offset: prefix.length, attachmentKey: 'workflow:campaign:', autoSpaceAfter: true }],
  });
  const kept = removeMentions(restored.segments, () => true);
  expect(kept.map(s => s.type === 'text' ? s.text : s.label).join('')).toBe(expected);
});
