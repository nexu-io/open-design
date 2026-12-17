import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState,
} from 'react';
import { renderMarkdownToSafeHtml } from '../../artifacts/markdown';
import { cloudProjectAccess } from '../../collab/cloud-project';
import {
  applyVisualPatchToElement,
  applyVisualPatchToHtml,
  canRedoVisualHistory,
  canUndoVisualHistory,
  createVisualHistory,
  describeVisualElement,
  inspectElementInHtml,
  isVisualHistoryDirty,
  isVisualOutlineNode,
  materializeStagedVisualAssets,
  normalizeVisualTarget,
  pushVisualSnapshot,
  redoVisualHistory,
  resolveVisualTarget,
  stageUploadedVisualImage,
  undoVisualHistory,
  VISUAL_OUTLINE_ATTR,
  type CloudVisualHistory,
  type CloudVisualPatch,
  type CloudVisualSelectedElement,
  type StagedCloudVisualAsset,
} from '../../edit-mode/cloud-visual-engine';
import { useI18n } from '../../i18n';
import { DesignCloudApiError, type DesignManifestFile } from '../../providers/design-cloud-client';
import type { PreviewCommentTarget } from '../../types';
import type { CloudEditorProps } from '../FileViewer';
import {
  collectPreviewAssetPaths,
  ownerRelativeAssetPath,
  resolveRelativeAssetPath,
  rewriteInlinedCssAssetRefs,
  rewriteProjectAssetRefsToRawUrls,
  rootRelativeProjectAssetPath,
} from '../file-viewer-preview-assets';
import { SketchEditor } from '../SketchEditor';
import {
  isSketchJsonFileName,
  parseSketchWorkspaceDocument,
  serializeExcalidrawSketchScene,
} from '../sketch-model';
import { CloudVisualEditPanel, type CloudVisualApplyOptions } from './CloudVisualEditPanel';
import { editorCopy } from './editor-copy';
import styles from './CloudEditor.module.css';

interface Props extends CloudEditorProps {
  path: string;
  manifest: DesignManifestFile[];
  versionId?: string;
  historical: boolean;
  inspect: boolean;
}

type VisualShortcutAction = 'save' | 'undo' | 'redo';

interface CloudPreviewHandle {
  applyLivePatch(
    selector: string,
    elementId: string | undefined,
    patch: CloudVisualPatch,
  ): { applied: boolean; element: CloudVisualSelectedElement | null };
  selectElement(selector: string, elementId?: string): CloudVisualSelectedElement | null;
  getScrollY(): number;
}

function toCommentTarget(path: string, el: CloudVisualSelectedElement): PreviewCommentTarget {
  return {
    filePath: path,
    selector: el.selector,
    elementId: el.elementId || el.selector,
    label: el.label || el.tagName.toUpperCase(),
    text: el.text,
    htmlHint: el.hasElementChildren ? 'container' : 'text',
    position: el.rect,
  };
}

