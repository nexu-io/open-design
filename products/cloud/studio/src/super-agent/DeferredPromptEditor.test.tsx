// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { COMPOSER_FRAGMENT_MIME, mentionsWithAutoSpace } from './composerInput';
import type { ConversationPromptEditorHandle } from './ConversationPromptEditor';
import { ComposerSurface } from './ComposerSurface';
import { DeferredPromptEditor } from './DeferredPromptEditor';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const chunk = vi.hoisted(() => ({ requested: vi.fn(), gate: Promise.withResolvers<void>() }));
vi.mock('./ConversationPromptEditor', async importOriginal => {
  chunk.requested();
  await chunk.gate.promise;
  return importOriginal();
});

it('keeps cold inputs usable until Lexical can take over without interrupting composition or stealing focus', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const refs = Array.from({ length: 6 }, () => createRef<ConversationPromptEditorHandle>());
  const onPasteFiles = vi.fn();
  const onSubmit = vi.fn();
  const onRestoreMentions = vi.fn();
  const fields = () => [...host.querySelectorAll<HTMLElement>('.om-sa-composer-editor')];
  const file = new File(['hello'], 'notes.md');
  const attachment = { id: '1', kind: 'file', title: file.name, rootKey: 'upload' } as const;
  const segments = [{ type: 'mention', attachmentKey: 'file:1:', label: file.name, kind: 'file' } as const];
  const fragment = JSON.stringify({ segments, mentions: [attachment] });
  const submit = vi.fn();
  const render = (motion: boolean) => act(async () => {
    root.render(<I18nProvider>{refs.map((ref, index) => (
      <ComposerSurface key={index} motion={index === 5 && motion}>
        <DeferredPromptEditor ref={ref} eager={false} ariaLabel="Message" placeholder="Ask"
          singleSkill={index === 5} fixedSkill={index === 2}
          example={{ text: 'Example', hint: 'Press Tab' }} onPasteFiles={onPasteFiles}
          onSubmit={index === 5 ? () => submit(ref.current!.getSnapshot()) : onSubmit}
          onRestoreMentions={onRestoreMentions} onChange={vi.fn()} onTriggerChange={vi.fn()} />
      </ComposerSurface>
    ))}</I18nProvider>);
  });
  try {
    await render(false);
    expect(chunk.requested).not.toHaveBeenCalled();
    const [tab, paste, upload, , input] = fields();
    expect(input.getAttribute('role')).toBe('textbox');
    expect(input.getAttribute('aria-keyshortcuts')).toBe('Tab');
    await act(async () => {
      tab.focus();
      tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      paste.dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
        clipboardData: { getData: (key: string) => key === COMPOSER_FRAGMENT_MIME ? fragment : '' },
      }));
      upload.dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
        clipboardData: { getData: () => '', files: [file] },
      }));
      refs[3].current!.setStructuredContent('@notes.md', segments, [attachment], { resetHistory: true });
      input.focus();
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      input.textContent = '你好';
      input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
    });
    const motion = refs[5];
    await act(async () => {
      const skill = { kind: 'design-skill', id: 'product', title: 'Product' } as const;
      for (const index of [2, 5]) {
        const handle = refs[index].current!;
        handle.setPlainText('Create 2OLDclips');
        const field = fields()[index];
        field.focus();
        window.getSelection()!.setBaseAndExtent(field.firstChild!, 11, field.firstChild!, 8);
        const chip = { type: 'mention', kind: skill.kind, label: skill.title, attachmentKey: 'design-skill:product:' };
        const raw = JSON.stringify({
          mentions: [skill], autoSpaceAfter: [0],
          segments: [chip, { type: 'text', text: ' ' }, chip, { type: 'text', text: '30-second ' }],
        });
        field.dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
          clipboardData: { getData: (key: string) => key === COMPOSER_FRAGMENT_MIME ? raw : '' },
        }));
        expect(handle.getSnapshot().mentions).toEqual(index === 5 ? [skill] : []);
        expect(window.getSelection()!.anchorOffset).toBe(handle.getSnapshot().text.length - 'clips'.length);
        handle.removeMentionByKey(chip.attachmentKey);
        expect(handle.getSnapshot().text).toBe('Create 2 30-second clips');
        handle.clear();
      }
      motion.current!.insertMention({ kind: 'workflow', id: 'old', title: 'Old' }, { singleSkill: true });
      motion.current!.insertMention(skill, { singleSkill: true });
      expect(motion.current!.getSnapshot().mentions).toEqual([skill]);
      expect(motion.current!.getSnapshot().text).toBe('@Product ');
      motion.current!.removeMentionByKey('design-skill:product:');
      expect(motion.current!.getSnapshot().text).toBe('');
      motion.current!.setStructuredContent('Frames 1@Product 20', [
        { type: 'text', text: 'Frames 1' },
        { type: 'mention', kind: skill.kind, label: skill.title, attachmentKey: 'design-skill:product:' },
        { type: 'text', text: ' 20' },
      ], [skill]);
      motion.current!.removeMentionByKey('design-skill:product:');
      expect(motion.current!.getSnapshot().text).toBe('Frames 1 20');
      const image = { id: 'photo', kind: 'file', title: 'photo.png', mimeType: 'image/png' } as const;
      const photo = { type: 'mention', kind: image.kind, label: image.title, attachmentKey: 'file:photo:' } as const;
      for (const [prefix, tail] of [['Create 2', '30-second clips'], ['Render 4', '8K shots']]) {
        for (const before of [false, true]) {
          const chip = { type: 'mention', kind: skill.kind, label: skill.title, attachmentKey: 'design-skill:product:' } as const;
          mentionsWithAutoSpace.add(chip);
          motion.current!.setStructuredContent('', [
            { type: 'text', text: prefix },
            ...(before ? [photo] : []), chip, { type: 'text', text: ' ' },
            ...(before ? [] : [photo]), { type: 'text', text: tail },
          ], [skill, image]);
          motion.current!.removeMentionByKey(chip.attachmentKey);
          motion.current!.removeMentionByKey(photo.attachmentKey);
          expect(motion.current!.getSnapshot().text).toBe(prefix + ' ' + tail);
        }
      }
      motion.current!.setPlainText('saved Motion prompt');
      motion.current!.appendPrompt('extra');
      motion.current!.insertMention(attachment);
      expect(motion.current!.getSnapshot().mentions).toEqual([attachment]);
      motion.current!.removeMentionByKey('file:1:');
      fields()[5].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      paste.textContent = '@notes.md plus';
      paste.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ text: 'saved Motion prompt\n\nextra ', mentions: [] }));
    expect(refs[1].current!.getSnapshot().mentions).toEqual([attachment]);
    await render(true);
    expect(fields()[5].textContent).toBe('saved Motion prompt\n\nextra ');
    await act(async () => {
      fields()[5].textContent += 'edited';
      fields()[5].dispatchEvent(new InputEvent('input', { bubbles: true }));
      input.focus();
    });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onPasteFiles).toHaveBeenCalledWith([file]);
    expect(onRestoreMentions).toHaveBeenCalledWith([attachment]);
    expect(refs[4].current!.getSnapshot().text).toBe('你好');
    await act(async () => {
      chunk.gate.resolve();
      await vi.dynamicImportSettled();
    });
    expect(chunk.requested).toHaveBeenCalledTimes(1);
    expect(fields()[4]).toBe(input);
    expect(motion.current!.getSnapshot().text).toBe('saved Motion prompt\n\nextra edited');
    await act(async () => { motion.current!.appendPrompt('again'); input.focus(); });
    expect(motion.current!.getSnapshot().text).toBe('saved Motion prompt\n\nextra edited\n\nagain');
    expect(refs[0].current!.getSnapshot().text).toBe('Example');
    for (const index of [1, 3]) expect(refs[index].current!.getSnapshot().mentions).toEqual([attachment]);
    await act(async () => {
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    expect(fields()[4]).not.toBe(input);
    expect(document.activeElement).toBe(fields()[4]);
    expect(fields()[4].textContent).toBe('你好');
    expect(fields()[4].getAttribute('aria-label')).toBe('Message');
    expect(refs[4].current!.getSnapshot().text).toBe('你好');
  } finally {
    chunk.gate.resolve();
    await act(async () => root.unmount());
    host.remove();
  }
});
