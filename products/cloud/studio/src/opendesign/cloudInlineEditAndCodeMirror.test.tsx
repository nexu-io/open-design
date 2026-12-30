// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudVisualEditPanel } from '../../../packages/opendesign-studio/src/components/cloud/CloudVisualEditPanel';
import { OpenDesignLocaleProvider } from '../../../packages/opendesign-studio/src/i18n';
import {
  applyVisualPatchToHtml,
  describeVisualElement,
} from '../../../packages/opendesign-studio/src/edit-mode/cloud-visual-engine';
import { startCanvasInlineTextEdit } from '../../../packages/opendesign-studio/src/edit-mode/cloud-inline-text';
import { resolveFontFamilySelection } from '../../../packages/opendesign-studio/src/edit-mode/cloud-visual-styles';
import { CloudCodeEditor } from './CloudCodeEditor';
import { OpenDesignToolbarProvider } from './openDesignToolbar';

const activeGlobal = globalThis as Record<string, unknown>;
activeGlobal.IS_REACT_ACT_ENVIRONMENT = true;

async function flushUi(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await Promise.resolve();
      await new Promise(resolve => setTimeout(resolve, 15));
    });
  }
}

describe('B2 + B3: Design canvas inline text editing, extended styles, and CodeMirror 6 code tab', () => {
  const roots: Array<{ root: Root; host: HTMLElement }> = [];

  afterEach(() => {
    while (roots.length > 0) {
      const entry = roots.pop()!;
      act(() => entry.root.unmount());
      entry.host.remove();
    }
    vi.restoreAllMocks();
  });

  function mount(node: React.ReactElement) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push({ root, host });
    act(() => { root.render(node); });
    return host;
  }

  it('B3: CloudCodeEditor lazy-loads CodeMirror 6 with line numbers, aria-label, and never auto-saves on blur', async () => {
    const onChange = vi.fn();
    const onSave = vi.fn();
    const host = mount(
      <CloudCodeEditor
        value={'<!doctype html>\n<html>\n<body>\n  <h1 id="hero">Hello Cloud</h1>\n</body>\n</html>'}
        filePath="index.html"
        readOnly={false}
        ariaLabel="代码"
        onChange={onChange}
        onSave={onSave}
      />,
    );
    await flushUi(12);

    const codeWrap = host.querySelector('[data-testid="cloud-code-editor"]');
    expect(codeWrap).not.toBeNull();
    const cmEditor = codeWrap!.querySelector('.cm-editor');
    const cmContent = codeWrap!.querySelector<HTMLElement>('.cm-content');
    expect(cmEditor).not.toBeNull();
    expect(cmContent?.getAttribute('aria-label')).toBe('代码');
    expect(codeWrap!.querySelector('.cm-lineNumbers')).not.toBeNull();
    expect(cmContent?.textContent).toContain('Hello Cloud');

    // Blurring CodeMirror must never auto-save a Design snapshot.
    await act(async () => {
      cmContent?.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
    });
    await flushUi(3);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('B2-a: startCanvasInlineTextEdit enables plain-text editing, commits on Escape, and strips contentEditable', () => {
    const doc = document.implementation.createHTMLDocument('inline');
    doc.body.innerHTML = '<h1 id="title">Original Headline</h1>';
    const heading = doc.getElementById('title') as HTMLElement;
    const selectBox = doc.createElement('div');
    doc.body.appendChild(selectBox);

    const updates: string[] = [];
    const endedChanges: boolean[] = [];
    let saved = 0;
    const session = startCanvasInlineTextEdit({
      target: heading,
      doc,
      selectBox,
      onLiveText: text => updates.push(text),
      onSyncOutline: () => {},
      onSaveShortcut: () => { saved++; },
      onEnd: changed => { endedChanges.push(changed); },
    });

    expect(heading.getAttribute('data-od-inline-editing')).toBe('true');
    expect(heading.getAttribute('contenteditable')).toBeTruthy();

    heading.textContent = 'Edited Headline';
    heading.dispatchEvent(new Event('input', { bubbles: true }));
    expect(updates).toEqual(['Edited Headline']);

    heading.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true }));
    expect(saved).toBe(1);

    heading.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(endedChanges).toEqual([true]);
    expect(heading.hasAttribute('contenteditable')).toBe(false);
    expect(heading.hasAttribute('data-od-inline-editing')).toBe(false);
    session.stop(); // idempotent
    expect(endedChanges).toEqual([true]);
  });

  it('B2-b: applies and serializes extended typography & border styles and renders controls in CloudVisualEditPanel', async () => {
    const source = '<!doctype html><html><body><h1 id="h" data-od-inline-editing="true" contenteditable="plaintext-only">Title</h1></body></html>';
    const patched = applyVisualPatchToHtml(source, '#h', {
      fontFamily: 'Inter, system-ui, sans-serif',
      letterSpacing: '-0.5px',
      fontStyle: 'italic',
      textDecoration: 'underline',
      borderWidth: '2px',
      borderStyle: 'solid',
      borderColor: '#3b82f6',
    }, 'h');

    expect(patched.applied).toBe(true);
    expect(patched.html).not.toContain('contenteditable');
    expect(patched.html).not.toContain('data-od-inline-editing');

    const parsed = new DOMParser().parseFromString(patched.html, 'text/html');
    const described = describeVisualElement(parsed.getElementById('h')!, parsed)!;
    expect(described.styles.fontFamily).toContain('Inter');
    expect(described.styles.letterSpacing).toBe('-0.5px');
    expect(described.styles.fontStyle).toBe('italic');
    expect(described.styles.textDecoration).toBe('underline');
    expect(described.styles.borderWidth).toBe('2px');
    expect(described.styles.borderStyle).toBe('solid');

    const onApplyPatch = vi.fn();
    const host = mount(
      <OpenDesignLocaleProvider locale="zh-CN">
        <OpenDesignToolbarProvider>
          <CloudVisualEditPanel
            selected={described}
            syncVersion={1}
            writable
            dirty
            canUndo
            canRedo={false}
            saving={false}
            conflict={false}
            busy={false}
            onApplyPatch={onApplyPatch}
            onUploadImage={async () => null}
            onUndo={vi.fn()}
            onRedo={vi.fn()}
            onSave={vi.fn()}
            onDiscard={vi.fn()}
            onClose={vi.fn()}
          />
        </OpenDesignToolbarProvider>
      </OpenDesignLocaleProvider>,
    );

    expect(host.querySelector('[role="combobox"][aria-label="字体"]')).not.toBeNull();
    expect(host.querySelector<HTMLInputElement>('input[aria-label="字距"]')?.value).toBe('-0.5');
    expect(host.querySelector('button[aria-label="斜体"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('button[aria-label="下划线"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector<HTMLInputElement>('input[aria-label="边框宽度"]')?.value).toBe('2');

    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="斜体"]')?.click();
    });
    expect(onApplyPatch).toHaveBeenCalledWith({ fontStyle: 'normal' });

    const customFont = resolveFontFamilySelection('"My Brand Font", sans-serif', '默认');
    expect(customFont.value).toBe('"My Brand Font", sans-serif');
    expect(customFont.options.some(opt => opt.label === 'My Brand Font')).toBe(true);
  });
});
