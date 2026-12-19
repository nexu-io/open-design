// Hand-off menu in the ChatPane header. The left split button opens the
// current design project folder in a local editor, while the dropdown also
// exposes copy-to-CLI prompts for handing the same local folder to code agents.

import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentInfo,
  HostEditor,
  HostEditorId,
  HostEditorsResponse,
} from '@open-design/contracts';
import {
  handoffTargetIdToTracking,
  type TrackingArtifactKind,
  type TrackingProjectKind,
} from '@open-design/contracts/analytics';
import { fetchHostEditors, openProjectInEditor } from '../providers/registry';
import { useAnalytics } from '../analytics/provider';
import { trackHandoffClick } from '../analytics/events';
import { useT } from '../i18n';
import { copyToClipboard } from '../lib/copy-to-clipboard';
import { Icon } from './Icon';
import { EditorIcon } from './EditorIcon';
import { AgentIcon } from './AgentIcon';
import { useManagedCloudDisabled } from './use-managed-cloud-disabled';
import { useProjectCollabContext } from '../collab/collab-context';

const PREFERRED_EDITOR_KEY = 'open-design:preferred-editor';
const PREFERRED_FRAMEWORK_KEY = 'open-design:handoff-framework';
const PROJECT_PATH_COPY_ID = 'project-path';

type HandoffTab = 'editor' | 'cli';
type FrameworkId = 'react' | 'vue' | 'svelte' | 'solid' | 'next' | 'vanilla';

interface FrameworkTarget {
  id: FrameworkId;
}

const FRAMEWORKS: FrameworkTarget[] = [
  { id: 'react' },
  { id: 'vue' },
  { id: 'svelte' },
  { id: 'solid' },
  { id: 'next' },
  { id: 'vanilla' },
];

const DEFAULT_FRAMEWORK: FrameworkTarget = FRAMEWORKS[0] ?? {
  id: 'react',
};

interface CliTarget {
  id: string;
  name: string;
  bin: string;
  available: boolean;
  version?: string | null;
}

const CLI_ORDER = [
  'amr',
  'claude',
  'codex',
  'opencode',
  'cursor-agent',
  'gemini',
  'qwen',
  'qoder',
  'copilot',
  'grok-build',
  'deepseek',
  'kimi',
  'hermes',
  'devin',
  'kiro',
  'kilo',
  'vibe',
  'antigravity',
  'aider',
  'trae-cli',
  'pi',
  'reasonix',
];

const FALLBACK_CLI_TARGETS: CliTarget[] = [
  { id: 'amr', name: 'OpenDesign', bin: 'vela', available: false },
  { id: 'claude', name: 'Claude Code', bin: 'claude', available: false },
  { id: 'codex', name: 'Codex CLI', bin: 'codex', available: false },
  { id: 'opencode', name: 'OpenCode', bin: 'opencode-cli', available: false },
  { id: 'cursor-agent', name: 'Cursor Agent', bin: 'cursor-agent', available: false },
  { id: 'qwen', name: 'Qwen Code', bin: 'qwen', available: false },
  { id: 'qoder', name: 'Qoder CLI', bin: 'qodercli', available: false },
  { id: 'copilot', name: 'GitHub Copilot CLI', bin: 'copilot', available: false },
  { id: 'grok-build', name: 'Grok Build', bin: 'grok', available: false },
  { id: 'deepseek', name: 'DeepSeek TUI', bin: 'deepseek', available: false },
  { id: 'kimi', name: 'Kimi CLI', bin: 'kimi', available: false },
  { id: 'hermes', name: 'Hermes', bin: 'hermes', available: false },
  { id: 'devin', name: 'Devin for Terminal', bin: 'devin', available: false },
  { id: 'kiro', name: 'Kiro CLI', bin: 'kiro-cli', available: false },
  { id: 'kilo', name: 'Kilo', bin: 'kilo', available: false },
  { id: 'vibe', name: 'Mistral Vibe CLI', bin: 'vibe-acp', available: false },
  { id: 'antigravity', name: 'Antigravity', bin: 'agy', available: false },
  { id: 'aider', name: 'Aider', bin: 'aider', available: false },
  { id: 'trae-cli', name: 'Trae CLI', bin: 'traecli', available: false },
  { id: 'pi', name: 'Pi', bin: 'pi', available: false },
  { id: 'reasonix', name: 'DeepSeek Reasonix', bin: 'reasonix', available: false },
];

