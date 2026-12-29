import { describe, expect, it, vi } from 'vitest';
import {
  appendFreeAssetPromptToSnapshot,
  removeFreeAssetPromptFromSnapshot,
  toggleFreeGameAssetSelection,
  type FreeGameAssetSummary,
} from './freeAssetPrompt';
import { getFollowUpPlaceholders } from './followUpPlaceholders';
import { ensureLocaleNamespaces, translate } from '../i18n/messages';
import type { ComposerSnapshot } from './ConversationPromptEditor';

const knight: FreeGameAssetSummary = {
  id: 'opengame-kits:characters/knight',
  title: 'Knight',
  category: 'characters',
  thumbnailUrl: '/thumb/knight.png',
};

const sword: FreeGameAssetSummary = {
  id: 'opengame-kits:weapons/sword',
  title: 'Sword',
  category: 'weapons',
  thumbnailUrl: '/thumb/sword.png',
};

const knightPrompt = 'Make a 3D game with the built-in prop “Knight” (opengame-kits:characters/knight).';
const swordPrompt = 'Make a 3D game with the built-in prop “Sword” (opengame-kits:weapons/sword).';

describe('freeAssetPrompt', () => {
  it('passes only the new prompt delta without duplicating existing manual draft text', () => {
    const onToggleAttachment = vi.fn(() => true);
    const onPickPrompt = vi.fn();
    const onApplyTemplate = vi.fn();
    const onFocusComposer = vi.fn();

    toggleFreeGameAssetSelection({
      prompt: knightPrompt,
      asset: knight,
      composerText: 'make a game',
      onToggleAttachment,
      onPickPrompt,
      onApplyTemplate,
      onFocusComposer,
    });

    expect(onPickPrompt).toHaveBeenCalledTimes(1);
    expect(onPickPrompt).toHaveBeenCalledWith(knightPrompt, {
      optionsPatch: { gameTemplate: null },
      promptMode: 'append',
      assetId: knight.id,
    });
    expect(onPickPrompt.mock.calls[0][0]).not.toContain('make a game');
    expect(onApplyTemplate).toHaveBeenCalledTimes(1);
    expect(onFocusComposer).toHaveBeenCalledTimes(1);
  });

  it('appends and removes free-asset prompts cleanly while preserving manual draft and other selected assets', () => {
    const initial: ComposerSnapshot = {
      text: 'make a game',
      segments: [{ type: 'text', text: 'make a game' }],
      mentions: [],
    };

    const withKnight = appendFreeAssetPromptToSnapshot(initial, knightPrompt, knight.id);
    expect(withKnight.text).toBe(`make a game\n${knightPrompt}`);

    // Re-appending the same asset does not duplicate it.
    const dupCheck = appendFreeAssetPromptToSnapshot(withKnight, knightPrompt, knight.id);
    expect(dupCheck.text).toBe(withKnight.text);

    // Adding a second asset appends cleanly on a new line.
    const withBoth = appendFreeAssetPromptToSnapshot(withKnight, swordPrompt, sword.id);
    expect(withBoth.text).toBe(`make a game\n${knightPrompt}\n${swordPrompt}`);

    // Deselecting the first asset strips only its prompt line.
    const afterRemovingKnight = removeFreeAssetPromptFromSnapshot(withBoth, knightPrompt, knight.id);
    expect(afterRemovingKnight.text).toBe(`make a game\n${swordPrompt}`);

    // Deselecting the second asset restores the original manual draft.
    const afterRemovingSword = removeFreeAssetPromptFromSnapshot(afterRemovingKnight, swordPrompt, sword.id);
    expect(afterRemovingSword.text).toBe('make a game');
  });

  it('signals prompt removal when deselecting a free 3D asset', () => {
    const onToggleAttachment = vi.fn(() => false);
    const onPickPrompt = vi.fn();
    const onApplyTemplate = vi.fn();

    toggleFreeGameAssetSelection({
      prompt: knightPrompt,
      asset: knight,
      composerText: `make a game\n${knightPrompt}`,
      onToggleAttachment,
      onPickPrompt,
      onApplyTemplate,
    });

    expect(onPickPrompt).toHaveBeenCalledWith(knightPrompt, {
      promptMode: 'remove',
      assetId: knight.id,
    });
    expect(onApplyTemplate).not.toHaveBeenCalled();
  });

  it('does not delete or request removal of unrelated draft lines mentioning an asset id', () => {
    const manualDraft = `keep using ${knight.id} and (${knight.id}) in level 2`;
    const onToggleAttachment = vi.fn(() => false);
    const onPickPrompt = vi.fn();
    const onApplyTemplate = vi.fn();

    toggleFreeGameAssetSelection({
      prompt: knightPrompt,
      asset: knight,
      composerText: manualDraft,
      onToggleAttachment,
      onPickPrompt,
      onApplyTemplate,
    });
    expect(onPickPrompt).not.toHaveBeenCalled();

    const snapshot: ComposerSnapshot = {
      text: manualDraft,
      segments: [{ type: 'text', text: manualDraft }],
      mentions: [],
    };
    const unchanged = removeFreeAssetPromptFromSnapshot(snapshot, knightPrompt, knight.id);
    expect(unchanged).toBe(snapshot);
    expect(unchanged.text).toBe(manualDraft);
  });

  it('preserves paragraph breaks between inline mentions and following text when removing a free asset prompt', () => {
    const mentionAttachment = {
      kind: 'asset' as const,
      id: 'ref-1',
      title: 'Ref',
      modality: 'image' as const,
    };
    const mentionSegment = {
      type: 'mention' as const,
      attachmentKey: 'asset:ref-1',
      label: 'Ref',
      kind: 'asset' as const,
    };
    const initial: ComposerSnapshot = {
      text: '@Ref\nmake a game',
      segments: [
        mentionSegment,
        { type: 'text', text: '\nmake a game' },
      ],
      mentions: [mentionAttachment],
    };

    const appended = appendFreeAssetPromptToSnapshot(initial, knightPrompt, knight.id);
    expect(appended.text).toBe(`@Ref\nmake a game\n${knightPrompt}`);

    // Removing the appended prompt preserves the leading newline after @Ref.
    const removed = removeFreeAssetPromptFromSnapshot(appended, knightPrompt, knight.id);
    expect(removed.text).toBe('@Ref\nmake a game');
    expect(removed.segments).toEqual([
      mentionSegment,
      { type: 'text', text: '\nmake a game' },
    ]);
    expect(removed.mentions).toEqual([mentionAttachment]);

    // Also works when Lexical has merged text after the mention into a single text segment.
    const mergedSnapshot: ComposerSnapshot = {
      text: `@Ref\n${knightPrompt}\nkeep going`,
      segments: [
        mentionSegment,
        { type: 'text', text: `\n${knightPrompt}\nkeep going` },
      ],
      mentions: [mentionAttachment],
    };
    const removedMerged = removeFreeAssetPromptFromSnapshot(mergedSnapshot, knightPrompt, knight.id);
    expect(removedMerged.text).toBe('@Ref\nkeep going');
    expect(removedMerged.segments).toEqual([
      mentionSegment,
      { type: 'text', text: '\nkeep going' },
    ]);
  });

  it('localizes follow-up placeholders in non-English locales', async () => {
    await ensureLocaleNamespaces('ja', ['core', 'super-agent']);
    const jaPlaceholders = getFollowUpPlaceholders('design', (msg, vals, ctx) => translate('ja', msg, vals, ctx));
    expect(jaPlaceholders[0]).not.toBe('Find reference visuals or color palettes for this design…');
  });
});
