import { Button } from 'open-design-ui/button';
import { useEffect, useState } from 'react';
import { canvasPresets } from '../../../shared/composition-canvas';
import { platformExportTargets } from '../../../shared/platform-export';
import { PlatformIcon } from '../../../packages/design-system/react/PlatformIcon';
import { Tab, TabPanel, Tabs, TabsList } from '../components/ui/Tabs';
import { isStreamableHttpTransport } from '../../../shared/integration-info';
import type { IntegrationInfo } from '../../../shared/integration';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { GITHUB_REPOSITORY } from './githubRepository';
import { mcpCapabilities, mcpClientComparison, mcpFaq, mcpReviewGuide, mcpScenarios, mcpWorkflowComparison } from './mcpCapabilities';
import { cloudMcpCapabilities, cloudMcpClientComparison, cloudMcpFaq, cloudMcpReviewGuide, cloudMcpWorkflowComparison } from './mcpCloudGuide';
import { SettingsError } from './settingsPrimitives';
import { RiArrowDownSLine, RiCheckLine, RiExternalLinkLine, RiFileCopyLine, RiSparklingLine } from 'open-design-ui/icons';

type DevTab = 'tools' | 'compat' | 'privacy' | 'faq';

const MCP_TOOL_SUMMARIES: Readonly<Record<string, string>> = {
  openmotion_game_create: 'Create a game',
  openmotion_game_get: 'Game info',
  openmotion_list_templates: 'Index templates from the catalog to browse IDs, summaries, and short-form metadata.',
  openmotion_get_template: 'Read one exact template by templateId along with its TEMPLATE.md guidance.',
  openmotion_list_skills: 'Index library video Skills to discover reusable editing techniques by scenario.',
  openmotion_get_skill: 'Read one exact library Skill by ID and its instructions.',
  openmotion_create_project: 'Create an independent editable OpenMotion project from a prompt, template ID, or reference video ID.',
  openmotion_get_project: 'List workspace projects or inspect a project’s files, revision, session, and current version.',
  openmotion_edit_project: 'Apply structured file edits to an existing OpenMotion project with optimistic revision checks.',
  openmotion_manage_project: 'Rename, duplicate, trash, restore, delete projects, or manage project review comments.',
  openmotion_project_archive: 'Export editable project ZIP archives or inspect archive download metadata.',
  openmotion_open_preview: 'Open a project preview, start a work round, or navigate the user to a workspace target.',
  openmotion_import_assets: 'Import images, video, audio, or fonts into a project via upload ticket, public HTTPS URL, or workspace library asset.',
  openmotion_assets: 'Compatibility name for the original nine asset actions. Use openmotion_assets_use to read media content.',
  openmotion_assets_use: 'Generate, track, inspect, and import reusable workspace image, video, and audio assets.',
  openmotion_media_use: 'Discover available media providers, model IDs, entitlements, and parameter schemas.',
  openmotion_export_request: 'Queue a background MP4 export from an explicit project version and immutable snapshot.',
  openmotion_export_cancel: 'Cancel a queued or running MP4 export owned by the specified project.',
  openmotion_show_video: 'Display a fallback player for a completed, technically verified MP4 export.',
  openmotion_list_versions: 'List saved project content snapshots and version history.',
  openmotion_restore_version: 'Restore an explicitly selected project snapshot as a new version.',
  openmotion_design_catalog: 'Browse Design Studio HTML scenarios, starter templates, design systems, and craft rules.',
  openmotion_design_project: 'Create, inspect, preview, export, or import HTML Design Studio projects.',
  openmotion_design_edit: 'Read and edit files in an HTML Design Studio project with revision checks and version history.',
  openmotion_design_comments: 'List, create, resolve, update, and delete review annotations on an HTML Design Studio project.',
};

