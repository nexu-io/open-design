import { CloudPilotSlot } from './CloudPilot';
import { useEffect, useMemo, useState } from 'react';
import { renderMarkdownToSafeHtml } from '../../artifacts/markdown';
import { cloudProjectAccess } from '../../collab/cloud-project';
import { useI18n } from '../../i18n';
import { DesignCloudApiError, type DesignManifestFile } from '../../providers/design-cloud-client';
import type { PreviewCommentTarget } from '../../types';
import type { CloudEditorProps } from '../FileViewer';
import { collectPreviewAssetPaths, rewriteInlinedCssAssetRefs, rewriteProjectAssetRefsToRawUrls } from '../file-viewer-preview-assets';
import { SketchEditor } from '../SketchEditor';
import { isSketchJsonFileName, parseSketchWorkspaceDocument, serializeExcalidrawSketchScene } from '../sketch-model';
import { editorCopy } from './editor-copy';
import styles from './CloudEditor.module.css';

interface Props extends CloudEditorProps {
  path: string;
  manifest: DesignManifestFile[];
  versionId?: string;
  historical: boolean;
  inspect: boolean;
}

export function CloudDocument(props: Props) {
  const { controller, state, cloud, path, manifest, versionId, historical, source, inspect, comments } = props;
  const { t, locale } = useI18n();
  const [text, setText] = useState<string>();
  const [readFailure, setReadFailure] = useState<'gone' | 'failed'>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [visual, setVisual] = useState(false);
  const [target, setTarget] = useState<PreviewCommentTarget>();
  const [note, setNote] = useState('');
  const [attempt, retry] = useState(0);
  const file = manifest.find(item => item.path === path)!;
  const html = /\.html?$/i.test(path);
  const markdown = /\.(md|markdown)$/i.test(path);
  const archiveImage = cloud.project.projectMode === 'archived' && /\.(svg|png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(path);
  const binary = archiveImage || !/\.(html?|md|markdown|css|tsx?|jsx?|mjs|json|svg|txt|xml|csv|ya?ml|excalidraw)$/i.test(path)
    && !file.contentType?.startsWith('text/');
  const writable = !historical && !cloudProjectAccess(cloud.project).viewerOnly;
  const canSave = writable && !saving && !state.conflict && state.remoteHeadRevision === state.headRevision;
  const sketch = useMemo(() => isSketchJsonFileName(path) && text !== undefined
    ? parseSketchWorkspaceDocument(text) : null, [path, text]);
  const preview = html || markdown;

  useEffect(() => {
    if (binary) return;
    const abort = new AbortController();
    void controller.readFileText(path, { versionId, signal: abort.signal }).then(value => {
      if (!abort.signal.aborted) setText(value);
    }, cause => {
      if (!abort.signal.aborted) setReadFailure(cause instanceof DesignCloudApiError && cause.status === 410 ? 'gone' : 'failed');
    });
    return () => abort.abort();
  }, [controller, path, versionId, binary, attempt]);

  function edit(value: string, manual = false) {
    if (!writable || saving) return;
    controller.setDirty(true);
    setVisual(manual);
    setText(value);
    setError('');
  }

  async function save(content: string, manual = visual) {
    if (!canSave) return false;
    setSaving(true);
    setError('');
    try {
      await controller.saveSnapshot({
        puts: [{ path, content, contentType: file.contentType }], source: manual ? 'visual' : 'manual', label: path,
      });
      return true;
    } catch (cause) {
      if (!(cause instanceof DesignCloudApiError && [409, 423].includes(cause.status))) {
        setError(editorCopy[locale][4]);
      }
      return false;
    } finally { setSaving(false); }
  }

  if (binary) {
    const url = controller.buildFileUrl(path, { versionId });
    return <div className={styles.surface}>
      {cloud.project.projectMode === 'archived' && <p className={styles.notice}>
        <bdi>{path}</bdi> · {file.sizeBytes} B · {file.contentType || 'application/octet-stream'}
      </p>}
      {(archiveImage || file.contentType?.startsWith('image/')) && <img alt={path} src={url} />}
      <a href={url} download={path.split('/').pop()}>{t('fileViewer.download')}</a>
      {writable && <CloudPilotSlot />}
    </div>;
  }
  if (text === undefined) return <div className={styles.notice}>{readFailure
    ? <span role="alert">{readFailure === 'gone' ? editorCopy[locale][2] : t('fileViewer.versions.previewFailed')}
      <button onClick={() => { setReadFailure(undefined); retry(n => n + 1); }}>{t('preview.retry')}</button></span>
    : t('common.loading')}</div>;

  function changeElement(field: 'color' | 'text', value: string) {
    if (!target || !text) return;
    const doc = new DOMParser().parseFromString(text, 'text/html');
    const element = doc.querySelector<HTMLElement>(target.selector);
    if (!element) return;
    if (field === 'color') element.style.color = value;
    else if (!element.childElementCount) element.textContent = value;
    else return;
    edit((doc.doctype ? new XMLSerializer().serializeToString(doc.doctype) + '\n' : '') + doc.documentElement.outerHTML, true);
  }

  return <>
    <div className={styles.surface}>
      {error && <div role="alert" className={styles.notice}>{error}</div>}
      {sketch && writable && !source
        ? <SketchEditor fileName={path} scene={sketch.scene} legacyItems={sketch.items}
            dirty={state.hasUnsavedChanges} saving={saving}
            onSceneChange={scene => edit(serializeExcalidrawSketchScene(scene, path), true)}
            onSave={scene => save(scene ? serializeExcalidrawSketchScene(scene, path) : text, true)} />
        : preview && !source
        ? <CloudPreview {...props} markup={markdown ? renderMarkdownToSafeHtml(text) : text}
            onSelect={element => { setTarget(element); setNote(''); }} />
        : <textarea className={styles.source} dir="ltr" spellCheck={false} aria-label={t('fileViewer.source')}
            value={text} readOnly={!writable || saving} onChange={event => { setTarget(undefined); edit(event.target.value); }}
            onKeyDown={event => {
              if ((event.ctrlKey || event.metaKey) && event.key === 's') {
                event.preventDefault();
                if (state.hasUnsavedChanges) void save(text);
              }
            }} />}
      {writable && <CloudPilotSlot />}
      {writable && <div className={`${styles.toolbar} ${styles.row}`}>
        <span className={styles.fill} />
        <button className={styles.primary} disabled={!canSave || !state.hasUnsavedChanges}
          onClick={() => void save(text)}>{state.busy ? t('preview.retry') : t('fileViewer.save')}</button>
      </div>}
    </div>
    {inspect && !source && html && <aside className={styles.panel}>
      {!target ? t('manualEdit.empty') : <>
        <strong>{target.label}</strong>
        {writable && <div className={styles.row} key={target.selector}>
          {target.htmlHint === 'text' && <input aria-label={t('fileViewer.textTool')} defaultValue={target.text}
            onChange={event => changeElement('text', event.target.value)} />}
          <input type="color" aria-label={t('sketch.color')} onChange={event => changeElement('color', event.target.value)} />
        </div>}
        {comments.previews.filter(pin => pin.filePath === path && pin.selector === target.selector)
          .map(pin => <p key={pin.id}><strong>{pin.authorDisplayName}</strong> {pin.note}</p>)}
        {!historical && comments.canComment && <>
          <input aria-label={t('chat.comments.placeholder')} value={note} onChange={event => setNote(event.target.value)} />
          <button disabled={!note.trim() || comments.pending} onClick={async () => {
            if (await comments.save(target, note, false)) setNote('');
          }}>{t('chat.comments.add')}</button>
        </>}
      </>}
    </aside>}
  </>;
}

function CloudPreview({ markup, controller, manifest, versionId, path, inspect, onSelect }: Props & {
  markup: string;
  onSelect: (target: PreviewCommentTarget) => void;
}) {
  const { t } = useI18n();
  const paths = useMemo(() => new Set(manifest.map(item => item.path)), [manifest]);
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
        const rewritten = rewriteInlinedCssAssetRefs(await response.text(), name, paths,
          asset => controller.buildFileUrl(asset, { versionId }));
        if (!abort.signal.aborted) urls.set(name, URL.createObjectURL(new Blob([rewritten], { type: 'text/css' })));
      } catch { /* Keep the original pinned stylesheet URL if rewriting fails. */ }
    })).then(() => { if (!abort.signal.aborted) setStylesheets(urls); });
    return () => { abort.abort(); urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [controller, css, paths, versionId]);
  const body = rewriteProjectAssetRefsToRawUrls(markup, path, paths,
    name => stylesheets.get(name) ?? controller.buildFileUrl(name, { versionId }));
  // The parent may inspect the DOM, but project scripts, forms and nested browsing contexts stay disabled.
  const policy = "default-src 'none'; style-src 'self' 'unsafe-inline' blob:; img-src 'self' data: blob:; font-src 'self' data:; base-uri 'none'";
  return <iframe key={inspect ? 'inspect' : 'preview'} title={t('common.preview')} sandbox="allow-same-origin" referrerPolicy="no-referrer"
    srcDoc={`<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">${body}`}
    onLoad={event => {
      const doc = event.currentTarget.contentDocument;
      if (!doc || doc.URL !== 'about:srcdoc') return;
      doc.onclick = click => {
        click.preventDefault();
        const element = click.target as HTMLElement;
        if (!inspect || !element.tagName || !doc.body.contains(element)) return;
        const parts: string[] = [];
        for (let node: Element | null = element; node && node !== doc.body; node = node.parentElement) {
          parts.unshift(`:nth-child(${Array.prototype.indexOf.call(node.parentElement!.children, node) + 1})`);
        }
        const selector = ['body', ...parts].join(' > ');
        const { x, y, width, height } = element.getBoundingClientRect();
        onSelect({ filePath: path, selector, elementId: element.id || selector, label: element.tagName,
          text: element.textContent ?? '', htmlHint: element.childElementCount ? 'container' : 'text',
          position: { x, y, width, height } });
      };
    }} />;
}
