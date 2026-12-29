import {
  describeVisualElement,
  normalizeVisualTarget,
  VISUAL_OUTLINE_ATTR,
  type CloudVisualSelectedElement,
} from './cloud-visual-engine';

export const INLINE_EDITING_ATTR = 'data-od-inline-editing';

const SINGLE_LINE_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'button', 'a', 'span', 'label',
  'strong', 'em', 'small', 'figcaption', 'dt', 'th',
]);

const DEFAULT_SELECT_OUTLINE = '2px solid #22c55e';
const DEFAULT_SELECT_BG = 'rgba(34,197,94,0.08)';
const ACTIVE_EDIT_OUTLINE = '2px solid #3b82f6';
const ACTIVE_EDIT_BG = 'rgba(59,130,246,0.05)';

export interface CanvasInlineTextSession {
  target: HTMLElement;
  stop: () => void;
}

export interface StartCanvasInlineTextOptions {
  target: HTMLElement;
  doc: Document;
  selectBox: HTMLDivElement | null;
  clientX?: number;
  clientY?: number;
  onLiveText: (nextText: string) => void;
  onSyncOutline: (target: HTMLElement) => void;
  onSaveShortcut: () => void;
  onEnd: (changed: boolean) => void;
}

function placeCaretAtPoint(doc: Document, target: HTMLElement, clientX?: number, clientY?: number) {
  const win = doc.defaultView;
  const selection = win?.getSelection?.();
  if (!selection) return;

  let range: Range | null = null;
  if (typeof clientX === 'number' && typeof clientY === 'number') {
    const docWithCaret = doc as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
    };
    if (typeof docWithCaret.caretPositionFromPoint === 'function') {
      const pos = docWithCaret.caretPositionFromPoint(clientX, clientY);
      if (pos && target.contains(pos.offsetNode)) {
        range = doc.createRange();
        range.setStart(pos.offsetNode, pos.offset);
        range.collapse(true);
      }
    } else if (typeof docWithCaret.caretRangeFromPoint === 'function') {
      const candidate = docWithCaret.caretRangeFromPoint(clientX, clientY);
      if (candidate && target.contains(candidate.startContainer)) {
        range = candidate;
      }
    }
  }

  if (!range) {
    range = doc.createRange();
    range.selectNodeContents(target);
    range.collapse(false);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

function insertPlainTextAtSelection(doc: Document, text: string) {
  if (typeof doc.execCommand === 'function') {
    doc.execCommand('insertText', false, text);
    return;
  }
  const selection = doc.defaultView?.getSelection?.();
  if (!selection || selection.rangeCount === 0) return;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = doc.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function enablePlainTextEditing(target: HTMLElement): () => void {
  const prevAttr = target.getAttribute('contenteditable');
  target.setAttribute('contenteditable', 'plaintext-only');
  if (!target.isContentEditable) {
    target.setAttribute('contenteditable', 'true');
  }
  target.setAttribute(INLINE_EDITING_ATTR, 'true');
  return () => {
    target.removeAttribute(INLINE_EDITING_ATTR);
    if (prevAttr === null) target.removeAttribute('contenteditable');
    else target.setAttribute('contenteditable', prevAttr);
  };
}

export function startCanvasInlineTextEdit({
  target,
  doc,
  selectBox,
  clientX,
  clientY,
  onLiveText,
  onSyncOutline,
  onSaveShortcut,
  onEnd,
}: StartCanvasInlineTextOptions): CanvasInlineTextSession {
  let stopped = false;
  let composing = false;
  const initialText = target.textContent ?? '';
  let lastEmitted = initialText;

  const restoreEditable = enablePlainTextEditing(target);
  const styleEl = doc.createElement('style');
  styleEl.setAttribute(VISUAL_OUTLINE_ATTR, 'inline-style');
  styleEl.textContent =
    `[${INLINE_EDITING_ATTR}="true"] { cursor: text !important; outline: none !important; user-select: text !important; -webkit-user-select: text !important; }`;
  doc.head?.appendChild(styleEl);

  if (selectBox) {
    selectBox.style.outline = ACTIVE_EDIT_OUTLINE;
    selectBox.style.background = ACTIVE_EDIT_BG;
  }

  const flushText = () => {
    const nextText = target.textContent ?? '';
    if (nextText !== lastEmitted) {
      lastEmitted = nextText;
      onLiveText(nextText);
    }
    onSyncOutline(target);
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    flushText();
    target.removeEventListener('input', handleInput);
    target.removeEventListener('compositionstart', handleCompositionStart);
    target.removeEventListener('compositionend', handleCompositionEnd);
    target.removeEventListener('keydown', handleKeyDown, true);
    target.removeEventListener('paste', handlePaste);
    target.removeEventListener('blur', handleBlur);
    restoreEditable();
    styleEl.remove();
    if (selectBox) {
      selectBox.style.outline = DEFAULT_SELECT_OUTLINE;
      selectBox.style.background = DEFAULT_SELECT_BG;
    }
    onSyncOutline(target);
    onEnd(lastEmitted !== initialText);
  };

  const handleInput = () => {
    if (composing) {
      onSyncOutline(target);
      return;
    }
    flushText();
  };

  const handleCompositionStart = () => { composing = true; };
  const handleCompositionEnd = () => {
    composing = false;
    flushText();
  };

  const handlePaste = (event: ClipboardEvent) => {
    const plain = event.clipboardData?.getData('text/plain');
    if (plain === undefined) return;
    event.preventDefault();
    insertPlainTextAtSelection(doc, plain);
    flushText();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      stop();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      event.stopPropagation();
      flushText();
      onSaveShortcut();
      return;
    }
    if (event.key === 'Enter' && !event.isComposing) {
      const tag = target.tagName.toLowerCase();
      if ((SINGLE_LINE_TAGS.has(tag) && !event.shiftKey) || event.metaKey || event.ctrlKey) {
        event.preventDefault();
        event.stopPropagation();
        stop();
        return;
      }
    }
    if (
      event.key === 'ArrowLeft'
      || event.key === 'ArrowRight'
      || event.key === 'PageUp'
      || event.key === 'PageDown'
    ) {
      event.stopPropagation();
    }
  };

  const handleBlur = () => { stop(); };

  target.addEventListener('input', handleInput);
  target.addEventListener('compositionstart', handleCompositionStart);
  target.addEventListener('compositionend', handleCompositionEnd);
  target.addEventListener('keydown', handleKeyDown, true);
  target.addEventListener('paste', handlePaste);
  target.addEventListener('blur', handleBlur);

  target.focus({ preventScroll: true });
  placeCaretAtPoint(doc, target, clientX, clientY);
  onSyncOutline(target);

  return { target, stop };
}

export interface HandleCanvasInlineDblClickOptions {
  event: MouseEvent;
  doc: Document;
  canInlineEdit: boolean;
  inspect: boolean;
  selectBox: HTMLDivElement | null;
  hoverBox: HTMLDivElement | null;
  currentSession: CanvasInlineTextSession | null;
  onSelectElement: (target: Element, described: CloudVisualSelectedElement) => void;
  onFocusPanelText: () => void;
  onLiveText: (selector: string, elementId: string | undefined, nextText: string) => void;
  onSyncOutline: (target: Element) => void;
  onSaveShortcut: () => void;
  onSessionChange: (session: CanvasInlineTextSession | null) => void;
  onInlineEnd?: (changed: boolean) => void;
}

export function handleCanvasInlineDblClick(opts: HandleCanvasInlineDblClickOptions): void {
  if (!opts.canInlineEdit || !opts.inspect) return;
  const target = normalizeVisualTarget(opts.event.target as Element | null);
  if (!target || target === opts.doc.body || target === opts.doc.documentElement || !opts.doc.body.contains(target)) {
    return;
  }
  const described = describeVisualElement(target, opts.doc);
  if (!described || !described.isTextEditable || described.isImage) return;
  opts.event.preventDefault();
  opts.onSelectElement(target, described);
  if (described.hasElementChildren) {
    opts.onFocusPanelText();
    return;
  }
  if (opts.currentSession?.target === target) return;
  opts.currentSession?.stop();
  if (opts.hoverBox) opts.hoverBox.style.display = 'none';
  const session = startCanvasInlineTextEdit({
    target: target as HTMLElement,
    doc: opts.doc,
    selectBox: opts.selectBox,
    clientX: opts.event.clientX,
    clientY: opts.event.clientY,
    onLiveText: next => opts.onLiveText(described.selector, described.elementId, next),
    onSyncOutline: opts.onSyncOutline,
    onSaveShortcut: opts.onSaveShortcut,
    onEnd: changed => {
      opts.onSessionChange(null);
      opts.onInlineEnd?.(changed);
    },
  });
  opts.onSessionChange(session);
}
