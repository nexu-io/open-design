import { Button } from 'open-design-ui/button';
import { useId, useMemo, useRef, useState } from 'react';
import type { HtmlCommunityCategory } from '../../../../shared/html-community';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { copyTextToClipboard } from '../../utils/clipboard';
import { useIntegrationInfo } from '../useIntegrationInfo';
import { buildHtmlCommunityMcpSnippets, type HtmlMcpTabId } from './htmlCommunityMcp';
import { extractDroppedFiles, type normalizePastedHtmlDocument } from './htmlDropIngestion';
import { HtmlPastePreview } from './HtmlPastePreview';
import { LiveCoverFrame } from './HtmlUploadMetadataForm';
import { useHtmlCommunityLayout } from './htmlCommunityLayout';

export type UploadSourceTab = 'files' | 'paste' | 'project' | 'mcp';

export type WorkspaceProjectOption = {
  targetKind: 'design' | 'game' | 'motion';
  targetId: string;
  title: string;
};

type PastedHtmlAnalysis = ReturnType<typeof normalizePastedHtmlDocument>;

const SAMPLE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Interactive Orbit Card</title>
  <meta name="description" content="A lightweight interactive HTML widget ready for instant cloud sharing." />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: linen; color: sienna; font-family: system-ui, sans-serif; }
    .card { padding: 28px; border-radius: 20px; background: white; width: min(360px, 90vw); text-align: center; box-shadow: 0 18px 40px tan; }
    button { margin-top: 16px; padding: 10px 20px; border: 0; border-radius: 999px; background: coral; color: white; font-weight: 700; cursor: pointer; }
  </style>
</head>
<body>
  <main class="card">
    <h1>Interactive HTML</h1>
    <p id="count">Clicks: 0</p>
    <button id="btn">Tap to test</button>
  </main>
  <script>
    let n = 0;
    document.getElementById('btn').onclick = () => {
      n += 1;
      document.getElementById('count').textContent = 'Clicks: ' + n;
    };
  </script>