interface Props {
  projectId: string;
  projectKind: TrackingProjectKind;
  projectName?: string;
  projectDir?: string | null;
  agents?: AgentInfo[];
  // Active artifact context, so handoff clicks carry the same artifact_id /
  // artifact_kind dimensions as the rest of the artifact_header funnel.
  // Undefined when no artifact tab is active.
  artifactId?: string;
  artifactKind?: TrackingArtifactKind;
  // Retained on the props contract for the callers that still pass them
  // (FileViewer / ProjectView). No longer read here since the OpenDesign
  // Cloud website link was removed from the CLI tab (acceptance #101).
  metricsConsent?: boolean;
  installationId?: string | null;
  embedded?: boolean;
  // Optional fallback "always open in OS file manager" — falls back to the
  // existing shell.openPath bridge in case the daemon catalogue is empty
  // (highly unlikely on macOS / Win / Linux but harmless to support).
  onRequestRevealInFinder?: () => void;
}

function readPreferred(): HostEditorId | null {
  try {
    const v = window.localStorage.getItem(PREFERRED_EDITOR_KEY);
    return (v as HostEditorId) || null;
  } catch {
    return null;
  }
}

function writePreferred(id: HostEditorId): void {
  try {
    window.localStorage.setItem(PREFERRED_EDITOR_KEY, id);
  } catch {
    // ignore — quota or sandboxed
  }
}

function readPreferredFramework(): string {
  if (typeof window === 'undefined') return DEFAULT_FRAMEWORK.id;
  try {
    const stored = window.localStorage.getItem(PREFERRED_FRAMEWORK_KEY);
    if (stored && FRAMEWORKS.some((f) => f.id === stored)) return stored;
  } catch {
    // ignore
  }
  return DEFAULT_FRAMEWORK.id;
}

function writePreferredFramework(id: string): void {
  try {
    window.localStorage.setItem(PREFERRED_FRAMEWORK_KEY, id);
  } catch {
    // ignore — quota or sandboxed
  }
}

function cliDisplayName(agent: Pick<CliTarget, 'id' | 'name'>): string {
  return agent.id === 'amr' ? 'OpenDesign' : agent.name;
}