export function CloudDocument(props: Props) {
  const {
    controller, state, cloud, path, manifest, versionId, historical, source, inspect, comments, onReload,
    agentBusy = false,
  } = props;
  const { t, locale } = useI18n();
  const [text, setText] = useState<string>();
  const [history, setHistory] = useState<CloudVisualHistory>();
  const [previewMarkup, setPreviewMarkup] = useState<string>();
  const [previewReloadSeq, setPreviewReloadSeq] = useState(0);
  const [panelSyncVersion, setPanelSyncVersion] = useState(0);
  const [restoreScrollY, setRestoreScrollY] = useState<number>();
  const [readFailure, setReadFailure] = useState<'gone' | 'failed'>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [visual, setVisual] = useState(false);
  const [selected, setSelected] = useState<CloudVisualSelectedElement | null>(null);
  const [note, setNote] = useState('');
  const [attempt, retry] = useState(0);
  const [stagedAssets, setStagedAssets] = useState<Map<string, StagedCloudVisualAsset>>(() => new Map());

  const previewRef = useRef<CloudPreviewHandle>(null);
  const stagedAssetsRef = useRef<Map<string, StagedCloudVisualAsset>>(stagedAssets);
  stagedAssetsRef.current = stagedAssets;
  const latestTextRef = useRef(text);
  latestTextRef.current = text;

  const file = manifest.find(item => item.path === path)!;
  const html = /\.html?$/i.test(path);
  const markdown = /\.(md|markdown)$/i.test(path);
  const archiveImage = cloud.project.projectMode === 'archived'
    && /\.(svg|png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(path);
  const binary = archiveImage || (
    !/\.(html?|md|markdown|css|tsx?|jsx?|mjs|json|svg|txt|xml|csv|ya?ml|excalidraw)$/i.test(path)
    && !file.contentType?.startsWith('text/')
  );
  const writable = !historical && !cloudProjectAccess(cloud.project).viewerOnly;
  const hasConflict = Boolean(state.conflict)
    || (state.hasUnsavedChanges && state.remoteHeadRevision !== state.headRevision);
  const canSave = writable && !saving && !agentBusy && !hasConflict;
  const sketch = useMemo(() => (isSketchJsonFileName(path) && text !== undefined
    ? parseSketchWorkspaceDocument(text) : null), [path, text]);
  const preview = html || markdown;
  const showVisualPanel = inspect && !source && html;

  useEffect(() => {
    if (binary) return;
    const abort = new AbortController();
    stagedAssetsRef.current = new Map();
    setStagedAssets(stagedAssetsRef.current);
    void controller.readFileText(path, { versionId, signal: abort.signal }).then(value => {
      if (abort.signal.aborted) return;
      setText(value);
      setHistory(createVisualHistory(value));
      setPreviewMarkup(value);
      setPreviewReloadSeq(n => n + 1);
      setPanelSyncVersion(n => n + 1);
      setSelected(null);
    }, cause => {
      if (!abort.signal.aborted) {
        setReadFailure(cause instanceof DesignCloudApiError && cause.status === 410 ? 'gone' : 'failed');
      }
    });
    return () => abort.abort();
  }, [controller, path, versionId, binary, attempt]);

  // Keep previewMarkup synced while in Source view so switching back to Preview renders
  // the latest visual/source HTML on the very first mount without a double reload.
  useEffect(() => {
    if (source && text !== undefined && previewMarkup !== text) {
      setPreviewMarkup(text);
    }
  }, [source, text, previewMarkup]);

  const syncPreviewMarkupToLatest = useCallback(() => {
    if (latestTextRef.current !== undefined) {
      setPreviewMarkup(latestTextRef.current);
    }
  }, []);

  const withCleanImageSrc = useCallback(
    (el: CloudVisualSelectedElement, sourceHtml = latestTextRef.current): CloudVisualSelectedElement => {
      if (!el.isImage || !sourceHtml) return el;
      const fromSource = inspectElementInHtml(sourceHtml, el);
      return fromSource && fromSource.imageSrc !== undefined
        ? { ...el, imageSrc: fromSource.imageSrc }
        : el;
    },
    [],
  );

  const edit = useCallback((value: string, manual = false) => {
    if (!writable || saving || agentBusy) return;
    controller.setDirty(true);
    setVisual(manual);
    setText(value);
    setHistory(prev => (prev ? pushVisualSnapshot(prev, value) : createVisualHistory(value)));
    if (!manual) setPreviewMarkup(value);
    setError('');
  }, [writable, saving, agentBusy, controller]);

  const save = useCallback(async (content: string, manual = visual, overwrite = false) => {
    if (!writable || saving || agentBusy) return false;
    if (!overwrite && hasConflict) return false;
    setSaving(true);
    setError('');
    try {
      const staged = stagedAssetsRef.current.size > 0
        ? materializeStagedVisualAssets(content, stagedAssetsRef.current.values(), path)
        : { html: content, assetFiles: [] };
      const expectedRevision = overwrite
        ? (state.remoteHeadRevision ?? state.headRevision ?? undefined)
        : undefined;
      await controller.saveSnapshot({
        puts: [
          { path, content: staged.html, contentType: file.contentType },
          ...staged.assetFiles,
        ],
        source: manual ? 'visual' : 'manual',
        label: path,
        ...(expectedRevision !== undefined && { expectedRevision }),
      });
      stagedAssetsRef.current = new Map();
      setStagedAssets(stagedAssetsRef.current);
      setText(staged.html);
      setHistory(createVisualHistory(staged.html));
      setPreviewMarkup(staged.html);
      setPanelSyncVersion(n => n + 1);
      return true;
    } catch (cause) {
      if (!(cause instanceof DesignCloudApiError && [409, 423].includes(cause.status))) {
        setError(editorCopy[locale][4]);
      }
      return false;
    } finally {
      setSaving(false);
    }
  }, [
    writable, saving, agentBusy, hasConflict, visual, controller, path, file.contentType,
    locale, state.remoteHeadRevision, state.headRevision,
  ]);

  const handleApplyVisualPatch = useCallback((patch: CloudVisualPatch, options?: CloudVisualApplyOptions) => {
    if (!writable || saving || agentBusy || !history) return;
    const targetSelector = options?.target?.selector ?? selected?.selector;
    const targetElementId = options?.target ? options.target.elementId : selected?.elementId;
    if (!targetSelector) return;

    const { html: nextHtml, applied } = applyVisualPatchToHtml(
      history.present,
      targetSelector,
      patch,
      targetElementId,
    );
    if (!applied) return;
    const nextHistory = pushVisualSnapshot(history, nextHtml, { coalesceKey: options?.coalesceKey });
    setHistory(nextHistory);
    setText(nextHtml);
    setVisual(true);
    setError('');
    controller.setDirty(isVisualHistoryDirty(nextHistory));

    // Apply directly to the live iframe DOM at 60fps without reloading srcDoc.
    const liveResult = previewRef.current?.applyLivePatch(targetSelector, targetElementId, patch)
      ?? { applied: false, element: null };
    if (!liveResult.applied) {
      setRestoreScrollY(previewRef.current?.getScrollY());
      setPreviewMarkup(nextHtml);
      setPreviewReloadSeq(n => n + 1);
    }

    const editingCurrentSelection = selected?.selector === targetSelector
      && selected?.elementId === targetElementId;
    if (!editingCurrentSelection) return;

    if (patch.delete) {
      setSelected(null);
      setPanelSyncVersion(n => n + 1);
      return;
    }
    if (liveResult.element) {
      setSelected(withCleanImageSrc(liveResult.element, nextHtml));
      return;
    }
    setSelected(prev => (prev ? inspectElementInHtml(nextHtml, prev) ?? prev : null));
  }, [writable, saving, agentBusy, selected, history, controller, withCleanImageSrc]);

  const handleUndo = useCallback(() => {
    if (!writable || saving || agentBusy || !history || !canUndoVisualHistory(history)) return;
    const nextHistory = undoVisualHistory(history);
    setHistory(nextHistory);
    setText(nextHistory.present);
    setRestoreScrollY(previewRef.current?.getScrollY());
    setPreviewMarkup(nextHistory.present);
    // Increment reload sequence so iframe always reloads even if returning to initial previewMarkup.
    setPreviewReloadSeq(n => n + 1);
    setPanelSyncVersion(n => n + 1);
    controller.setDirty(isVisualHistoryDirty(nextHistory));
    setSelected(prev => inspectElementInHtml(nextHistory.present, prev));
  }, [writable, saving, agentBusy, history, controller]);

  const handleRedo = useCallback(() => {
    if (!writable || saving || agentBusy || !history || !canRedoVisualHistory(history)) return;
    const nextHistory = redoVisualHistory(history);
    setHistory(nextHistory);
    setText(nextHistory.present);
    setRestoreScrollY(previewRef.current?.getScrollY());
    setPreviewMarkup(nextHistory.present);
    setPreviewReloadSeq(n => n + 1);
    setPanelSyncVersion(n => n + 1);
    controller.setDirty(isVisualHistoryDirty(nextHistory));
    setSelected(prev => inspectElementInHtml(nextHistory.present, prev));
  }, [writable, saving, agentBusy, history, controller]);

  const handleDiscard = useCallback(() => {
    if (saving) return;
    stagedAssetsRef.current = new Map();
    setStagedAssets(stagedAssetsRef.current);
    controller.setDirty(false);
    setError('');
    if (hasConflict) {
      onReload();
      return;
    }
    if (!history) return;
    const reset = createVisualHistory(history.baseHtml);
    setHistory(reset);
    setText(reset.present);
    setRestoreScrollY(previewRef.current?.getScrollY());
    setPreviewMarkup(reset.present);
    // Force iframe remount so live DOM mutations made since initial load are completely reverted.
    setPreviewReloadSeq(n => n + 1);
    setPanelSyncVersion(n => n + 1);
    setSelected(prev => inspectElementInHtml(reset.present, prev));
  }, [saving, controller, hasConflict, onReload, history]);

  const handleUploadImage = useCallback(async (uploadFile: File): Promise<string | null> => {
    const staged = await stageUploadedVisualImage(uploadFile);
    const next = new Map(stagedAssetsRef.current);
    next.set(staged.path, staged);
    stagedAssetsRef.current = next;
    setStagedAssets(next);
    return ownerRelativeAssetPath(path, staged.path);
  }, [path]);

  const getStagedAsset = useCallback(
    (projectPath: string) => stagedAssetsRef.current.get(projectPath),
    [],
  );

  const handleSelectAncestor = useCallback((selector: string, elementId?: string) => {
    const next = previewRef.current?.selectElement(selector, elementId);
    if (next) {
      setSelected(withCleanImageSrc(next));
      setPanelSyncVersion(n => n + 1);
      setNote('');
    }
  }, [withCleanImageSrc]);

  const handleVisualShortcut = useCallback((action: VisualShortcutAction) => {
    if (!inspect || source || !html || !writable) return;
    if (action === 'save') {
      if (state.hasUnsavedChanges && latestTextRef.current !== undefined) {
        void save(latestTextRef.current, visual, false);
      }
      return;
    }
    if (action === 'undo') {
      handleUndo();
    } else if (action === 'redo') {
      handleRedo();
    }
  }, [inspect, source, html, writable, state.hasUnsavedChanges, visual, save, handleUndo, handleRedo]);

  // Keyboard shortcuts for Visual Edit mode on parent window (iframe window delegates to the same handler).
  useEffect(() => {
    if (!inspect || source || !html || !writable) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        handleVisualShortcut('save');
        return;
      }
      const activeTag = (event.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select') return;
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        handleVisualShortcut('undo');
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        handleVisualShortcut('redo');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspect, source, html, writable, handleVisualShortcut]);

  if (binary) {
    const url = controller.buildFileUrl(path, { versionId });
    return (
      <div className={styles.surface}>
        {cloud.project.projectMode === 'archived' && (
          <p className={styles.notice}>
            <bdi>{path}</bdi> · {file.sizeBytes} B · {file.contentType || 'application/octet-stream'}
          </p>
        )}
        {(archiveImage || file.contentType?.startsWith('image/')) && <img alt={path} src={url} />}
        <a href={url} download={path.split('/').pop()}>{t('fileViewer.download')}</a>
      </div>
    );
  }

  if (text === undefined || previewMarkup === undefined || !history) {
    return (
      <div className={styles.notice}>
        {readFailure ? (
          <span role="alert">
            {readFailure === 'gone' ? editorCopy[locale][2] : t('fileViewer.versions.previewFailed')}
            <button onClick={() => { setReadFailure(undefined); retry(n => n + 1); }}>{t('preview.retry')}</button>
          </span>
        ) : t('common.loading')}
      </div>
    );
  }

  const commentTarget = selected ? toCommentTarget(path, selected) : undefined;
  const targetPins = commentTarget
    ? comments.previews.filter(pin => pin.filePath === path && pin.selector === commentTarget.selector)
    : [];

  return (
    <>
      <div className={styles.surface}>
        {error && <div role="alert" className={styles.notice}>{error}</div>}
        {sketch && writable && !source ? (
          <SketchEditor
            fileName={path}
            scene={sketch.scene}
            legacyItems={sketch.items}
            dirty={state.hasUnsavedChanges}
            saving={saving}
            onSceneChange={scene => edit(serializeExcalidrawSketchScene(scene, path), true)}
            onSave={scene => save(scene ? serializeExcalidrawSketchScene(scene, path) : text, true)}
          />
        ) : preview && !source ? (
          <CloudPreview
            ref={previewRef}
            {...props}
            markup={markdown ? renderMarkdownToSafeHtml(previewMarkup) : previewMarkup}
            reloadSeq={previewReloadSeq}
            stagedAssets={stagedAssets}
            getStagedAsset={getStagedAsset}
            selectedSelector={selected?.selector}
            selectedElementId={selected?.elementId}
            restoreScrollY={restoreScrollY}
            onSyncPreviewMarkup={syncPreviewMarkupToLatest}
            onShortcut={handleVisualShortcut}
            onSelect={(element, fromHydration) => {
              setSelected(withCleanImageSrc(element));
              setPanelSyncVersion(n => n + 1);
              if (!fromHydration) setNote('');
            }}
          />
        ) : (
          <textarea
            className={styles.source}
            dir="ltr"
            spellCheck={false}
            aria-label={t('fileViewer.source')}
            value={text}
            readOnly={!writable || saving || agentBusy}
            onChange={event => { setSelected(null); edit(event.target.value, false); }}
            onKeyDown={event => {
              if ((event.ctrlKey || event.metaKey) && event.key === 's') {
                event.preventDefault();
                if (state.hasUnsavedChanges) void save(text, false);
              }
            }}
          />
        )}
        {writable && !showVisualPanel && (
          <div className={`${styles.toolbar} ${styles.row}`}>
            <span className={styles.fill} />
            <button
              className={styles.primary}
              disabled={!canSave || !state.hasUnsavedChanges}
              onClick={() => void save(text, visual, false)}
            >
              {state.busy ? t('preview.retry') : t('fileViewer.save')}
            </button>
          </div>
        )}
      </div>
      {showVisualPanel && (
        <aside className={styles.panel}>
          <CloudVisualEditPanel
            selected={selected}
            syncVersion={panelSyncVersion}
            writable={writable}
            dirty={state.hasUnsavedChanges}
            canUndo={canUndoVisualHistory(history)}
            canRedo={canRedoVisualHistory(history)}
            saving={saving}
            conflict={hasConflict}
            busy={Boolean(state.busy)}
            agentBusy={agentBusy}
            onApplyPatch={handleApplyVisualPatch}
            onSelectAncestor={handleSelectAncestor}
            onUploadImage={handleUploadImage}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onSave={overwrite => void save(text, true, overwrite)}
            onDiscard={handleDiscard}
          />
          {commentTarget && (
            <div className={styles.commentSection}>
              {targetPins.map(pin => (
                <p key={pin.id}>
                  <strong>{pin.authorDisplayName}</strong> {pin.note}
                </p>
              ))}
              {!historical && comments.canComment && (
                <>
                  <input
                    aria-label={t('chat.comments.placeholder')}
                    value={note}
                    onChange={event => setNote(event.target.value)}
                  />
                  <button
                    type="button"
                    disabled={!note.trim() || comments.pending}
                    onClick={async () => {
                      if (await comments.save(commentTarget, note, false)) setNote('');
                    }}
                  >
                    {t('chat.comments.add')}
                  </button>
                </>
              )}
            </div>
          )}
        </aside>
      )}
    </>
  );
}

interface CloudPreviewProps extends Props {
  markup: string;
  reloadSeq: number;
  stagedAssets: Map<string, StagedCloudVisualAsset>;
  getStagedAsset: (projectPath: string) => StagedCloudVisualAsset | undefined;
  selectedSelector?: string;
  selectedElementId?: string;
  restoreScrollY?: number;
  onSyncPreviewMarkup: () => void;
  onShortcut: (action: VisualShortcutAction) => void;
  onSelect: (target: CloudVisualSelectedElement, fromHydration?: boolean) => void;
}

function positionOutline(box: HTMLDivElement | null, target: Element | null) {
  if (!box) return;
  if (!target || !target.isConnected) {
    box.style.display = 'none';
    return;
  }
  const rect = typeof target.getBoundingClientRect === 'function'
    ? target.getBoundingClientRect()
    : { left: 0, top: 0, width: 0, height: 0 };
  if (rect.width <= 0 && rect.height <= 0) {
    box.style.display = 'none';
    return;
  }
  box.style.display = 'block';
  box.style.left = `${rect.left}px`;
  box.style.top = `${rect.top}px`;
  box.style.width = `${rect.width}px`;
  box.style.height = `${rect.height}px`;
}

const CloudPreview = forwardRef<CloudPreviewHandle, CloudPreviewProps>(function CloudPreview(
  {
    markup, reloadSeq, stagedAssets, getStagedAsset, controller, manifest, versionId, path, inspect,
    selectedSelector, selectedElementId, restoreScrollY, onSyncPreviewMarkup, onShortcut, onSelect,
  },
  ref,
) {
  const { t } = useI18n();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const hoverBoxRef = useRef<HTMLDivElement | null>(null);
  const selectBoxRef = useRef<HTMLDivElement | null>(null);
  const selectedElRef = useRef<Element | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onShortcutRef = useRef(onShortcut);
  onShortcutRef.current = onShortcut;
  const onSyncPreviewMarkupRef = useRef(onSyncPreviewMarkup);
  onSyncPreviewMarkupRef.current = onSyncPreviewMarkup;
  const inspectRef = useRef(inspect);
  inspectRef.current = inspect;

  const paths = useMemo(() => new Set(manifest.map(item => item.path)), [manifest]);
  const effectivePaths = useMemo(() => {
    if (stagedAssets.size === 0) return paths;
    const merged = new Set(paths);
    stagedAssets.forEach((_, assetPath) => merged.add(assetPath));
    return merged;
  }, [paths, stagedAssets]);

  const [stylesheets, setStylesheets] = useState<Map<string, string>>(new Map());
  const css = useMemo(() => collectPreviewAssetPaths(markup, path, paths)
    .filter(name => paths.has(name) && /\.css$/i.test(name)).sort().join('\n'), [markup, path, paths]);

  useEffect(() => {
    if (!css) return;
    const abort = new AbortController();
    const urls = new Map<string, string>();
    void Promise.all(css.split('\n').map(async name => {
      try {
        const response = await controller.readFile(name, { versionId, signal: abort.signal });
        const rewritten = rewriteInlinedCssAssetRefs(
          await response.text(),
          name,
          paths,
          asset => controller.buildFileUrl(asset, { versionId }),
        );
        if (!abort.signal.aborted) {
          urls.set(name, URL.createObjectURL(new Blob([rewritten], { type: 'text/css' })));
        }
      } catch { /* Keep the original pinned stylesheet URL if rewriting fails. */ }
    })).then(() => {
      if (!abort.signal.aborted) {
        // Flush any 60fps live edits into previewMarkup in the same batch before srcDoc reloads.
        onSyncPreviewMarkupRef.current();
        setStylesheets(urls);
      }
    });
    return () => { abort.abort(); urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [controller, css, paths, versionId]);

  useEffect(() => () => {
    cleanupListenersRef.current?.();
    cleanupListenersRef.current = null;
  }, []);

  const resolveLiveImageSrc = useCallback((rawSrc: string) => {
    if (!rawSrc || /^data:/i.test(rawSrc)) return rawSrc;
    const rootPath = rootRelativeProjectAssetPath(rawSrc, effectivePaths)
      ?? (rawSrc.startsWith('/') && !rawSrc.startsWith('//')
        ? rawSrc.replace(/^\/+/, '').split(/[?#]/)[0] || null
        : null);
    const projectPath = rootPath ?? resolveRelativeAssetPath(path, rawSrc);
    if (!projectPath) return rawSrc;
    const staged = getStagedAsset(projectPath);
    if (staged) return staged.dataUrl;
    return paths.has(projectPath) ? controller.buildFileUrl(projectPath, { versionId }) : rawSrc;
  }, [effectivePaths, paths, path, getStagedAsset, controller, versionId]);

  const ensureOutlines = useCallback((doc: Document) => {
    if (!doc.body) return;
    if (!hoverBoxRef.current || hoverBoxRef.current.ownerDocument !== doc || !hoverBoxRef.current.isConnected) {
      const hoverBox = doc.createElement('div');
      hoverBox.setAttribute(VISUAL_OUTLINE_ATTR, 'hover');
      hoverBox.style.cssText =
        'position:fixed;pointer-events:none;z-index:2147483645;outline:1.5px dashed #38bdf8;' +
        'background:rgba(56,189,248,0.08);border-radius:3px;display:none;';
      doc.body.appendChild(hoverBox);
      hoverBoxRef.current = hoverBox;
    }
    if (!selectBoxRef.current || selectBoxRef.current.ownerDocument !== doc || !selectBoxRef.current.isConnected) {
      const selectBox = doc.createElement('div');
      selectBox.setAttribute(VISUAL_OUTLINE_ATTR, 'select');
      selectBox.style.cssText =
        'position:fixed;pointer-events:none;z-index:2147483646;outline:2px solid #22c55e;' +
        'background:rgba(34,197,94,0.08);border-radius:3px;display:none;';
      doc.body.appendChild(selectBox);
      selectBoxRef.current = selectBox;
    }
  }, []);

  useImperativeHandle(ref, () => ({
    applyLivePatch(selector, elementId, patch) {
      const doc = iframeRef.current?.contentDocument;
      if (!doc || doc.URL !== 'about:srcdoc') return { applied: false, element: null };
      const target = resolveVisualTarget(doc, selector, elementId);
      if (!target) return { applied: false, element: null };
      const ok = applyVisualPatchToElement(target, patch, resolveLiveImageSrc);
      if (!ok) return { applied: false, element: null };
      if (patch.delete) {
        selectedElRef.current = null;
        positionOutline(selectBoxRef.current, null);
        return { applied: true, element: null };
      }
      selectedElRef.current = target;
      positionOutline(selectBoxRef.current, target);
      return { applied: true, element: describeVisualElement(target, doc) };
    },
    selectElement(selector, elementId) {
      const doc = iframeRef.current?.contentDocument;
      if (!doc || doc.URL !== 'about:srcdoc') return null;
      const target = resolveVisualTarget(doc, selector, elementId);
      if (!target) return null;
      selectedElRef.current = target;
      ensureOutlines(doc);
      positionOutline(selectBoxRef.current, target);
      return describeVisualElement(target, doc);
    },
    getScrollY() {
      const doc = iframeRef.current?.contentDocument;
      if (!doc || doc.URL !== 'about:srcdoc') return 0;
      return iframeRef.current?.contentWindow?.scrollY ?? 0;
    },
  }), [resolveLiveImageSrc, ensureOutlines]);

  // Hide outlines when leaving inspect mode and restore selection box when re-entering.
  useEffect(() => {
    if (!inspect) {
      positionOutline(hoverBoxRef.current, null);
      positionOutline(selectBoxRef.current, null);
      return;
    }
    const doc = iframeRef.current?.contentDocument;
    if (!doc || doc.URL !== 'about:srcdoc' || !selectedSelector) return;
    const restored = resolveVisualTarget(doc, selectedSelector, selectedElementId);
    if (restored) {
      selectedElRef.current = restored;
      ensureOutlines(doc);
      positionOutline(selectBoxRef.current, restored);
    }
  }, [inspect, selectedSelector, selectedElementId, ensureOutlines]);

  const body = rewriteProjectAssetRefsToRawUrls(
    markup,
    path,
    effectivePaths,
    name => stylesheets.get(name) ?? stagedAssets.get(name)?.dataUrl ?? controller.buildFileUrl(name, { versionId }),
  );
  // The parent may inspect the DOM, but project scripts, forms and nested browsing contexts stay disabled.
  const policy = "default-src 'none'; style-src 'self' 'unsafe-inline' blob:; img-src 'self' data: blob:; font-src 'self' data:; base-uri 'none'";

  return (
    <iframe
      key={reloadSeq}
      ref={iframeRef}
      title={t('common.preview')}
      sandbox="allow-same-origin"
      referrerPolicy="no-referrer"
      srcDoc={`<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">${body}`}
      onLoad={event => {
        const iframe = event.currentTarget;
        const doc = iframe.contentDocument;
        if (!doc || doc.URL !== 'about:srcdoc') return;
        cleanupListenersRef.current?.();
        cleanupListenersRef.current = null;
        hoverBoxRef.current = null;
        selectBoxRef.current = null;
        selectedElRef.current = null;

        if (restoreScrollY && iframe.contentWindow && typeof iframe.contentWindow.scrollTo === 'function') {
          iframe.contentWindow.scrollTo(0, restoreScrollY);
        }
        if (inspectRef.current && selectedSelector) {
          const restored = resolveVisualTarget(doc, selectedSelector, selectedElementId);
          if (restored) {
            selectedElRef.current = restored;
            ensureOutlines(doc);
            positionOutline(selectBoxRef.current, restored);
            const hydrated = describeVisualElement(restored, doc);
            if (hydrated) onSelectRef.current(hydrated, true);
          }
        }

        const syncOutlinePosition = () => {
          if (inspectRef.current && selectedElRef.current) {
            positionOutline(selectBoxRef.current, selectedElRef.current);
          }
        };
        const win = iframe.contentWindow;
        if (win && typeof win.addEventListener === 'function') {
          win.addEventListener('scroll', syncOutlinePosition, { passive: true });
          win.addEventListener('resize', syncOutlinePosition, { passive: true });
          cleanupListenersRef.current = () => {
            win.removeEventListener('scroll', syncOutlinePosition);
            win.removeEventListener('resize', syncOutlinePosition);
          };
        }

        doc.onkeydown = keyEvent => {
          if (!inspectRef.current || !(keyEvent.metaKey || keyEvent.ctrlKey)) return;
          const key = keyEvent.key.toLowerCase();
          if (key === 's') {
            keyEvent.preventDefault();
            onShortcutRef.current('save');
          } else if (key === 'z' && !keyEvent.shiftKey) {
            keyEvent.preventDefault();
            onShortcutRef.current('undo');
          } else if ((key === 'z' && keyEvent.shiftKey) || key === 'y') {
            keyEvent.preventDefault();
            onShortcutRef.current('redo');
          }
        };

        doc.onmousemove = move => {
          if (!inspectRef.current) return;
          const raw = move.target as Element | null;
          const target = normalizeVisualTarget(raw);
          if (!target || target === doc.body || target === doc.documentElement || isVisualOutlineNode(target)) {
            positionOutline(hoverBoxRef.current, null);
            return;
          }
          ensureOutlines(doc);
          positionOutline(hoverBoxRef.current, target);
        };
        doc.onmouseleave = () => {
          positionOutline(hoverBoxRef.current, null);
        };
        doc.onclick = click => {
          // Always block link navigation inside the sandboxed srcdoc preview so the iframe
          // cannot escape `about:srcdoc` into same-origin host routes.
          click.preventDefault();
          if (!inspectRef.current) return;
          const raw = click.target as Element | null;
          const target = normalizeVisualTarget(raw);
          if (!target || target === doc.body || target === doc.documentElement || !doc.body.contains(target)) return;
          selectedElRef.current = target;
          ensureOutlines(doc);
          positionOutline(selectBoxRef.current, target);
          const described = describeVisualElement(target, doc);
          if (described) onSelectRef.current(described, false);
        };
      }}
    />
  );
});