function ComparisonTable({
  label,
  columns,
  rows,
  featured = false,
}: {
  label: string;
  columns: readonly string[];
  rows: readonly (readonly string[])[];
  featured?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="om-mcp-table-wrap" tabIndex={0} role="region" aria-label={t(label)}>
      <table className="om-mcp-table" data-featured={featured}>
        <thead>
          <tr>{columns.map(column => <th key={column} scope="col">{t(column)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row[0]}>
              {row.map((cell, i) => (
                i === 0
                  ? <th scope="row" key={i}>{t(cell)}</th>
                  : <td key={i}>{featured && i === 1 && <RiCheckLine size={16} />}{t(cell)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function McpDeveloperDrawer({
  info,
  failed,
  retry,
  retrying,
  copying,
  supported,
  deepLinkExample,
  manualScenario,
  onCopyCapability,
  onOpenProviders,
  onDocLink,
  onToggleTools,
  onFaqOpen,
}: {
  info: IntegrationInfo | null;
  failed: boolean;
  retry: () => void;
  retrying: boolean;
  copying: string | null;
  supported: boolean;
  deepLinkExample?: string | null;
  manualScenario: { id: string; text: string } | null;
  onCopyCapability: (item: (typeof mcpCapabilities)[number] | (typeof cloudMcpCapabilities)[number] | (typeof mcpScenarios)[number]) => Promise<void>;
  onOpenProviders: () => void;
  onDocLink: (doc: 'mcp_tools' | 'skills' | 'agent_adapters') => void;
  onToggleTools: (expanded: boolean) => void;
  onFaqOpen: (index: number) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(Boolean(deepLinkExample));
  const [tab, setTab] = useState<DevTab>('tools');
  const isHttp = isStreamableHttpTransport(info?.transport);
  const cloudDiskless = useCloudDisklessMode();
  const designStudio = useCloudFeatureEnabled('designStudio');
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const workflows = useCloudFeatureEnabled('workflows');
  const reviewComments = useCloudFeatureEnabled('reviewComments');
  const brandKit = useCloudFeatureEnabled('brandKit');
  const asr = useCloudFeatureEnabled('asr');
  const examples = isHttp
    ? [...mcpCapabilities.filter(item => !['game-studio', 'capability-center'].includes(item.id) && !cloudMcpCapabilities.some(cloud => cloud.id === item.id)), ...cloudMcpCapabilities]
    : mcpCapabilities;
  const visibleExamples = [...examples, ...mcpScenarios].filter(({ id }) => {
    if (id === 'timeline-hover' || id === 'fullscreen') return false;
    if (!opentvCloudEnabled && id === 'tv') return false;
    if (!designStudio && id.startsWith('design-')) return false;
    if (!workflows && id.startsWith('scenario-')) return false;
    if (!reviewComments && id === 'review-comments') return false;
    if (!asr && id === 'transcript') return false;
    if (!isHttp && ['project-file', 'project-edit', 'clip-move'].includes(id)) return false;
    return true;
  });
  const visibleFaq = (isHttp ? cloudMcpFaq : mcpFaq).filter(([question]) => {
    if (cloudDiskless && question === 'Who makes OpenMotion?') return false;
    if (!brandKit && question === 'How is a Brand Kit different from a Template?') return false;
    if (!designStudio && question === 'How does Design Studio work in Cloud Phase 1?') return false;
    if (!workflows && question === 'How does my Agent run a workflow and save results to Assets?') return false;
    return true;
  });
  const costs = isHttp ? [
    'Connecting does not run a model or start a render. Agent subscriptions and OpenDesign media charges are separate.',
    'Media generation uses OpenDesign Cloud models and depends on workspace plan entitlement and available balance. Local development supports MODEL_GATEWAY_MODE=mock without external billing.',
    'Use the same generation or export job to check progress. Cancellation depends on the task and worker state; it does not guarantee a refund.',
  ] : [
    'Connecting does not run a model or start a render. Agent subscriptions and media-provider charges are separate.',
    'Generation depends on provider access, model support and available quota. There is no universal free-generation allowance or fixed completion time.',
    'Use the same generation or export job to check progress. Cancellation depends on the task and provider; it does not guarantee a refund.',
  ];
  const privacy = isHttp ? [
    'External MCP Agents authenticate via OAuth 2.1 or scoped Personal Access Tokens—browser session cookies are never accepted on /mcp.',
    'All projects, snapshots, assets and renders stay isolated per workspace in Postgres and S3 content-addressed storage. No BYOK third-party API keys are stored in workspaces.',
    'Cloud media generation sends only the requested prompt and pinned reference assets to OpenDesign Cloud. Revoke any Personal Access Token anytime under Account settings.',
  ] : [
    'The local Agent receives access to workspace tools. Keep your existing MCP servers and connect the correct installation.',
    'Provider credentials are stored outside projects and injected by the local service. Never paste API keys into a conversation.',
    'Cloud generation sends the required prompt and reference material to the selected provider. Projects and local exports remain in your workspace.',
  ];

  useEffect(() => {
    if (!deepLinkExample) return;
    setOpen(true);
    setTab('tools');
  }, [deepLinkExample]);

  const docId = (path: string) => (
    path === 'docs/mcp-phase1-tools.md'
      ? 'mcp_tools' as const
      : path === 'docs/skills.md'
        ? 'skills' as const
        : 'agent_adapters' as const
  );

  return (
    <section className="om-mcp-dev-section" id="dev-ref" aria-label={t('Developer technical reference')}>
      <div className="om-mcp-dev-drawer" id="dev-drawer" data-open={open || undefined}>
        <Button
          variant="plain"
          className="om-mcp-dev-toggle"
          aria-expanded={open}
          onClick={() => {
            const next = !open;
            setOpen(next);
            onToggleTools(next);
          }}
        >
          <span className="om-mcp-dev-title">
            <span>{t('Developer technical reference')}</span>
            <span className="om-mcp-dev-sub">{t('MCP tool catalog · Client compatibility · Costs & local permissions')}</span>
          </span>
          <span className="om-mcp-dev-chev">
            <span>{t(open ? 'Collapse details' : 'Expand details')}</span>
            <span className="om-mcp-dev-chev-ico" aria-hidden="true">▾</span>
          </span>
        </Button>

        <Tabs value={tab} onValueChange={value => setTab(value as DevTab)} className="om-mcp-dev-body" data-open={open || undefined}>
          <TabsList className="om-mcp-dev-tabs bg-transparent" aria-label={t('Developer technical reference')}>
            <Tab value="tools" className="om-mcp-dev-tab" data-active={tab === 'tools' || undefined}>
              {t('MCP tool catalog')}
            </Tab>
            <Tab value="compat" className="om-mcp-dev-tab" data-active={tab === 'compat' || undefined}>
              {t('Client compatibility')}
            </Tab>
            <Tab value="privacy" className="om-mcp-dev-tab" data-active={tab === 'privacy' || undefined}>
              {t('Costs & local permissions')}
            </Tab>
            <Tab value="faq" className="om-mcp-dev-tab" data-active={tab === 'faq' || undefined}>
              {t('More troubleshooting Q&A')}
            </Tab>
          </TabsList>

          <TabPanel value="tools" keepMounted className="om-mcp-dev-pane" data-active={tab === 'tools' || undefined} id="mcp-capabilities">
            {info?.tools.length ? (
              <div className="om-mcp-tool-grid">
                {info.tools.map(tool => (
                  <div className="om-mcp-tool-chip" key={tool.name}>
                    <code>{tool.name}</code>
                    <span>
                      {t(
                        MCP_TOOL_SUMMARIES[tool.name]
                          || tool.description.split(/(?<=[.!?])\s+|\n/)[0]
                          || tool.description,
                      )}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="om-mcp-dev-subhead">
              <h3>{t('Your visual MCP guide')}</h3>
              <p className="om-muted">{t(isHttp
                ? 'Choose a task and copy its example into your connected Agent. Projects and assets stay in your cloud workspace; media generation uses OpenDesign Cloud models.'
                : 'Choose a task and copy its example into your connected Agent. Projects and assets stay in your workspace; media generation uses your configured providers.')}</p>
            </div>

            <div className="om-mcp-capability-grid">
              {visibleExamples.map(item => (
                <article className="om-mcp-feature" key={item.id} id={'mcp-example-' + item.id} tabIndex={-1} data-mcp-scenario={item.id}>
                  <RemixIcon name={item.icon} size={22} />
                  <h3>{t(item.title)}</h3>
                  {item.id === 'platform-export' && (
                    <div className="flex flex-wrap gap-1.5">
                      {platformExportTargets.map(platform => (
                        <span key={platform.id} title={t(platform.label)}><PlatformIcon platform={platform.id} /></span>
                      ))}
                    </div>
                  )}
                  <p>{t(item.description)}</p>
                  {item.id === 'canvas-captions' && (
                    <p className="om-muted">{t('Aspect ratio')}: {canvasPresets.map(preset => preset.ratio).join(' · ')}</p>
                  )}
                  {item.id === 'review-comments' && (
                    <details className="om-mcp-tool-details w-full" data-review-guide>
                      <summary>{t('Review data and Agent actions')}</summary>
                      <div className="flex flex-col gap-3 pb-4">
                        <div>
                          <h4>{t('Annotation tools')}</h4>
                          <p>{['Freehand pen', 'Rectangle', 'Ellipse', 'Arrow', 'Text label'].map(label => t(label)).join(' · ')}</p>
                        </div>
                        {(isHttp ? cloudMcpReviewGuide : mcpReviewGuide).map(([title, description]) => (
                          <div key={title}><h4>{t(title)}</h4><p>{t(description)}</p></div>
                        ))}
                      </div>
                    </details>
                  )}
                  {item.id === 'review-comments' && failed && <SettingsError retry={retry} loading={retrying} />}
                  <Button
                    variant="plain"
                    className="om-text-link"
                    loading={copying === item.id}
                    disabled={copying !== null || (item.id === 'review-comments' && !info)}
                    onClick={() => void onCopyCapability(item)}
                  >
                    {t('Copy an example')}
                    {copying !== item.id && <RiFileCopyLine size={14} />}
                  </Button>
                  {manualScenario?.id === item.id && (
                    <textarea
                      className="om-field w-full"
                      aria-label={t(
                        item.id === 'search-recovery'
                          ? 'Creation instruction'
                          : item.id === 'review-comments'
                            ? 'Review instruction'
                            : item.id === 'platform-export'
                              ? 'Platform export instruction'
                              : 'Complete workflow instruction',
                      )}
                      readOnly
                      rows={6}
                      value={manualScenario.text}
                      onFocus={event => event.currentTarget.select()}
                    />
                  )}
                </article>
              ))}
            </div>
          </TabPanel>

          <TabPanel value="compat" keepMounted className="om-mcp-dev-pane" data-active={tab === 'compat' || undefined} id="mcp-clients">
            <ComparisonTable
              label="Client compatibility"
              columns={['Capability', 'Codex / Claude Code / Cursor / DeepSeek', 'Desktop / other MCP clients', 'ChatGPT Cloud']}
              rows={isHttp ? cloudMcpClientComparison : mcpClientComparison}
            />
            <p className="om-mcp-footnote">{t(isHttp
              ? 'Every client connects to the same Streamable HTTP /mcp endpoint using OAuth 2.1 or a workspace Personal Access Token. ChatGPT Cloud requires a public HTTPS URL with OAuth 2.1.'
              : 'Support here describes this local installation. Your Agent must expose the tools and resources; media generation also needs an available provider.')}</p>
            <div className="om-mcp-dev-subhead" id="mcp-comparison">
              <h3>{t('Choose the workflow that fits your idea')}</h3>
            </div>
            <ComparisonTable
              label="Workflow comparison"
              columns={['Capability', 'OpenMotion + Agent', 'Direct model API', 'Studio by hand']}
              rows={isHttp ? cloudMcpWorkflowComparison : mcpWorkflowComparison}
              featured
            />
          </TabPanel>

          <TabPanel value="privacy" keepMounted className="om-mcp-dev-pane" data-active={tab === 'privacy' || undefined}>
            <div className="om-mcp-policy-grid">
              <div>
                <h3>{t('Costs & limits')}</h3>
                <ul>
                  {costs.map(text => <li key={text}>{t(text)}</li>)}
                </ul>
                <Button size="sm" variant="ghost" className="om-button h-auto" onClick={onOpenProviders}>
                  <RiSparklingLine size={16} />
                  {t(isHttp ? 'Model settings' : 'Manage providers')}
                </Button>
              </div>
              <div>
                <h3>{t('Privacy & permissions')}</h3>
                <ul>
                  {privacy.map(text => <li key={text}>{t(text)}</li>)}
                </ul>
              </div>
            </div>

            <div className="om-mcp-capability-grid om-mcp-dev-docs" id="mcp-connections">
              {([
                isHttp
                  ? ['plug-line', 'Streamable HTTP MCP', 'Connect compatible cloud and desktop Agents directly to /mcp with OAuth 2.1 or a PAT. Create and edit projects, discover templates and import assets without docker exec.', 'docs/mcp-phase1-tools.md']
                  : ['plug-line', 'MCP', 'MCP connects compatible Agents to your local workspace. Use the same tools to create and edit projects, discover templates and import assets.', 'docs/mcp-phase1-tools.md'],
                ['file-text-line', 'Production Skills', 'Give your Agent the creative workflow, reference guides and verification rules. Installed Skills and MCP resources share the maintained guidance.', 'docs/skills.md'],
                isHttp
                  ? ['code-s-slash-line', 'Cloud HTTP API', 'Authenticated workspace REST endpoints for Studio, presigned S3 asset uploads, OpenDesign model jobs and remote-worker MP4 exports.', 'docs/product/architecture.md']
                  : ['code-s-slash-line', 'Local API & CLI', 'For local development and automation. Use the documented application boundary and project safeguards; no hosted public API is provided here.', 'docs/agent-adapters.md'],
              ] as const).map(([icon, title, body, doc]) => (
                <article className="om-mcp-feature" key={title}>
                  <RemixIcon name={icon} size={22} />
                  <h3>{t(title)}</h3>
                  <p>{t(body)}</p>
                  <a
                    className="om-text-link"
                    href={`${GITHUB_REPOSITORY}/blob/main/${doc}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => onDocLink(docId(doc))}
                  >
                    {t('Documentation')}
                    <RiExternalLinkLine size={14} />
                  </a>
                </article>
              ))}
            </div>
          </TabPanel>

          <TabPanel value="faq" keepMounted className="om-mcp-dev-pane om-mcp-faq" data-active={tab === 'faq' || undefined}>
            <div className="om-mcp-dev-faq-list">
              {visibleFaq.map(([question, answer], index) => (
                <details
                  key={question}
                  className="om-mcp-faq-acc"
                  onToggle={event => {
                    if (event.currentTarget.open) onFaqOpen(index + 1);
                  }}
                >
                  <summary>
                    <span>{t(question)}</span>
                    <RiArrowDownSLine size={18} />
                  </summary>
                  <p className="om-mcp-faq-ans">{t(answer)}</p>
                </details>
              ))}
            </div>
          </TabPanel>
        </Tabs>
      </div>
    </section>
  );
}