export function mergeCliTargets(
  agents: AgentInfo[] | undefined,
  options: { managedCloudDisabled?: boolean } = {},
): CliTarget[] {
  const byId = new Map<string, CliTarget>();
  for (const target of FALLBACK_CLI_TARGETS) {
    // #9729: the daemon no longer lists the managed agent when the operator
    // turned it off, so the static fallback must not bring it back.
    if (options.managedCloudDisabled && target.id === 'amr') continue;
    byId.set(target.id, target);
  }
  for (const agent of agents ?? []) {
    byId.set(agent.id, {
      id: agent.id,
      name: cliDisplayName(agent),
      bin: agent.bin,
      available: agent.available,
      version: agent.version,
    });
  }
  return [...byId.values()].sort((a, b) => {
    const ai = CLI_ORDER.indexOf(a.id);
    const bi = CLI_ORDER.indexOf(b.id);
    const ao = ai === -1 ? Number.MAX_SAFE_INTEGER : ai;
    const bo = bi === -1 ? Number.MAX_SAFE_INTEGER : bi;
    if (ao !== bo) return ao - bo;
    return cliDisplayName(a).localeCompare(cliDisplayName(b));
  });
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

const HOST_PLATFORMS: ReadonlyArray<HostEditorsResponse['platform']> = [
  'darwin',
  'win32',
  'linux',
  'unknown',
];

// `fetchHostEditors` casts the raw `/api/editors` JSON to `HostEditorsResponse`
// without checking it, and this button now mounts in the viewer chrome on every
// artifact — so a host that answers off-contract must not be able to take the
// viewer down with it. These two helpers state the invariant the render path
// relies on: `editors` is always an array whose entries each have a non-empty
// string `id` (React key, icon lookup, preference storage, open-in request body)
// and `label` (rendered text) plus a boolean `available`; `platform` is always
// one of the four values the fallback control branches on. Entries that cannot
// satisfy that are dropped rather than rendered half-formed.
function normalizeHostEditors(value: unknown): HostEditor[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const editors: HostEditor[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const candidate = entry as Partial<HostEditor>;
    if (typeof candidate.id !== 'string' || candidate.id.length === 0) continue;
    if (typeof candidate.label !== 'string' || candidate.label.length === 0) continue;
    // A duplicate id would collide as a React key and as a `data-testid`.
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    editors.push({
      ...(candidate as HostEditor),
      available: candidate.available === true,
    });
  }
  return editors;
}

function normalizeHostPlatform(value: unknown): HostEditorsResponse['platform'] {
  return HOST_PLATFORMS.includes(value as HostEditorsResponse['platform'])
    ? (value as HostEditorsResponse['platform'])
    : 'unknown';
}

type T = ReturnType<typeof useT>;

interface CliHandoffLabels {
  promptIntro: string;
  target: string;
  cli: string;
  stepsLead: string;
  readFiles: string;
  keepDesign: string;
  produceCode: string;
  verify: string;
  commandHint: string;
  project: string;
  projectId: string;
}

function frameworkLabel(id: FrameworkId, t: T): string {
  switch (id) {
    case 'vue':
      return t('handoff.framework.vue');
    case 'svelte':
      return t('handoff.framework.svelte');
    case 'solid':
      return t('handoff.framework.solid');
    case 'next':
      return t('handoff.framework.next');
    case 'vanilla':
      return t('handoff.framework.vanilla');
    case 'react':
    default:
      return t('handoff.framework.react');
  }
}

function frameworkPromptLabel(id: FrameworkId, t: T): string {
  switch (id) {
    case 'vue':
      return t('handoff.frameworkPrompt.vue');
    case 'svelte':
      return t('handoff.frameworkPrompt.svelte');
    case 'solid':
      return t('handoff.frameworkPrompt.solid');
    case 'next':
      return t('handoff.frameworkPrompt.next');
    case 'vanilla':
      return t('handoff.frameworkPrompt.vanilla');
    case 'react':
    default:
      return t('handoff.frameworkPrompt.react');
  }
}

function buildCliHandoffPrompt({
  cli,
  frameworkPrompt,
  labels,
  projectDir,
  projectId,
  projectName,
}: {
  cli: CliTarget;
  frameworkPrompt: string;
  labels: CliHandoffLabels;
  projectDir: string;
  projectId: string;
  projectName?: string;
}): string {
  const name = projectName?.trim() || projectId;
  return `${labels.promptIntro}

\`\`\`
${projectDir}
\`\`\`

${labels.target}: ${frameworkPrompt}
${labels.cli}: ${cliDisplayName(cli)}${cli.bin ? ` (${cli.bin})` : ''}

${labels.stepsLead}
1. ${labels.readFiles}
2. ${labels.keepDesign}
3. ${labels.produceCode}
4. ${labels.verify}

${labels.commandHint}

\`\`\`bash
cd ${shellQuote(projectDir)}
\`\`\`

${labels.project}: ${name}
${labels.projectId}: ${projectId}
`;
}

export function HandoffButton({
  projectId,
  projectKind,
  projectName,
  projectDir,
  agents,
  artifactId,
  artifactKind,
  embedded = false,
  onRequestRevealInFinder,
}: Props) {
  const t = useT();
  const analytics = useAnalytics();
  const { workspaceContext } = useProjectCollabContext();
  // One-liner so every hand-off interaction emits the same
  // `ui_click` / `area=handoff` shape; callers pass only what varies. The
  // active-artifact context is attached to every event so handoff slices line
  // up with the rest of the artifact_header funnel.
  const fireHandoff = (
    props: Omit<
      Parameters<typeof trackHandoffClick>[1],
      'page_name' | 'area' | 'artifact_id' | 'artifact_kind' | 'project_id' | 'project_kind'
    >,
  ) => {
    trackHandoffClick(analytics.track, {
      page_name: 'artifact',
      area: 'handoff',
      artifact_id: artifactId,
      artifact_kind: artifactKind,
      project_id: projectId,
      project_kind: projectKind,
      ...props,
    });
  };
  const [editors, setEditors] = useState<HostEditor[]>([]);
  const [platform, setPlatform] = useState<HostEditorsResponse['platform']>('unknown');
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(embedded);
  const [busy, setBusy] = useState<HostEditorId | null>(null);
  const [copyBusy, setCopyBusy] = useState<string | null>(null);
  const [copiedCliId, setCopiedCliId] = useState<string | null>(null);
  const [frameworkId, setFrameworkId] = useState(readPreferredFramework);
  const [activeTab, setActiveTab] = useState<HandoffTab>('editor');
  const [error, setError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchHostEditors()
      .then((resp) => {
        if (cancelled) return;
        // The daemon contract always carries `editors`, but the button now
        // mounts in the viewer chrome on every artifact, so a malformed host
        // response must degrade to "no editors" instead of crashing the viewer.
        const body: Partial<HostEditorsResponse> | null =
          typeof resp === 'object' && resp !== null ? resp : null;
        setEditors(normalizeHostEditors(body?.editors));
        setPlatform(normalizeHostPlatform(body?.platform));
        setLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setEditors([]);
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (embedded) {
      setOpen(true);
      return;
    }
    if (!open) return;
    function onPointer(e: MouseEvent) {
      if (wrapRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, embedded]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const available = editors.filter((e) => e.available);
  const unavailable = editors.filter((e) => !e.available);
  const preferred = readPreferred();
  const primary =
    available.find((e) => e.id === preferred) ?? available[0] ?? null;
  const primaryTitle = primary
    ? t('handoff.openInTarget', { target: primary.label })
    : t('handoff.action');
  const managedCloudDisabled = useManagedCloudDisabled();
  const cliTargets = useMemo(
    () => mergeCliTargets(agents, { managedCloudDisabled }),
    [agents, managedCloudDisabled],
  );
  const availableCliTargets = cliTargets.filter((cli) => cli.available);
  const unavailableCliTargets = cliTargets.filter((cli) => !cli.available);
  const selectedFramework =
    FRAMEWORKS.find((framework) => framework.id === frameworkId) ?? DEFAULT_FRAMEWORK;

  async function launch(editor: HostEditor) {
    fireHandoff({
      element: 'open_editor',
      target_id: handoffTargetIdToTracking(editor.id),
      target_available: editor.available,
      handoff_tab: 'editor',
    });
    if (!editor.available) {
      // Still try — the user might have an unprobed path (e.g. macOS
      // bundle in /Applications). The daemon will return 409 if it
      // genuinely can't find it.
    }
    setError(null);
    setBusy(editor.id);
    writePreferred(editor.id);
    try {
      await openProjectInEditor(projectId, editor.id, workspaceContext);
      setOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setOpen(true);
      setActiveTab('editor');
      // Fallback: if Finder is the user's pick and the daemon spawn
      // failed, try the renderer-side reveal-in-finder bridge.
      if (editor.id === 'finder' && onRequestRevealInFinder) {
        try {
          onRequestRevealInFinder();
        } catch {
          // ignore
        }
      }
    } finally {
      setBusy(null);
    }
  }

  async function copyCliPrompt(cli: CliTarget) {
    fireHandoff({
      element: 'copy_cli_prompt',
      target_id: handoffTargetIdToTracking(cli.id),
      target_available: cli.available,
      handoff_tab: 'cli',
      framework: selectedFramework.id,
    });
    if (!projectDir) {
      setError(t('handoff.projectPathUnavailable'));
      return;
    }
    setError(null);
    setCopyBusy(cli.id);
    const cliName = cliDisplayName(cli);
    const frameworkPrompt = frameworkPromptLabel(selectedFramework.id, t);
    const prompt = buildCliHandoffPrompt({
      cli,
      frameworkPrompt,
      labels: {
        promptIntro: t('handoff.promptIntro'),
        target: t('handoff.promptTarget'),
        cli: t('handoff.promptCli'),
        stepsLead: t('handoff.promptStepsLead', { cli: cliName }),
        readFiles: t('handoff.promptReadFiles'),
        keepDesign: t('handoff.promptKeepDesign'),
        produceCode: t('handoff.promptProduceCode', { framework: frameworkPrompt }),
        verify: t('handoff.promptVerify'),
        commandHint: t('handoff.promptCommandHint'),
        project: t('handoff.promptProject'),
        projectId: t('handoff.promptProjectId'),
      },
      projectDir,
      projectId,
      projectName,
    });
    try {
      const copied = await copyToClipboard(prompt);
      if (!copied) {
        setError(t('handoff.copyFailed'));
        return;
      }
      setCopiedCliId(cli.id);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedCliId(null);
        copiedTimerRef.current = null;
      }, 1800);
    } finally {
      setCopyBusy(null);
    }
  }

  async function copyProjectPath() {
    fireHandoff({ element: 'copy_path' });
    if (!projectDir) {
      setError(t('handoff.projectPathUnavailable'));
      return;
    }
    setError(null);
    setCopyBusy(PROJECT_PATH_COPY_ID);
    try {
      const copied = await copyToClipboard(projectDir);
      if (!copied) {
        setError(t('handoff.copyFailed'));
        return;
      }
      setCopiedCliId(PROJECT_PATH_COPY_ID);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedCliId(null);
        copiedTimerRef.current = null;
      }, 1800);
    } finally {
      setCopyBusy(null);
    }
  }

  function chooseFramework(id: FrameworkId) {
    fireHandoff({ element: 'framework', framework: id, handoff_tab: 'cli' });
    setFrameworkId(id);
    writePreferredFramework(id);
    setError(null);
    setCopiedCliId(null);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }

  if (!loaded) {
    return null;
  }

  // No available editors — render a Finder/Explorer/File-Manager single-button
  // fallback so the surface is never blank, including the true zero-editor
  // response where the daemon reports `editors: []`.
  if (available.length === 0) {
    const fallbackLabel = platform === 'win32' ? 'Explorer' : platform === 'linux' ? 'File Manager' : 'Finder';
    const fallbackId: HostEditorId =
      platform === 'win32' ? 'explorer' : platform === 'linux' ? 'file-manager' : 'finder';
    // Wrap the solo button so a daemon spawn failure can surface an
    // inline error next to it — without this, ProjectView's
    // `<HandoffButton projectId={…} />` (no reveal callback) turns a
    // rejected `openProjectInEditor` into a silent no-op.
    return (
      <div className="handoff-wrap handoff-wrap--solo" data-testid="handoff-wrap">
        <button
          type="button"
          className="handoff-trigger handoff-trigger--solo od-tooltip"
          title={t('handoff.fallbackTitle', { target: fallbackLabel })}
          data-tooltip={t('handoff.fallbackTitle', { target: fallbackLabel })}
          data-tooltip-placement="bottom"
          disabled={busy === fallbackId}
          onClick={() => {
            // The fallback opens the project folder in the OS file manager.
            // finder / explorer / file-manager are real entries in the daemon's
            // open-in catalogue (open / explorer / xdg-open), so this performs a
            // genuine reveal rather than a no-op; the renderer reveal bridge is a
            // secondary fallback if the daemon spawn fails.
            fireHandoff({
              element: 'open_editor',
              target_id: handoffTargetIdToTracking(fallbackId),
              target_available: false,
              handoff_tab: 'editor',
            });
            setError(null);
            setBusy(fallbackId);
            void openProjectInEditor(projectId, fallbackId, workspaceContext)
              .catch((err) => {
                setError(err instanceof Error ? err.message : String(err));
                onRequestRevealInFinder?.();
              })
              .finally(() => setBusy(null));
          }}
        >
          {busy === fallbackId ? (
            <Icon name="spinner" size={20} />
          ) : (
            <EditorIcon editorId={fallbackId} size={20} />
          )}
          <span className="handoff-trigger-label">{fallbackLabel}</span>
        </button>
        {error ? (
          <div className="handoff-menu-error" role="alert" data-testid="handoff-fallback-error">
            {error}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className={`handoff-wrap${open ? ' open' : ''}${embedded ? ' handoff-wrap--embedded' : ''}`}
      ref={wrapRef}
      data-testid="handoff-wrap"
    >
      {/* Split control: the labeled left side launches the preferred
          editor, the right caret opens the picker. Sibling buttons
          (instead of a nested caret) so the caret has its own real
          tap target and so we don't render an invalid button-in-button. */}
      {embedded ? null : (
      <div className="handoff-split">
        <button
          type="button"
          className="handoff-trigger od-tooltip"
          data-testid="handoff-trigger"
          title={primaryTitle}
          data-tooltip={primaryTitle}
          data-tooltip-placement="bottom"
          aria-label={primaryTitle}
          onClick={() => {
            if (primary && busy !== primary.id) {
              // Record the button intent first (the most common path through
              // this surface), carrying the preferred editor as target so it
              // is distinguishable from picking the same editor in the
              // dropdown; launch() then emits `open_editor` for the actual
              // target launch.
              fireHandoff({
                element: 'trigger',
                target_id: handoffTargetIdToTracking(primary.id),
                target_available: primary.available,
                handoff_tab: 'editor',
              });
              void launch(primary);
            } else {
              fireHandoff({ element: 'trigger' });
              setOpen((v) => !v);
            }
          }}
          disabled={busy !== null}
        >
          {primary ? (
            <>
              {busy === primary.id ? (
                <Icon name="spinner" size={20} />
              ) : (
                <EditorIcon editorId={primary.id} size={20} />
              )}
              <span className="handoff-trigger-label sr-only">
                {primaryTitle}
              </span>
            </>
          ) : (
            <>
              <EditorIcon editorId="finder" size={20} />
              <span className="handoff-trigger-label sr-only">{primaryTitle}</span>
            </>
          )}
        </button>
        <button
          type="button"
          className="handoff-caret od-tooltip"
          aria-label={t('handoff.chooseTargetAria')}
          title={t('handoff.chooseTargetAria')}
          data-tooltip={t('handoff.chooseTargetAria')}
          data-tooltip-placement="bottom"
          data-testid="handoff-caret"
          onClick={() => {
            fireHandoff({ element: 'caret' });
            setOpen((v) => !v);
          }}
          disabled={busy !== null}
        >
          <Icon name="chevron-down" size={14} />
        </button>
      </div>
      )}
      {open ? (
        <div className="handoff-menu" role="dialog" aria-label={t('handoff.optionsAria')} data-testid="handoff-menu">
          <div className="handoff-menu-tabs" role="tablist" aria-label={t('handoff.optionsAria')}>
            <button
              type="button"
              className={`handoff-menu-tab${activeTab === 'editor' ? ' active' : ''}`}
              role="tab"
              aria-selected={activeTab === 'editor'}
              onClick={() => {
                fireHandoff({ element: 'tab', handoff_tab: 'editor' });
                setActiveTab('editor');
              }}
            >
              {t('handoff.editorSection')}
            </button>
            <button
              type="button"
              className={`handoff-menu-tab${activeTab === 'cli' ? ' active' : ''}`}
              role="tab"
              aria-selected={activeTab === 'cli'}
              onClick={() => {
                fireHandoff({ element: 'tab', handoff_tab: 'cli' });
                setActiveTab('cli');
              }}
            >
              {t('handoff.cliSection')}
            </button>
          </div>
          <div className="handoff-path-row" data-testid="handoff-project-path">
            <button
              type="button"
              className={`handoff-path-button${copiedCliId === PROJECT_PATH_COPY_ID ? ' copied' : ''}`}
              onClick={() => void copyProjectPath()}
              disabled={copyBusy === PROJECT_PATH_COPY_ID || !projectDir}
              title={projectDir ?? t('handoff.projectPathUnavailable')}
              aria-label={copiedCliId === PROJECT_PATH_COPY_ID ? t('handoff.copied') : t('designFiles.copyPath')}
            >
              <span className="handoff-path-button-main">
                <span className="handoff-path-button-icon" aria-hidden>
                  <Icon
                    name={
                      copyBusy === PROJECT_PATH_COPY_ID
                        ? 'spinner'
                        : copiedCliId === PROJECT_PATH_COPY_ID
                          ? 'check'
                          : 'copy'
                    }
                    size={14}
                  />
                </span>
                <span className="handoff-path-button-label">
                  {copiedCliId === PROJECT_PATH_COPY_ID ? t('handoff.copied') : t('designFiles.copyPath')}
                </span>
              </span>
            </button>
          </div>
          {activeTab === 'editor' ? (
            <section className="handoff-menu-block" role="tabpanel">
              <div className="handoff-target-group">
                <div className="handoff-target-group-title">{t('common.installed')}</div>
                <div className="handoff-target-rail handoff-editor-rail">
                  {available.map((editor) => (
                    <button
                      key={editor.id}
                      type="button"
                      className="handoff-menu-item handoff-target-card"
                      data-testid={`handoff-menu-item-${editor.id}`}
                      onClick={() => void launch(editor)}
                      disabled={busy === editor.id}
                      title={t('handoff.openInTarget', { target: editor.label })}
                    >
                      {busy === editor.id ? (
                        <Icon name="spinner" size={24} />
                      ) : (
                        <EditorIcon editorId={editor.id} size={24} />
                      )}
                      <span className="handoff-target-label">{editor.label}</span>
                      <Icon className="handoff-target-arrow" name="chevron-right" size={14} />
                    </button>
                  ))}
                </div>
              </div>
              {unavailable.length > 0 ? (
                <div className="handoff-target-group">
                  <div className="handoff-target-group-title">{t('handoff.notInstalled')}</div>
                  <div className="handoff-target-rail handoff-editor-rail handoff-target-rail--unavailable">
                    {unavailable.map((editor) => (
                      <button
                        key={editor.id}
                        type="button"
                        className="handoff-menu-item handoff-target-card dim"
                        data-testid={`handoff-menu-item-${editor.id}`}
                        onClick={() => void launch(editor)}
                        disabled={busy === editor.id}
                        title={t('handoff.notDetectedTitle', { target: editor.label })}
                      >
                        {busy === editor.id ? (
                          <Icon name="spinner" size={24} />
                        ) : (
                          <EditorIcon editorId={editor.id} size={24} />
                        )}
                        <span className="handoff-target-label">{editor.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>
          ) : (
            <section className="handoff-menu-block" role="tabpanel">
              <div className="handoff-framework-block" role="group" aria-label={t('handoff.framework')}>
                <span className="handoff-framework-label">{t('handoff.framework')}</span>
                <div className="handoff-framework-grid">
                  {FRAMEWORKS.map((framework) => (
                    <button
                      key={framework.id}
                      type="button"
                      className={`handoff-framework-chip${framework.id === selectedFramework.id ? ' active' : ''}`}
                      aria-pressed={framework.id === selectedFramework.id}
                      onClick={() => chooseFramework(framework.id)}
                    >
                      {frameworkLabel(framework.id, t)}
                    </button>
                  ))}
                </div>
              </div>
              {availableCliTargets.length > 0 ? (
                <div className="handoff-target-group">
                  <div className="handoff-target-group-title">{t('common.installed')}</div>
                  <div className="handoff-target-rail handoff-cli-rail">
                    {availableCliTargets.map((cli) => {
                      const copied = copiedCliId === cli.id;
                      return (
                        <button
                          key={cli.id}
                          type="button"
                          className={[
                            'handoff-menu-item',
                            'handoff-target-card',
                            'handoff-cli-card',
                            copied ? 'copied' : '',
                          ].filter(Boolean).join(' ')}
                          data-testid={`handoff-cli-item-${cli.id}`}
                          onClick={() => void copyCliPrompt(cli)}
                          disabled={copyBusy === cli.id}
                          title={t('handoff.copyPromptForTarget', { target: cliDisplayName(cli) })}
                        >
                          {copyBusy === cli.id ? (
                            <Icon name="spinner" size={24} />
                          ) : (
                            <AgentIcon id={cli.id} size={24} />
                          )}
                          <span className="handoff-target-copy">
                            <span className="handoff-target-label">{cliDisplayName(cli)}</span>
                            <span className="handoff-target-meta">
                              {copied ? t('handoff.copied') : t('handoff.copyPrompt')}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              <div className="handoff-target-group">
                <div className="handoff-target-group-title">{t('handoff.notInstalled')}</div>
                <div className="handoff-target-rail handoff-cli-rail handoff-target-rail--unavailable">
                  {unavailableCliTargets.map((cli) => {
                    const copied = copiedCliId === cli.id;
                    return (
                      <button
                        key={cli.id}
                        type="button"
                        className={[
                          'handoff-menu-item',
                          'handoff-target-card',
                          'handoff-cli-card',
                          'dim',
                          copied ? 'copied' : '',
                        ].filter(Boolean).join(' ')}
                        data-testid={`handoff-cli-item-${cli.id}`}
                        onClick={() => void copyCliPrompt(cli)}
                        disabled={copyBusy === cli.id}
                        title={t('handoff.copyPromptForTarget', { target: cliDisplayName(cli) })}
                      >
                        {copyBusy === cli.id ? (
                          <Icon name="spinner" size={24} />
                        ) : (
                          <AgentIcon id={cli.id} size={24} />
                        )}
                        <span className="handoff-target-label">{cliDisplayName(cli)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          )}
          {error ? (
            <>
              <div className="handoff-menu-divider" />
              <div className="handoff-menu-error">{error}</div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
