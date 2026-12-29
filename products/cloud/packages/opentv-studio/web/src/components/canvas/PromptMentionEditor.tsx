import { MediaThumbnail } from '@/components/common/MediaThumbnail';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin';
import {
  $applyNodeReplacement,
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isParagraphNode,
  $isRangeSelection,
  $isTextNode,
  BLUR_COMMAND,
  COMMAND_PRIORITY_HIGH,
  COMMAND_PRIORITY_LOW,
  COPY_COMMAND,
  CUT_COMMAND,
  DecoratorNode,
  FOCUS_COMMAND,
  HISTORY_PUSH_TAG,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  KEY_TAB_COMMAND,
  PASTE_COMMAND,
  SELECTION_CHANGE_COMMAND,
  type DOMExportOutput,
  type EditorConfig,
  type EditorState,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type RangeSelection,
  type SerializedLexicalNode,
  type Spread,
} from 'lexical';
import RiBox3Line from 'open-design-ui/icons/box-3-line';
import RiFileList3Line from 'open-design-ui/icons/file-list-3-line';
import RiFileTextLine from 'open-design-ui/icons/file-text-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiMegaphoneLine from 'open-design-ui/icons/megaphone-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import RiTimelineView from 'open-design-ui/icons/timeline-view';
import React, {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import {
  formatFallbackMentionLabel,
  inferMentionKindFromToken,
  parsePromptMentions,
  resolvePromptMention,
  type PromptMentionKind,
  type PromptMentionRef,
} from '@shared/prompt-mentions';

export type PromptMentionMenuKeyAction = 'up' | 'down' | 'confirm' | 'escape';

export interface PromptMentionEditorHandle {
  focus: () => void;
  insertMention: (token: string, opts?: { replaceTriggerQuery?: string | null }) => void;
}

export interface PromptMentionEditorProps {
  value: string;
  refs: ReadonlyArray<PromptMentionRef>;
  isZh: boolean;
  placeholder: string;
  ariaLabel?: string;
  expanded?: boolean;
  onChange: (nextValue: string) => void;
  onSelectionChange?: (selection: string) => void;
  onAtTrigger?: (query: string | null) => void;
  onSubmit?: () => void;
  onEditorMouseDown?: () => void;
  onLocateNode?: (nodeId: string) => void;
  mentionMenuOpen?: boolean;
  onMenuKey?: (action: PromptMentionMenuKeyAction) => void;
}

interface PromptMentionContextValue {
  refs: ReadonlyArray<PromptMentionRef>;
  isZh: boolean;
  onLocateNode?: (nodeId: string) => void;
}

const PromptMentionContext = createContext<PromptMentionContextValue>({
  refs: [],
  isZh: true,
});

const EXTERNAL_SYNC_TAG = 'otv-external-sync';
const AT_TRIGGER_RE = /(?:^|[^A-Za-z0-9_])@([^\s@[\]]{0,24})$/;

function renderKindIcon(kind: PromptMentionKind): ReactElement {
  switch (kind) {
    case 'image':
      return <RiImageLine size={11} aria-hidden="true" />;
    case 'script':
      return <RiFileList3Line size={11} aria-hidden="true" />;
    case 'director':
      return <RiMegaphoneLine size={11} aria-hidden="true" />;
    case 'editor':
      return <RiTimelineView size={11} aria-hidden="true" />;
    case 'video':
      return <RiFilmLine size={11} aria-hidden="true" />;
    case 'audio':
      return <RiMusic2Line size={11} aria-hidden="true" />;
    case 'stage3d':
      return <RiBox3Line size={11} aria-hidden="true" />;
    default:
      return <RiFileTextLine size={11} aria-hidden="true" />;
  }
}

function PromptMentionChipView({ token }: { token: string }) {
  const { refs, isZh, onLocateNode } = useContext(PromptMentionContext);
  const resolved = resolvePromptMention(token, refs);
  const kind: PromptMentionKind = resolved?.kind ?? inferMentionKindFromToken(token);
  const displayLabel = resolved?.displayLabel ?? formatFallbackMentionLabel(token, kind, isZh);
  const nodeId = resolved?.nodeId;
  const clickable = Boolean(nodeId && onLocateNode);

  const tooltipParts: string[] = [resolved?.fullTitle ?? token];
  if (resolved?.width && resolved?.height) {
    tooltipParts.push(`${resolved.width}×${resolved.height}`);
  }
  if (typeof resolved?.durationSec === 'number' && resolved.durationSec > 0) {
    tooltipParts.push(`${resolved.durationSec.toFixed(1)}s`);
  }
  if (clickable) {
    tooltipParts.push(isZh ? '点击定位源节点' : 'Click to locate source node');
  }

  return (
    <span
      className={`otv-mention-chip otv-mention-chip-${kind}`}
      data-mention-token={token}
      data-clickable={clickable ? 'true' : undefined}
      title={tooltipParts.join(' · ')}
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onClick={(e) => {
        if (!clickable || !nodeId || !onLocateNode) return;
        e.preventDefault();
        e.stopPropagation();
        onLocateNode(nodeId);
      }}
    >
      {resolved?.thumbUrl ? (
        <MediaThumbnail className="otv-mention-chip-thumb" src={resolved.thumbUrl} />
      ) : resolved?.kind === 'video' && resolved?.mediaUrl ? (
        <MediaThumbnail className="otv-mention-chip-thumb" src={resolved.mediaUrl} kind="video" />
      ) : (
        <span className="otv-mention-chip-icon" aria-hidden="true">
          {renderKindIcon(kind)}
        </span>
      )}
      <span className="otv-mention-chip-label">{displayLabel}</span>
    </span>
  );
}

type SerializedPromptMentionNode = Spread<
  {
    token: string;
  },
  SerializedLexicalNode
>;

class PromptMentionNode extends DecoratorNode<ReactElement> {
  __token: string;

  static getType(): string {
    return 'otv-prompt-mention';
  }

  static clone(node: PromptMentionNode): PromptMentionNode {
    return new PromptMentionNode(node.__token, node.__key);
  }

  static importJSON(serializedNode: SerializedPromptMentionNode): PromptMentionNode {
    return $createPromptMentionNode(serializedNode.token);
  }

  constructor(token: string, key?: NodeKey) {
    super(key);
    this.__token = token;
  }

  exportJSON(): SerializedPromptMentionNode {
    return {
      ...super.exportJSON(),
      type: 'otv-prompt-mention',
      version: 1,
      token: this.__token,
    };
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const dom = document.createElement('span');
    dom.className = 'otv-mention-slot';
    dom.setAttribute('data-mention-token', this.__token);
    return dom;
  }

  updateDOM(): false {
    return false;
  }

  exportDOM(): DOMExportOutput {
    const span = document.createElement('span');
    span.setAttribute('data-mention-token', this.__token);
    span.textContent = `@[${this.__token}]`;
    return { element: span };
  }

  getToken(): string {
    return this.getLatest().__token;
  }

  getTextContent(): string {
    return `@[${this.__token}]`;
  }

  isInline(): true {
    return true;
  }

  isIsolated(): true {
    return true;
  }

  decorate(): ReactElement {
    return <PromptMentionChipView token={this.__token} />;
  }
}

function $createPromptMentionNode(token: string): PromptMentionNode {
  return $applyNodeReplacement(new PromptMentionNode(token));
}

function $isPromptMentionNode(node: LexicalNode | null | undefined): node is PromptMentionNode {
  return node instanceof PromptMentionNode;
}

function serializeLexicalToPrompt(editorState: EditorState): string {
  let out = '';
  editorState.read(() => {
    const root = $getRoot();
    const paragraphs = root.getChildren();
    const parts: string[] = [];

    paragraphs.forEach((para, paraIdx) => {
      if (paraIdx > 0) parts.push('\n');
      if ($isElementNode(para)) {
        for (const child of para.getChildren()) {
          if ($isPromptMentionNode(child)) {
            parts.push(`@[${child.getToken()}]`);
          } else if ($isLineBreakNode(child)) {
            parts.push('\n');
          } else {
            const chunk = child.getTextContent();
            if (chunk) parts.push(chunk);
          }
        }
      } else {
        const chunk = para.getTextContent();
        if (chunk) parts.push(chunk);
      }
    });

    out = parts.join('');
  });
  return out;
}

function serializeSelectionSlice(selection: RangeSelection): string | null {
  const nodes = selection.getNodes();
  if (!nodes.some((n) => $isPromptMentionNode(n))) return null;

  const anchorPoint = selection.isBackward() ? selection.focus : selection.anchor;
  const focusPoint = selection.isBackward() ? selection.anchor : selection.focus;
  const parts: string[] = [];
  let lastParentKey: string | null = null;

  for (const node of nodes) {
    if ($isParagraphNode(node)) {
      if (lastParentKey !== null && lastParentKey !== node.getKey()) {
        parts.push('\n');
      }
      lastParentKey = node.getKey();
      continue;
    }
    const parentKey = node.getParent()?.getKey() ?? null;
    if (lastParentKey !== null && parentKey !== null && parentKey !== lastParentKey) {
      parts.push('\n');
    }
    if (parentKey) lastParentKey = parentKey;

    if ($isPromptMentionNode(node)) {
      parts.push(`@[${node.getToken()}]`);
    } else if ($isLineBreakNode(node)) {
      parts.push('\n');
    } else if ($isTextNode(node)) {
      const full = node.getTextContent();
      const start = node.getKey() === anchorPoint.key ? anchorPoint.offset : 0;
      const end = node.getKey() === focusPoint.key ? focusPoint.offset : full.length;
      const chunk = full.slice(Math.min(start, end), Math.max(start, end));
      if (chunk) parts.push(chunk);
    }
  }

  return parts.join('');
}

function populateRootFromPrompt(
  value: string,
  refs: ReadonlyArray<PromptMentionRef>,
  isZh: boolean,
): void {
  const root = $getRoot();
  root.clear();
  if (!value) {
    root.append($createParagraphNode());
    return;
  }

  const segments = parsePromptMentions(value, refs, isZh);
  let para = $createParagraphNode();
  root.append(para);

  for (const seg of segments) {
    if (seg.type === 'mention') {
      para.append($createPromptMentionNode(seg.token));
    } else if (seg.text) {
      const lines = seg.text.split('\n');
      lines.forEach((line, idx) => {
        if (idx > 0) {
          para = $createParagraphNode();
          root.append(para);
        }
        if (line) {
          para.append($createTextNode(line));
        }
      });
    }
  }
}

function detectAtTriggerInSelection(): string | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null;
  const anchorNode = selection.anchor.getNode();
  if (!$isTextNode(anchorNode)) return null;
  const textBefore = anchorNode.getTextContent().slice(0, selection.anchor.offset);
  const matched = AT_TRIGGER_RE.exec(textBefore);
  return matched ? (matched[1] ?? '') : null;
}