</body>
</html>`;

const ALT_SOURCE_CHIPS: ReadonlyArray<{
  tab: Exclude<UploadSourceTab, 'files'>;
  icon: string;
  label: string;
}> = [
  { tab: 'paste', icon: 'code-s-slash-line', label: 'Paste HTML' },
  { tab: 'mcp', icon: 'plug-line', label: 'Agent MCP & CLI' },
];

const AGENT_CONNECT_TABS: ReadonlyArray<readonly [HtmlMcpTabId, string, string]> = [
  ['remote', 'plug-line', 'Cloud Remote MCP'],
  ['prompt', 'code-s-slash-line', 'Full Agent Prompt'],
  ['local', 'code-s-slash-line', 'Local Stdio'],
  ['cli', 'terminal-box-line', 'CLI One-Liner'],
];

function HtmlUploadMcpPanel() {
  const { t } = useI18n();
  const { info } = useIntegrationInfo();
  const [activeMode, setActiveMode] = useState<HtmlMcpTabId>('remote');
  const [copiedTarget, setCopiedTarget] = useState<'endpoint' | 'snippet' | null>(null);

  const snippets = useMemo(() => buildHtmlCommunityMcpSnippets(info, null), [info]);
  const snippetText = snippets[activeMode];

  const copyValue = async (target: 'endpoint' | 'snippet', value: string) => {
    await copyTextToClipboard(value);
    setCopiedTarget(target);
    setTimeout(() => setCopiedTarget(prev => (prev === target ? null : prev)), 2000);
  };

  return (
    <div className="om-html-alt-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-text-muted">
          {t('Cloud Remote MCP')}
        </span>
        <Button
          type="button"
          size="sm"
          variant="plain"
          className="om-html-warm-soft-btn shrink-0"
          onClick={() => void copyValue('endpoint', snippets.endpoint)}
        >
          <RemixIcon name={copiedTarget === 'endpoint' ? 'check-line' : 'link'} size={13} />
          <span>{t(copiedTarget === 'endpoint' ? 'Copied' : 'Copy endpoint URL')}</span>
        </Button>
      </div>

      <div className="om-html-mcp-tabs" role="tablist" aria-label={t('Agent integration mode')}>
        {AGENT_CONNECT_TABS.filter(([id]) => snippets[id]).map(([id, iconName, labelKey]) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant="plain"
            className="om-html-mcp-tab"
            data-active={activeMode === id || undefined}
            onClick={() => {
              setActiveMode(id);
              setCopiedTarget(null);
            }}
          >
            <RemixIcon name={iconName} size={13} />
            <span>{t(labelKey)}</span>
          </Button>
        ))}
      </div>

      <div className="grid gap-2">
        <span className="break-all font-mono text-xs text-text-muted">
          {snippets.endpoint}
        </span>
        <pre className="om-html-mcp-code om-html-mcp-code-wrap">{snippetText}</pre>
      </div>

      <div className="flex items-center justify-end">
        <Button
          type="button"
          size="sm"
          variant="plain"
          className="om-html-warm-cta"
          onClick={() => void copyValue('snippet', snippetText)}
        >
          <RemixIcon name={copiedTarget === 'snippet' ? 'check-line' : 'file-copy-line'} size={13} />
          <span>{t(copiedTarget === 'snippet' ? 'Copied' : 'Copy')}</span>
        </Button>
      </div>
    </div>
  );
}

export function HtmlUploadDropzone({
  sourceTab,
  onToggleSourceTab,
  dragging,
  onDraggingChange,
  analyzingBundle,
  onFilesSelected,
  htmlCode,
  onHtmlCodeChange,
  onLoadSampleHtml,
  pastedAnalysis,
  title,
  category,
  projects,
  selectedProjectKey,
  onSelectProject,
  error,
}: {
  sourceTab: UploadSourceTab;
  onToggleSourceTab: (tab: Exclude<UploadSourceTab, 'files'>) => void;
  dragging: boolean;
  onDraggingChange: (dragging: boolean) => void;
  analyzingBundle: boolean;
  onFilesSelected: (files: File[]) => void;
  htmlCode: string;
  onHtmlCodeChange: (next: string) => void;
  onLoadSampleHtml: (sampleHtml: string) => void;
  pastedAnalysis: PastedHtmlAnalysis;
  title: string;
  category: HtmlCommunityCategory;
  projects: readonly WorkspaceProjectOption[];
  selectedProjectKey: string;
  onSelectProject: (project: WorkspaceProjectOption) => void;
  error: string | null;
}) {
  const { t } = useI18n();
  const layout = useHtmlCommunityLayout();
  const errorId = useId();
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const handleFileList = (list: FileList | null) => {
    if (list && list.length > 0) onFilesSelected(Array.from(list));
  };

  const isPasteMode = layout === 'workspace' && sourceTab === 'paste';

  return (
    <div key={isPasteMode ? 'step-1-paste' : 'step-1'} className="grid min-w-0 grid-cols-1 gap-3 om-html-stage-enter">
      {!isPasteMode && (
        <>
          <input
            id={fileInputId}
            ref={fileInputRef}
            type="file"
            accept=".html,.htm,.zip,text/html,application/zip"
            multiple
            hidden
            onChange={e => handleFileList(e.target.files)}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            hidden
            // @ts-expect-error webkitdirectory is supported by Chromium/Safari for folder selection
            webkitdirectory=""
            onChange={e => handleFileList(e.target.files)}
          />

          <div
            className="om-html-drop-card"
            data-dragging={dragging || undefined}
            onDragOver={e => {
              e.preventDefault();
              onDraggingChange(true);
            }}
            onDragLeave={() => onDraggingChange(false)}
            onDrop={e => {
              e.preventDefault();
              onDraggingChange(false);
              void extractDroppedFiles(e.dataTransfer).then(files => {
                if (files.length > 0) onFilesSelected(files);
              });
            }}
          >
            <label htmlFor={fileInputId} className="om-html-drop-trigger">
              <span className="om-html-drop-medallion-wrap" aria-hidden="true">
                <span className="om-html-drop-medallion">
                  <RemixIcon name="upload-2-line" size={26} />
                </span>
              </span>
              <div className="grid gap-1">
                <span className="text-sm font-bold text-text-0">
                  {t('Drop your webpage here, or click to pick')}
                </span>
                <span className="text-xs text-text-muted">
                  {t('Supports a single .html file, a folder, or a .zip bundle')}
                </span>
              </div>
            </label>

            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                type="button"
                variant="plain"
                className="om-html-warm-cta"
                disabled={analyzingBundle}
                onClick={() => fileInputRef.current?.click()}
              >
                <RemixIcon name="file-code-line" size={15} />
                <span>{t('Choose File or ZIP')}</span>
              </Button>
              <Button
                type="button"
                variant="plain"
                className="om-html-warm-soft-btn"
                disabled={analyzingBundle}
                onClick={() => folderInputRef.current?.click()}
              >
                <RemixIcon name="folder-open-line" size={15} />
                <span>{t('Choose Folder')}</span>
              </Button>
            </div>
          </div>

          {analyzingBundle && (
            <div className="om-html-preflight-bar" role="status" aria-live="polite">
              <div className="om-html-preflight-opt">
                <RemixIcon name="sparkling-line" size={14} className="om-html-preflight-opt-icon" />
                <span>{t('Optimizing bundle & checking references…')}</span>
              </div>
            </div>
          )}

          <div className="om-html-alt-divider">
            <span>{t('Or start another way')}</span>
          </div>

          <div className="om-html-alt-tabs">
            {ALT_SOURCE_CHIPS.map(chip => (
              <Button
                key={chip.tab}
                type="button"
                size="sm"
                variant="plain"
                className="om-html-alt-chip"
                data-active={sourceTab === chip.tab || undefined}
                onClick={() => onToggleSourceTab(chip.tab)}
              >
                <RemixIcon name={chip.icon} size={14} />
                <span>{t(chip.label)}</span>
              </Button>
            ))}
          </div>
        </>
      )}

      {sourceTab === 'paste' && (
        <div className="om-html-alt-panel">
          <div className="flex items-center justify-between gap-2">
            <span className="om-html-field-label">{t('HTML Document')}</span>
            <Button type="button" size="sm" variant="ghost" onClick={() => onLoadSampleHtml(SAMPLE_HTML)}>
              {t('Load sample page')}
            </Button>
          </div>
          <div className="om-html-paste-split">
            <textarea
              className="om-html-warm-textarea om-html-paste-editor"
              rows={4}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? errorId : undefined}
              value={htmlCode}
              onChange={e => onHtmlCodeChange(e.target.value)}
              placeholder={t('Paste a full HTML document, fragment, or <svg>…')}
            />
            <div className="om-html-paste-preview-pane">
              <div className="om-html-paste-preview-head">
                <span className="text-xs font-semibold text-text-0">{t('Live preview')}</span>
                {pastedAnalysis.wrapped && (
                  <span className="om-html-status-pill" data-tone="success">
                    {t('Auto-wrapped as full HTML')}
                  </span>
                )}
              </div>
              <div className="om-html-paste-preview-stage">
                {!pastedAnalysis.html ? (
                  <span className="text-xs text-text-muted">{t('Preview appears live as you paste or edit HTML')}</span>
                ) : pastedAnalysis.kind === 'jsx_warning' ? (
                  <span className="text-xs text-text-muted">{t('Static HTML / SVG preview only')}</span>
                ) : (
                  <HtmlPastePreview
                    html={pastedAnalysis.html}
                    title={title.trim() || pastedAnalysis.title || t('Live preview')}
                    category={category}
                  />
                )}
              </div>
            </div>
          </div>
          {pastedAnalysis.kind === 'jsx_warning' && (
            <div className="om-html-paste-warning" role="status">
              <RemixIcon name="alert-line" size={14} />
              <span>{t('This looks like React/JSX code. Export it as a standalone .html file or .zip bundle to host directly.')}</span>
            </div>
          )}
        </div>
      )}

      {sourceTab === 'project' && (
        <div className="om-html-alt-panel">
          {projects.length > 0 ? (
            <div className="grid gap-2">
              <span className="om-html-field-label">{t('Pick a project to share right away:')}</span>
              <div className="om-html-project-list">
                {projects.map(project => {
                  const key = `${project.targetKind}:${project.targetId}`;
                  return (
                    <Button
                      key={key}
                      type="button"
                      variant="plain"
                      className="om-html-project-chip"
                      data-active={selectedProjectKey === key || undefined}
                      onClick={() => onSelectProject(project)}
                    >
                      <RemixIcon name="apps-2-line" size={14} />
                      <span className="min-w-0 flex-1 truncate">{project.title}</span>
                      <span className="om-html-project-kind">{project.targetKind}</span>
                    </Button>
                  );
                })}
              </div>
            </div>
          ) : (
            <span className="text-xs text-text-muted">
              {t('No local projects found yet — drop an HTML file or paste HTML above!')}
            </span>
          )}
        </div>
      )}

      {sourceTab === 'mcp' && <HtmlUploadMcpPanel />}

      {error && (
        <div id={errorId} className="om-html-warm-alert" role="alert">
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
