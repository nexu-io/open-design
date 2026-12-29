import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { applyPreservedDraftSeed, removeSocialTemplatesFromRef, stripSocialTemplateAttachments } from './socialTemplateComposer';

function makeParams(overrides: Partial<Parameters<typeof applyPreservedDraftSeed>[0]> = {}) {
  return {
    addition: 'make it social',
    existingSnapshot: { text: 'existing prompt', segments: [{ type: 'text' as const, text: 'existing prompt' }], mentions: [] },
    exampleDraft: null,
    hasSocialAttachment: false,
    hiddenInstructions: 'old hidden instruction',
    contextTags: undefined,
    clearExampleDraft: vi.fn(),
    clearStarterContext: vi.fn(),
    setText: vi.fn(),
    setSegments: vi.fn(),
    setInlineMentions: vi.fn(),
    clearInlineKeys: vi.fn(),
    setPlainText: vi.fn(),
    setStructuredContent: vi.fn(),
    setPendingHidden: vi.fn(),
    setPendingTags: vi.fn(),
    scrollTop: vi.fn(),
    focusComposer: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('applyPreservedDraftSeed', () => {
  it('sets trimmed hidden instructions when no social attachment is active', () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
    const params = makeParams({ hiddenInstructions: '  keep this hidden  ' });
    applyPreservedDraftSeed(params);
    expect(params.setPendingHidden).toHaveBeenCalledWith('keep this hidden');
  });

  it('clears pending hidden instructions when a social attachment is active', () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
    const params = makeParams({ hasSocialAttachment: true, hiddenInstructions: 'stale social directive' });
    applyPreservedDraftSeed(params);
    expect(params.setPendingHidden).toHaveBeenCalledWith(undefined);
  });

  it('replaces an untouched home starter example cleanly when remixing a social template without a note', () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
    const racingBrief = 'Build a 3D drift racing game like Apex Drift.';
    const params = makeParams({
      addition: '',
      existingSnapshot: { text: racingBrief, segments: [{ type: 'text', text: racingBrief }], mentions: [] },
      exampleDraft: { source: 'suggestion', text: racingBrief },
      hasSocialAttachment: true,
    });
    applyPreservedDraftSeed(params);
    expect(params.clearExampleDraft).toHaveBeenCalledTimes(1);
    expect(params.clearStarterContext).toHaveBeenCalledTimes(1);
    expect(params.setText).toHaveBeenCalledWith('');
    expect(params.setPlainText).toHaveBeenCalledWith('');
  });

  it('strips an appended starter example while preserving manual user notes and inline photo mentions', () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
    const photo: SuperAgentResourceAttachment = { kind: 'asset', id: 'photo-1', title: 'cat.png', modality: 'image' };
    const appendedExample = 'Build a 3D drift racing game.';
    const params = makeParams({
      addition: 'Add warm lighting',
      existingSnapshot: {
        text: `My custom note\n${appendedExample}`,
        segments: [
          { type: 'resource', resource: photo },
          { type: 'text', text: `My custom note\n${appendedExample}` },
        ],
        mentions: [photo],
      },
      exampleDraft: { source: 'appended', text: appendedExample, addedBreak: true },
      hasSocialAttachment: true,
    });
    applyPreservedDraftSeed(params);
    expect(params.setText).toHaveBeenCalledWith('My custom note\nAdd warm lighting');
    expect(params.setInlineMentions).toHaveBeenCalledWith([photo]);
    expect(params.setStructuredContent).toHaveBeenCalledWith(
      'My custom note\nAdd warm lighting',
      [
        { type: 'resource', resource: photo },
        { type: 'text', text: 'My custom note' },
        { type: 'text', text: '\nAdd warm lighting' },
      ],
      [photo],
    );
  });
});

describe('stripSocialTemplateAttachments', () => {
  it('removes only social-template attachments while keeping user photos', () => {
    const photo: SuperAgentResourceAttachment = { kind: 'asset', id: 'photo-1', title: 'dog.png', modality: 'image' };
    const social: SuperAgentResourceAttachment = { kind: 'social-template', id: 'santa-drop', title: 'Santa Drop' };
    expect(stripSocialTemplateAttachments([social, photo])).toEqual([photo]);

    const ref = { current: [social, photo] as SuperAgentResourceAttachment[] };
    const onChange = vi.fn();
    removeSocialTemplatesFromRef(ref, onChange);
    expect(ref.current).toEqual([photo]);
    expect(onChange).toHaveBeenCalledWith([photo]);
  });
});