function removeAdjacentMentionOnBackspace(): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false;
  const anchorNode = selection.anchor.getNode();
  if (selection.anchor.type === 'text' && selection.anchor.offset === 0) {
    const prev = anchorNode.getPreviousSibling();
    if ($isPromptMentionNode(prev)) {
      prev.remove();
      return true;
    }
  } else if ($isElementNode(anchorNode) && selection.anchor.offset > 0) {
    const prev = anchorNode.getChildAtIndex(selection.anchor.offset - 1);
    if ($isPromptMentionNode(prev)) {
      prev.remove();
      return true;
    }
  }
  return false;
}

function removeAdjacentMentionOnDelete(): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false;
  const anchorNode = selection.anchor.getNode();
  if ($isTextNode(anchorNode) && selection.anchor.offset === anchorNode.getTextContentSize()) {
    const next = anchorNode.getNextSibling();
    if ($isPromptMentionNode(next)) {
      next.remove();
      return true;
    }
  } else if ($isElementNode(anchorNode)) {
    const next = anchorNode.getChildAtIndex(selection.anchor.offset);
    if ($isPromptMentionNode(next)) {
      next.remove();
      return true;
    }
  }
  return false;
}

function PromptEditorPlugins({
  editorRef,
  value,
  refs,
  isZh,
  mentionMenuOpen,
  onChange,
  onSelectionChange,
  onAtTrigger,
  onSubmit,
  onMenuKey,
  onEmptyChange,
  lastEmittedRef,
}: {
  editorRef: React.MutableRefObject<LexicalEditor | null>;
  value: string;
  refs: ReadonlyArray<PromptMentionRef>;
  isZh: boolean;
  mentionMenuOpen: boolean;
  onChange: (nextValue: string) => void;
  onSelectionChange?: (selection: string) => void;
  onAtTrigger?: (query: string | null) => void;
  onSubmit?: () => void;
  onMenuKey?: (action: PromptMentionMenuKeyAction) => void;
  onEmptyChange: (empty: boolean) => void;
  lastEmittedRef: React.MutableRefObject<string | null>;
}) {
  const [editor] = useLexicalComposerContext();
  editorRef.current = editor;

  const refsRef = useRef(refs);
  refsRef.current = refs;
  const isZhRef = useRef(isZh);
  isZhRef.current = isZh;
  const mentionMenuOpenRef = useRef(mentionMenuOpen);
  mentionMenuOpenRef.current = mentionMenuOpen;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const onAtTriggerRef = useRef(onAtTrigger);
  onAtTriggerRef.current = onAtTrigger;
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;
  const onMenuKeyRef = useRef(onMenuKey);
  onMenuKeyRef.current = onMenuKey;
  const onEmptyChangeRef = useRef(onEmptyChange);
  onEmptyChangeRef.current = onEmptyChange;

  // Sync external value changes into Lexical without disturbing active typing
  useEffect(() => {
    if (lastEmittedRef.current === value) return;
    lastEmittedRef.current = value;
    onEmptyChangeRef.current(value.length === 0);
    editor.update(
      () => {
        populateRootFromPrompt(value, refsRef.current, isZhRef.current);
      },
      { tag: EXTERNAL_SYNC_TAG },
    );
  }, [editor, value, lastEmittedRef]);

  useEffect(() => {
    let lastTrigger: string | null | undefined = undefined;
    return editor.registerUpdateListener(({ editorState, tags }) => {
      const serialized = serializeLexicalToPrompt(editorState);
      onEmptyChangeRef.current(serialized.length === 0);

      if (!tags.has(EXTERNAL_SYNC_TAG) && serialized !== lastEmittedRef.current) {
        lastEmittedRef.current = serialized;
        onChangeRef.current(serialized);
      }

      if (onAtTriggerRef.current) {
        editorState.read(() => {
          if (editor.isComposing()) return;
          const trig = detectAtTriggerInSelection();
          if (trig !== lastTrigger) {
            lastTrigger = trig;
            onAtTriggerRef.current?.(trig);
          }
        });
      }
    });
  }, [editor, lastEmittedRef]);

  useEffect(() => {
    const cleanups = [
      editor.registerCommand(
        FOCUS_COMMAND,
        () => {
          if (!$isRangeSelection($getSelection())) {
            $getRoot().selectEnd();
          }
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        SELECTION_CHANGE_COMMAND,
        () => {
          const cb = onSelectionChangeRef.current;
          if (!cb) return false;
          const selection = $getSelection();
          if ($isRangeSelection(selection) && !selection.isCollapsed()) {
            cb(serializeSelectionSlice(selection) ?? selection.getTextContent());
          } else {
            cb('');
          }
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        BLUR_COMMAND,
        () => {
          onSelectionChangeRef.current?.('');
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        KEY_ARROW_DOWN_COMMAND,
        (event) => {
          if (!mentionMenuOpenRef.current || !onMenuKeyRef.current) return false;
          event?.preventDefault();
          onMenuKeyRef.current('down');
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_ARROW_UP_COMMAND,
        (event) => {
          if (!mentionMenuOpenRef.current || !onMenuKeyRef.current) return false;
          event?.preventDefault();
          onMenuKeyRef.current('up');
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_TAB_COMMAND,
        (event) => {
          if (!mentionMenuOpenRef.current || !onMenuKeyRef.current) return false;
          event?.preventDefault();
          onMenuKeyRef.current('confirm');
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        (event) => {
          if (!mentionMenuOpenRef.current || !onMenuKeyRef.current) return false;
          event?.preventDefault();
          onMenuKeyRef.current('escape');
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        (event) => {
          if (event?.isComposing || event?.keyCode === 229) return false;
          if (mentionMenuOpenRef.current && onMenuKeyRef.current) {
            event?.preventDefault();
            onMenuKeyRef.current('confirm');
            return true;
          }
          if (event && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            onSubmitRef.current?.();
            return true;
          }
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_BACKSPACE_COMMAND,
        (event) => {
          if (removeAdjacentMentionOnBackspace()) {
            event?.preventDefault();
            return true;
          }
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_DELETE_COMMAND,
        (event) => {
          if (removeAdjacentMentionOnDelete()) {
            event?.preventDefault();
            return true;
          }
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        COPY_COMMAND,
        (event) => {
          const clipboardData = event && 'clipboardData' in event ? event.clipboardData : null;
          if (!clipboardData) return false;
          const selection = $getSelection();
          if (!$isRangeSelection(selection) || selection.isCollapsed()) return false;
          const slice = serializeSelectionSlice(selection);
          if (slice === null) return false;
          event!.preventDefault();
          clipboardData.setData('text/plain', slice);
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        CUT_COMMAND,
        (event) => {
          const clipboardData = event && 'clipboardData' in event ? event.clipboardData : null;
          if (!clipboardData) return false;
          const selection = $getSelection();
          if (!$isRangeSelection(selection) || selection.isCollapsed()) return false;
          const slice = serializeSelectionSlice(selection);
          if (slice === null) return false;
          event!.preventDefault();
          clipboardData.setData('text/plain', slice);
          selection.removeText();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        PASTE_COMMAND,
        (event) => {
          const clipboardData = event && 'clipboardData' in event ? event.clipboardData : null;
          if (!clipboardData) return false;
          const rawPlain = clipboardData.getData('text/plain');
          if (!rawPlain) return false;
          const plain = rawPlain.replace(/\r\n?/g, '\n');
          const segments = parsePromptMentions(plain, refsRef.current, isZhRef.current);
          const hasMention = segments.some((s) => s.type === 'mention');
          if (!hasMention) return false;

          event!.preventDefault();
          let selection = $getSelection();
          if (!$isRangeSelection(selection)) {
            $getRoot().selectEnd();
            selection = $getSelection();
          }
          if (!$isRangeSelection(selection)) return true;

          const nodes: LexicalNode[] = [];
          for (const seg of segments) {
            if (seg.type === 'mention') {
              nodes.push($createPromptMentionNode(seg.token));
            } else if (seg.text) {
              const lines = seg.text.split('\n');
              lines.forEach((line, idx) => {
                if (idx > 0) nodes.push($createLineBreakNode());
                if (line) nodes.push($createTextNode(line));
              });
            }
          }
          if (nodes.length > 0) {
            selection.insertNodes(nodes);
          }
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    ];

    return () => {
      for (const unregister of cleanups) unregister();
    };
  }, [editor]);

  useEffect(() => {
    let activeRoot: HTMLElement | null = null;
    const handleSyntheticInput = (event: Event) => {
      if (event.isTrusted || !activeRoot || editor.isComposing()) return;
      event.stopImmediatePropagation();
      const nextText = activeRoot.textContent ?? '';
      if (nextText === lastEmittedRef.current) return;
      lastEmittedRef.current = nextText;
      onEmptyChangeRef.current(nextText.length === 0);
      onChangeRef.current(nextText);
      queueMicrotask(() => {
        if (lastEmittedRef.current !== nextText) return;
        editor.update(
          () => {
            populateRootFromPrompt(nextText, refsRef.current, isZhRef.current);
          },
          { tag: EXTERNAL_SYNC_TAG },
        );
      });
    };
    const unregisterRoot = editor.registerRootListener((rootElement, prevRootElement) => {
      if (prevRootElement) {
        prevRootElement.removeEventListener('input', handleSyntheticInput, true);
      }
      activeRoot = rootElement;
      if (rootElement) {
        rootElement.addEventListener('input', handleSyntheticInput, true);
      }
    });
    return () => {
      if (activeRoot) {
        activeRoot.removeEventListener('input', handleSyntheticInput, true);
      }
      unregisterRoot();
    };
  }, [editor, lastEmittedRef]);

  return null;
}

export const PromptMentionEditor = forwardRef<PromptMentionEditorHandle, PromptMentionEditorProps>(
  function PromptMentionEditor(
    {
      value,
      refs,
      isZh,
      placeholder,
      ariaLabel,
      expanded = false,
      onChange,
      onSelectionChange,
      onAtTrigger,
      onSubmit,
      onEditorMouseDown,
      onLocateNode,
      mentionMenuOpen = false,
      onMenuKey,
    },
    ref,
  ) {
    const editorRef = useRef<LexicalEditor | null>(null);
    const lastEmittedRef = useRef<string | null>(null);
    const [isEmpty, setIsEmpty] = useState(value.length === 0);

    const initialConfig = useMemo(
      () => ({
        namespace: 'OpenTvPromptMentionEditor',
        nodes: [PromptMentionNode],
        theme: {
          paragraph: 'otv-dock-prompt-paragraph',
        },
        onError(error: Error) {
          console.error('PromptMentionEditor error:', error);
        },
      }),
      [],
    );

    const contextValue = useMemo<PromptMentionContextValue>(
      () => ({ refs, isZh, onLocateNode }),
      [refs, isZh, onLocateNode],
    );

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          const editor = editorRef.current;
          if (!editor) return;
          editor.getRootElement()?.focus();
          editor.focus();
        },
        insertMention: (token, opts) => {
          const editor = editorRef.current;
          if (!editor) return;
          editor.getRootElement()?.focus();
          editor.update(
            () => {
              let selection = $getSelection();
              if (!$isRangeSelection(selection)) {
                $getRoot().selectEnd();
                selection = $getSelection();
              }
              if (!$isRangeSelection(selection)) return;

              const triggerQuery = opts?.replaceTriggerQuery;
              if (typeof triggerQuery === 'string' && selection.isCollapsed()) {
                const anchorNode = selection.anchor.getNode();
                if ($isTextNode(anchorNode)) {
                  const full = anchorNode.getTextContent();
                  const offset = selection.anchor.offset;
                  const before = full.slice(0, offset);
                  const triggerText = `@${triggerQuery}`;
                  if (before.endsWith(triggerText)) {
                    const tokenStart = offset - triggerText.length;
                    const beforeText = full.slice(0, tokenStart);
                    const afterText = full.slice(offset);
                    const mentionNode = $createPromptMentionNode(token);
                    const trailingSpace = afterText.startsWith(' ') ? null : $createTextNode(' ');

                    if (!beforeText && !afterText) {
                      anchorNode.replace(mentionNode);
                      if (trailingSpace) {
                        mentionNode.insertAfter(trailingSpace);
                        trailingSpace.selectEnd();
                      } else {
                        mentionNode.selectNext();
                      }
                      return;
                    }

                    if (beforeText) {
                      anchorNode.setTextContent(beforeText);
                      anchorNode.insertAfter(mentionNode);
                    } else {
                      anchorNode.replace(mentionNode);
                    }

                    const afterNode = afterText ? $createTextNode(afterText) : null;
                    if (trailingSpace) {
                      mentionNode.insertAfter(trailingSpace);
                      if (afterNode) trailingSpace.insertAfter(afterNode);
                      trailingSpace.selectEnd();
                    } else if (afterNode) {
                      mentionNode.insertAfter(afterNode);
                      afterNode.select(0, 0);
                    } else {
                      mentionNode.selectNext();
                    }
                    return;
                  }
                }
              }

              // Ensure a leading space when directly following a non-space character
              const nodesToInsert: LexicalNode[] = [];
              if (selection.isCollapsed()) {
                const anchorNode = selection.anchor.getNode();
                if ($isTextNode(anchorNode)) {
                  const before = anchorNode.getTextContent().slice(0, selection.anchor.offset);
                  if (before.length > 0 && !/\s$/.test(before)) {
                    nodesToInsert.push($createTextNode(' '));
                  }
                }
              }

              const mentionNode = $createPromptMentionNode(token);
              const trailingSpace = $createTextNode(' ');
              nodesToInsert.push(mentionNode, trailingSpace);
              selection.insertNodes(nodesToInsert);
              trailingSpace.selectEnd();
            },
            { tag: HISTORY_PUSH_TAG },
          );
          onAtTrigger?.(null);
        },
      }),
      [onAtTrigger],
    );

    return (
      <PromptMentionContext.Provider value={contextValue}>
        <div
          className="otv-dock-prompt-shell nowheel nodrag"
          data-empty={isEmpty ? 'true' : undefined}
          onMouseDown={() => onEditorMouseDown?.()}
        >
          <LexicalComposer initialConfig={initialConfig}>
            <PlainTextPlugin
              contentEditable={
                <ContentEditable
                  className="otv-dock-prompt-input otv-dock-prompt-rich nowheel nodrag"
                  aria-label={ariaLabel}
                  aria-multiline="true"
                  data-expanded={expanded ? 'true' : undefined}
                  data-prompt-value={value}
                  data-empty={isEmpty ? 'true' : undefined}
                  spellCheck={false}
                />
              }
              placeholder={
                <div className="otv-dock-prompt-placeholder" aria-hidden="true">
                  {placeholder}
                </div>
              }
              ErrorBoundary={LexicalErrorBoundary}
            />
            <HistoryPlugin />
            <PromptEditorPlugins
              editorRef={editorRef}
              value={value}
              refs={refs}
              isZh={isZh}
              mentionMenuOpen={mentionMenuOpen}
              onChange={onChange}
              onSelectionChange={onSelectionChange}
              onAtTrigger={onAtTrigger}
              onSubmit={onSubmit}
              onMenuKey={onMenuKey}
              onEmptyChange={setIsEmpty}
              lastEmittedRef={lastEmittedRef}
            />
          </LexicalComposer>
        </div>
      </PromptMentionContext.Provider>
    );
  },
);
