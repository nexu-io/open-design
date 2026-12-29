import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { canDeleteCanvasSelection, guardCanvasDeletion } from '../web/src/components/canvas/canvasDeletion.ts';
import { runInputTarget } from '../web/src/store/runInputTarget.ts';
import {
  isShortcutOverlayVisible,
  projectShortcut,
  shortcutModalSelector,
  shortcutPopoverSelector,
} from '../web/src/utils/projectShortcuts.ts';

describe('OpenTV main sync batch 1: runInputTarget (#733)', () => {
  it('maps prompt, frame, and frame-reference conflict codes to focus targets', () => {
    for (const code of [
      'text_missing_input',
      'script_missing_input',
      'director_missing_input',
      'image_t2i_missing_prompt',
      'video_t2v_missing_prompt',
      'audio_tts_missing_text',
      'audio_sfx_missing_prompt',
      'audio_bgm_missing_prompt',
    ] as const) {
      assert.equal(runInputTarget(code), 'prompt');
    }

    for (const code of [
      'video_i2v_missing_first_frame',
      'video_flf_missing_frames',
      'video_flf_missing_first_frame',
    ] as const) {
      assert.equal(runInputTarget(code), 'first_frame');
    }

    assert.equal(runInputTarget('video_flf_missing_last_frame'), 'end_frame');
    assert.equal(runInputTarget('video_frame_reference_conflict'), 'reference');
    assert.equal(runInputTarget(undefined), undefined);
  });
});

describe('OpenTV main sync batch 1: projectShortcuts & canvasDeletion (#743, #747)', () => {
  it('treats hidden overlays as non-blocking and visible popovers/modals as blocking', () => {
    assert.ok(shortcutModalSelector.includes('[aria-modal="true"]'));
    assert.ok(shortcutPopoverSelector.includes('.otv-mention-popover'));
    assert.ok(shortcutPopoverSelector.includes('.otv-spawn-picker'));
    assert.equal(isShortcutOverlayVisible({ checkVisibility: () => false }), false);
    assert.equal(isShortcutOverlayVisible({ checkVisibility: () => true }), true);

    const baseKey = {
      key: 'n',
      ctrlKey: true,
      shiftKey: false,
      altKey: false,
      metaKey: false,
      repeat: false,
      isComposing: false,
      defaultPrevented: false,
    };

    assert.equal(
      projectShortcut(baseKey, null, { modal: null, filePreview: null }, {
        querySelectorAll: () => [{ checkVisibility: () => false }],
      }),
      'new-project',
    );
    assert.equal(
      projectShortcut(baseKey, null, { modal: null, filePreview: null }, {
        querySelectorAll: () => [{ checkVisibility: () => true }],
      }),
      null,
    );
  });

  it('blocks canvas deletion when app overlays, dialogs, popovers, controls, or IME composition are active', () => {
    class MockNode {
      contains(_other: unknown) {
        return true;
      }
    }
    class MockElement extends MockNode {
      private matchControl: boolean;
      constructor(matchControl = false) {
        super();
        this.matchControl = matchControl;
      }
      closest() {
        return this.matchControl ? this : null;
      }
    }
    class MockHTMLElement extends MockElement {
      isContentEditable: boolean;
      constructor(opts?: { control?: boolean; editable?: boolean }) {
        super(opts?.control ?? false);
        this.isContentEditable = opts?.editable ?? false;
      }
    }

    const prevNode = globalThis.Node;
    const prevElement = globalThis.Element;
    const prevHTMLElement = globalThis.HTMLElement;
    Object.assign(globalThis, {
      Node: MockNode,
      Element: MockElement,
      HTMLElement: MockHTMLElement,
    });

    try {
      const cleanState = {
        modal: null,
        confirmation: undefined,
        runReview: undefined,
        filePreview: null,
        selectedNodeIds: ['n-1'],
        selectedEdgeIds: [],
      };

      const body = new MockHTMLElement() as unknown as HTMLElement;
      const editableInput = new MockHTMLElement({ control: true, editable: true }) as unknown as HTMLElement;
      const docElListeners = new Map<string, Set<(ev: KeyboardEvent) => void>>();
      const documentElement = Object.assign(new MockHTMLElement(), {
        addEventListener(type: string, fn: (ev: KeyboardEvent) => void) {
          if (!docElListeners.has(type)) docElListeners.set(type, new Set());
          docElListeners.get(type)!.add(fn);
        },
        removeEventListener(type: string, fn: (ev: KeyboardEvent) => void) {
          docElListeners.get(type)?.delete(fn);
        },
      }) as unknown as HTMLElement;

      let visibleModal = false;
      let visiblePopover = false;
      const mockDoc = {
        body,
        documentElement,
        activeElement: body as Element,
        querySelectorAll(selector: string) {
          if (selector === shortcutModalSelector) {
            return visibleModal ? [{ checkVisibility: () => true }] : [];
          }
          return [];
        },
      };
      const root = Object.assign(new MockHTMLElement(), {
        contains(other: unknown) {
          return other !== null && other !== undefined;
        },
        querySelectorAll() {
          return visiblePopover ? [{ checkVisibility: () => true }] : [];
        },
      }) as unknown as HTMLElement;
      const stage = Object.assign(new MockHTMLElement(), {
        ownerDocument: mockDoc,
        contains: () => true,
        querySelector: () => null,
      }) as unknown as HTMLElement;

      assert.equal(canDeleteCanvasSelection(stage, cleanState, root), true);
      assert.equal(canDeleteCanvasSelection(stage, { ...cleanState, modal: { kind: 'help' } }, root), false);

      mockDoc.activeElement = editableInput;
      assert.equal(canDeleteCanvasSelection(stage, cleanState, root), false);
      mockDoc.activeElement = body;

      visibleModal = true;
      assert.equal(canDeleteCanvasSelection(stage, cleanState, root), false);
      visibleModal = false;

      visiblePopover = true;
      assert.equal(canDeleteCanvasSelection(stage, cleanState, root), false);
      visiblePopover = false;

      const cleanup = guardCanvasDeletion(stage, () => cleanState as never, root);
      assert.equal(typeof cleanup, 'function');

      let stopped = false;
      const imeEvent = {
        key: 'Process',
        code: 'Backspace',
        isComposing: true,
        keyCode: 229,
        target: body,
        stopPropagation() {
          stopped = true;
        },
      } as unknown as KeyboardEvent;
      for (const fn of docElListeners.get('keydown') ?? []) fn(imeEvent);
      assert.equal(stopped, true);

      stopped = false;
      const controlEvent = {
        key: 'Backspace',
        code: 'Backspace',
        isComposing: false,
        keyCode: 8,
        target: editableInput,
        stopPropagation() {
          stopped = true;
        },
      } as unknown as KeyboardEvent;
      for (const fn of docElListeners.get('keydown') ?? []) fn(controlEvent);
      assert.equal(stopped, true);

      stopped = false;
      const plainDelete = {
        key: 'Delete',
        code: 'Delete',
        isComposing: false,
        keyCode: 46,
        target: body,
        stopPropagation() {
          stopped = true;
        },
      } as unknown as KeyboardEvent;
      for (const fn of docElListeners.get('keydown') ?? []) fn(plainDelete);
      assert.equal(stopped, false);

      cleanup?.();
      assert.equal(docElListeners.get('keydown')?.size ?? 0, 0);
    } finally {
      Object.assign(globalThis, {
        Node: prevNode,
        Element: prevElement,
        HTMLElement: prevHTMLElement,
      });
    }
  });
});
