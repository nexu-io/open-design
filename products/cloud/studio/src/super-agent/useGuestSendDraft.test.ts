import { expect, it } from 'vitest';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { DEFAULT_MODE_COMPOSER_OPTIONS } from './ModeComposerControls';
import { buildGuestSendDraftSnapshot } from './useGuestSendDraft';

it('keeps the public card fields of a social template and drops everything else', () => {
  const card: SuperAgentResourceAttachment = {
    id: 'surprise-unboxing', kind: 'social-template', title: 'Surprise Unboxing', subtitle: '9:16 · 10s',
    previewUrl: 'https://example.test/cover.webp', uploadLabel: 'Upload photo', submitHint: 'Add one photo',
  };
  const upload: SuperAgentResourceAttachment = { id: 'upload', kind: 'file', title: 'private.png', filePath: '/private.png' };
  const { draft } = buildGuestSendDraftSnapshot({
    text: '', gameTemplate: null, attachments: [upload, card], templateAttachment: { ...card, filePath: '/private.png' },
    modeId: null, modeOptions: DEFAULT_MODE_COMPOSER_OPTIONS, cloneUrl: '',
  });
  expect(draft.templateAttachment).toEqual(card);
  expect(draft.attachments).toEqual([card]);
});
