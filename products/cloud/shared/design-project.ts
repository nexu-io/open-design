/**
 * Design Studio contract shared by the design-projects domain service, its HTTP adapter,
 * the public MCP tools and the Studio editor. OpenMotion runs no design agent: external
 * Agents create and iterate through the openmotion_design_* tools; Studio previews,
 * annotates, versions, exports and hands briefs to those Agents.
 */
import type { ReviewAnnotation } from './review-comments.ts';
import { cloudInstallGuideUrl, guideUrl, isCloudIntegration, isStreamableHttpTransport, setupGuideUrl, setupReadmeUrl, setupSkillUrl } from './integration-info.ts';
import type { IntegrationInfo } from './integration.ts';

import type {
  WebPublicationRecord,
  WebPublishMode,
  WebPublishStatus,
  WebPublishStatusResponse,
} from './web-publish.ts';

export const DESIGN_API = '/motion-api/design';
export const DESIGN_TOOL_NAMES = [
  'openmotion_design_catalog',
  'openmotion_design_project',
  'openmotion_design_edit',
  'openmotion_design_comments',
  'openmotion_design_verify',
] as const;
export type DesignToolName = typeof DESIGN_TOOL_NAMES[number];

/** Preview mode decides editor chrome; the stored files are always plain HTML/CSS/JS/assets. */
export type DesignPreviewMode = 'html' | 'deck' | 'document' | 'webgl' | 'live';

type HtmlScenario = {
  id: string; label: string; icon: string; hint: string; mode: DesignPreviewMode; entry: string;
  /** Open Design project kind / metadata.intent for round-trip export and import. */
  openDesign: { kind: 'prototype' | 'deck' | 'other'; intent?: string };
  examples: readonly string[];
};
type LinkedScenario = { id: string; label: string; icon: string; hint: string; studio: 'motion' | 'cinema' | 'sound' | 'design-image' };

/** HTML scenarios are design projects. Linked scenarios route to the studio that already owns them. */
export const designScenarios = [
  { id: 'prototype', label: 'Prototype', icon: 'layout-line', hint: 'Interactive web and app mockups.', mode: 'html', entry: 'index.html', openDesign: { kind: 'prototype' },
    examples: ['Design a high-converting website for an AI CRM with a clear hero, feature story, proof points and trial CTA.', 'Build an analytics dashboard for a subscription business with revenue, churn and cohort views.'] },
  { id: 'mobile-app', label: 'Mobile App', icon: 'smartphone-line', hint: 'Mobile app interfaces previewed in a 390×844 phone frame.', mode: 'html', entry: 'index.html', openDesign: { kind: 'prototype', intent: 'mobile-app' },
    examples: ['Prototype a mobile fitness coaching app covering goal setup, weekly plans, workout check-ins and progress review.', 'Design an iOS personal finance app with account balance, recent transactions, budget rings and quick transfer.', 'Create a mobile travel companion app with itinerary timeline, boarding pass card and offline city tips.'] },
  { id: 'deck', label: 'Slide deck', icon: 'slideshow-line', hint: 'Presentations with speaker notes, exportable to PDF and PPTX.', mode: 'deck', entry: 'index.html', openDesign: { kind: 'deck' },
    examples: ['Design an investor pitch with market sizing, growth model, product advantage and three-year forecast data.', 'Create a 10-slide weekly product review with metrics, shipped work, risks and next steps.'] },
  { id: 'document', label: 'Document', icon: 'file-text-line', hint: 'Resumes, reports and print-ready PDFs.', mode: 'document', entry: 'index.html', openDesign: { kind: 'other', intent: 'document' },
    examples: ['Draft a one-page resume for a senior product designer with summary, experience, skills and selected work.', 'Write a two-page quarterly finance report with KPIs, charts and commentary.'] },
  { id: 'poster', label: 'Poster', icon: 'file-image-line', hint: 'Promotional posters, key visuals and social visual cards.', mode: 'html', entry: 'index.html', openDesign: { kind: 'other', intent: 'poster' },
    examples: ['Design a vertical 3:4 launch poster with bold editorial typography, high-contrast focal art and clear event details.', 'Create a social cover card with one crisp headline, concise highlights and balanced safe margins.'] },
  { id: 'web-clone', label: 'Website clone', icon: 'global-line', hint: 'Rebuild a reference website as editable HTML.', mode: 'html', entry: 'index.html', openDesign: { kind: 'prototype', intent: 'web-clone' },
    examples: ['Website URL to clone: https://example.com — rebuild the home page as responsive, editable HTML.'] },
  { id: 'live-artifact', label: 'Live artifact', icon: 'layout-grid-line', hint: 'Data-backed dashboards that refresh from data.json.', mode: 'live', entry: 'index.html', openDesign: { kind: 'prototype', intent: 'live-artifact' },
    examples: ['Create a live sales dashboard driven by data.json with KPIs, a trend chart and a top-accounts table.'] },
  { id: 'webgl', label: 'WebGL', icon: 'sparkling-line', hint: 'Interactive WebGL2 experiences and shader scenes.', mode: 'webgl', entry: 'index.html', openDesign: { kind: 'prototype', intent: 'webgl-experience' },
    examples: ['Build a WebGL2 hero with a flowing particle field that reacts to the pointer and scroll.'] },
] as const satisfies readonly HtmlScenario[];

export const linkedDesignScenarios = [
  { id: 'motion-design', label: 'Motion design', icon: 'movie-line', hint: 'Editable HyperFrames motion films live in Motion Studio.', studio: 'motion' },
  { id: 'hyperframes', label: 'HyperFrames', icon: 'film-line', hint: 'Timeline HTML motion graphics live in Motion Studio.', studio: 'motion' },
  { id: 'image', label: 'Image', icon: 'image-line', hint: 'Generate or edit images in Design Studio image scenes.', studio: 'design-image' },
  { id: 'video', label: 'Video', icon: 'clapperboard-line', hint: 'Generate video clips in Cinema Studio.', studio: 'cinema' },
  { id: 'audio', label: 'Audio', icon: 'music-2-line', hint: 'Generate music and speech in Sound Studio.', studio: 'sound' },
] as const satisfies readonly LinkedScenario[];

export type DesignScenario = typeof designScenarios[number];
export type DesignScenarioId = DesignScenario['id'];
export const isDesignScenario = (value: unknown): value is DesignScenarioId => designScenarios.some(item => item.id === value);
export const findDesignScenario = (value: unknown) => designScenarios.find(item => item.id === value);

const DESIGN_SCENARIO_ALIASES: Readonly<Record<string, DesignScenarioId>> = {
  slides: 'deck',
  slide: 'deck',
  'slide-deck': 'deck',
  slidedeck: 'deck',
  ppt: 'deck',
  pptx: 'deck',
  presentation: 'deck',
  doc: 'document',
  docs: 'document',
  website: 'prototype',
  web: 'prototype',
  mobile_app: 'mobile-app',
  web_clone: 'web-clone',
  live_artifact: 'live-artifact',
};

/**
 * Normalize a canonical Design Studio scenario ID or common Agent/entry-mode alias
 * (such as `slides`/`ppt` -> `deck`, `doc` -> `document`, `website` -> `prototype`).
 * Returns `undefined` for unrecognized values so strict schema validators still reject them.
 */
export function normalizeDesignScenario(value: unknown): DesignScenarioId | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return undefined;
  if (isDesignScenario(normalized)) return normalized;
  return DESIGN_SCENARIO_ALIASES[normalized];
}

/** Same presets as Open Design. Desktop fills the pane (null = fluid). */
export const designViewports = [
  { id: 'desktop', label: 'Desktop', icon: 'computer-line', width: null, height: null },
  { id: 'tablet', label: 'Tablet', icon: 'tablet-line', width: 820, height: 1180 },
  { id: 'mobile', label: 'Mobile', icon: 'smartphone-line', width: 390, height: 844 },
] as const;
export type DesignViewportId = typeof designViewports[number]['id'];

export const designExportFormats = ['zip', 'open-design', 'html', 'pdf', 'png', 'pptx'] as const;
export type DesignExportFormat = typeof designExportFormats[number];

export type DesignDeployMode = WebPublishMode;
export type DesignDeploymentStatus = WebPublishStatus;
export type DesignDeploymentRecord = WebPublicationRecord;
export type DesignDeployStatusResponse = WebPublishStatusResponse;

export type DesignProject = {
  id: string; title: string; scenario: DesignScenarioId; entry: string;
  designSystemId: string | null; templateId: string | null;
  source: 'blank' | 'template' | 'import' | 'duplicate';
  createdAt: number; updatedAt: number; trashedAt: number | null;
  /** Workspace resource visibility in cloud mode ('team' shared in team workspaces, 'private' owner-only). */
  visibility?: 'private' | 'team';
  /** Creator display name and avatar URL when listed in cloud mode. */
  ownerName?: string | null;
  ownerAvatarUrl?: string | null;
  /** Whether the requesting user owns this project (controls visibility/delete actions). */
  isOwner?: boolean;
  canManageProject?: boolean;
  /** Whether the requesting user may edit this project in-place. */
  writable?: boolean;
  /** Current content identity. */
  revision: string; versionId: string | null; versionLabel: string | null;
  /**
   * Where the project's files are previewed, ending in `/`, when that is not `designRoutes.raw`: the cloud serves
   * them from the isolated preview origin with a signed, project-scoped token in the path (OPEND-6489).
   */
  previewBase?: string;
};
export type DesignFile = { path: string; size: number; sha256: string; kind: 'html' | 'css' | 'js' | 'json' | 'markdown' | 'text' | 'image' | 'font' | 'media' | 'other' };
export type DesignProjectDetail = DesignProject & { files: DesignFile[]; path: string; previewUrl: string; editorUrl: string; openComments: number };

export type DesignVersion = {
  id: string; label: string; number: number; createdAt: number;
  source: 'agent' | 'manual' | 'restore' | 'import' | 'create';
  summary: string | null; prompt: string | null; restoredFrom: string | null;
  entry?: string;
  files: { path: string; sha256: string; size: number }[];
  /** The storage revision the version was saved at, when its files are read back by revision (Shelf in the cloud). */
  revision?: string;
};

/** Annotation on a rendered HTML page. Pixel boxes are relative to the viewport at capture time. */
export type DesignCommentAnchor = {
  filePath: string;
  viewport: { id: DesignViewportId; width: number; height: number };
  scroll?: { x: number; y: number; containers?: { selector: string; x: number; y: number }[] };
  slideIndex?: number;
  isolatedSlide?: boolean;
  element?: { selector: string; elementId?: string; tagName: string; label: string; text?: string; htmlHint?: string; box: { x: number; y: number; width: number; height: number } };
  region?: { x: number; y: number; width: number; height: number };
  annotation?: ReviewAnnotation;
};
export type DesignComment = {
  id: string; projectId: string; text: string; status: 'open' | 'resolved';
  anchor: DesignCommentAnchor; sourceRevision: string; author: 'user' | 'agent';
  createdAt: number; updatedAt: number; commentRevision: number;
};

export type DesignTemplateSummary = {
  id: string; title: string; description: string; scenario: DesignScenarioId; category: string;
  tags: string[]; entry: string; previewUrl: string; examplePrompt: string | null; license: string; source: string;
};
export type DesignSystemSummary = { id: string; title: string; description: string; category: string; swatches: string[]; previewUrl: string | null };
export type DesignSkillSummary = { id: string; title: string; description: string; scenario: DesignScenarioId | null; category: string; examplePrompt: string | null };

export type DesignEditorApp = { id: string; label: string; icon: string; available: boolean };

/** HTTP adapter routes (all JSON unless stated). The Studio client and tests use these exact paths. */
export const designRoutes = {
  catalogScenarios: `${DESIGN_API}/catalog/scenarios`,            // GET
  catalogTemplates: `${DESIGN_API}/catalog/templates`,            // GET ?scenario=&q=&limit=&cursor=
  catalogTemplate: (id: string) => `${DESIGN_API}/catalog/templates/${encodeURIComponent(id)}`,
  catalogTemplatePreview: (id: string, path = '') => `${DESIGN_API}/catalog/templates/${encodeURIComponent(id)}/preview/${path}`, // GET static
  catalogSystems: `${DESIGN_API}/catalog/systems`,                // GET ?q=
  catalogSystem: (id: string) => `${DESIGN_API}/catalog/systems/${encodeURIComponent(id)}`,
  catalogSkills: `${DESIGN_API}/catalog/skills`,                  // GET ?scenario=&q=
  catalogSkillCover: (id: string) => `${DESIGN_API}/catalog/skills/${encodeURIComponent(id)}/cover.svg`, // GET generated SVG visual cover
  projects: `${DESIGN_API}/projects`,                             // GET ?scenario=&trashed=1 · POST create
  project: (id: string) => `${DESIGN_API}/projects/${id}`,        // GET detail · PATCH {title, expectedTitle} · DELETE (trashed only)
  visibility: (id: string) => `${DESIGN_API}/projects/${encodeURIComponent(id)}/visibility`, // PATCH {visibility}
  projectAction: (id: string, action: 'duplicate' | 'trash' | 'restore' | 'open-in' | 'reveal') => `${DESIGN_API}/projects/${id}/${action}`, // POST
  file: (id: string, path: string) => `${DESIGN_API}/projects/${id}/files/${path}`,   // GET text content {path, content, revision}
  write: (id: string) => `${DESIGN_API}/projects/${id}/write`,    // POST {requestId, expectedRevision, files:[{path,content}], deletes?:[], summary?, source:'manual'}
  importAsset: (id: string) => `${DESIGN_API}/projects/${id}/import-asset`, // POST {requestId, expectedRevision, assetId, versionId, path?}
  raw: (id: string, path = '') => `${DESIGN_API}/raw/${id}/${path}`, // GET static preview (sandboxed iframe src); ?version=<id> for history
  versions: (id: string) => `${DESIGN_API}/projects/${id}/versions`, // GET
  restore: (id: string, versionId: string) => `${DESIGN_API}/projects/${id}/versions/${versionId}/restore`, // POST {requestId, expectedRevision}
  comments: (id: string) => `${DESIGN_API}/projects/${id}/comments`, // GET · POST {requestId, text, anchor, expectedRevision}
  comment: (id: string, commentId: string) => `${DESIGN_API}/projects/${id}/comments/${commentId}`, // PATCH {status|text, expectedCommentRevision} · DELETE
  commentPreview: (id: string, commentId: string) => `${DESIGN_API}/projects/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}/preview?view=viewport`, // GET viewport image for a saved annotation
  exportProject: (id: string) => `${DESIGN_API}/projects/${id}/export`, // POST {format, versionId?, filePath?} → binary download
  exportDownload: (id: string, exportId: string) => `${DESIGN_API}/projects/${encodeURIComponent(id)}/exports/${encodeURIComponent(exportId)}?download=1`, // GET safe same-origin attachment download
  deploy: (id: string) => `${DESIGN_API}/projects/${id}/deploy`, // GET status · POST {filePath?, workspaceId?, deployMode?} · DELETE unpublish
  importProjects: `${DESIGN_API}/import`,                         // POST multipart file (zip) or JSON {sourcePath}
  editors: `${DESIGN_API}/editors`,                               // GET DesignEditorApp[]
  events: (id: string) => `${DESIGN_API}/projects/${id}/state`,   // GET {revision, versionId, openComments} for cheap polling
} as const;

/** Where Studio loads a project file for preview: the isolated preview origin in the cloud, the raw route otherwise. */
export const designPreviewHref = (project: Pick<DesignProject, 'id' | 'previewBase'>, filePath = '') =>
  project.previewBase ? `${project.previewBase}${filePath}` : designRoutes.raw(project.id, filePath);

/** The prefix of a signed cloud design preview token; `src/auth/design-preview-token.ts` signs with it. */
export const DESIGN_PREVIEW_TOKEN_PREFIX = 'om_dpt_' as const;

/** How long before its signed token ends Studio moves an open cloud preview, or a list of them, to newer addresses. */
export const DESIGN_PREVIEW_RENEW_MARGIN_MS = 5 * 60_000;

/** Matches the path token segment in a cloud design preview address (`.../~t/om_dpt_<claims>.<signature>/`). */
const DESIGN_PREVIEW_TOKEN_SEGMENT_RE = /\/~t\/([^/?#]+)\//;

/** Whether a URL carries a signed cloud design preview token segment (`/~t/om_dpt_.../`). */
export function hasDesignPreviewToken(url: string | undefined): boolean {
  const segment = url?.match(DESIGN_PREVIEW_TOKEN_SEGMENT_RE)?.[1];
  if (!segment) return false;
  try {
    return decodeURIComponent(segment).startsWith(DESIGN_PREVIEW_TOKEN_PREFIX);
  } catch {
    // fail-open: malformed percent-encoding cannot be a valid signed preview token
    return false;
  }
}

/**
 * Decodes the `iat` and `exp` UNIX-second claims from a signed cloud design preview URL
 * (`.../~t/om_dpt_<claims>.<signature>/`), or returns null when absent or unreadable.
 */
export function parseDesignPreviewTokenClaims(url: string | undefined): { iat: number; exp: number } | null {
  const segment = url?.match(DESIGN_PREVIEW_TOKEN_SEGMENT_RE)?.[1];
  if (!segment) return null;
  try {
    const token = decodeURIComponent(segment);
    if (!token.startsWith(DESIGN_PREVIEW_TOKEN_PREFIX)) return null;
    const payload = token.slice(DESIGN_PREVIEW_TOKEN_PREFIX.length).split('.')[0]!.replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(payload + '='.repeat((4 - (payload.length % 4)) % 4))) as { iat?: unknown; exp?: unknown };
    if (
      typeof claims.iat !== 'number'
      || typeof claims.exp !== 'number'
      || !Number.isFinite(claims.iat)
      || !Number.isFinite(claims.exp)
      || !(claims.exp > claims.iat)
    ) {
      return null;
    }
    return { iat: claims.iat, exp: claims.exp };
  } catch {
    // fail-open: unreadable or malformed preview token claims are treated as absent so callers re-sign
    return null;
  }
}

/**
 * How long the token in a cloud preview address (`.../~t/om_dpt_<claims>.<signature>/`) lasts from when it was signed,
 * in milliseconds; null for a local address or a token whose claims cannot be read. Only the token's own `iat` and `exp`
 * are compared, so a viewer's clock that differs from the service's does not matter.
 */
export function designPreviewLifetimeMs(previewBase: string | undefined): number | null {
  const claims = parseDesignPreviewTokenClaims(previewBase);
  return claims ? (claims.exp - claims.iat) * 1000 : null;
}

/**
 * How long after Studio received a cloud preview address it should move to a newer one: shortly before the token
 * ends, measured on the viewer's own clock from when the address arrived. Null when the address never needs renewing.
 */
export function designPreviewRenewAfterMs(previewBase: string | undefined): number | null {
  const lifetime = designPreviewLifetimeMs(previewBase);
  return lifetime === null ? null : Math.max(lifetime - DESIGN_PREVIEW_RENEW_MARGIN_MS, 60_000);
}

/** Studio editor deep link. Design projects never use the Motion #project/ hash. */
export const designEditorHref = (projectId: string) => `/design/projects/${encodeURIComponent(projectId)}`;

const fence = (value: string) => value.replace(/```/g, '`\u200b``');

export type DesignPromptIntegration = Pick<IntegrationInfo, 'previewUrl' | 'dataDirectory'> & Partial<Pick<IntegrationInfo, 'deployment' | 'templateSource' | 'templateEnvironment' | 'transport'>>;

/**
 * Self-contained MCP install/connect bootstrap block included in every Design Studio Agent
 * hand-off prompt so users who have never installed OpenMotion MCP can paste one single
 * instruction and have their Agent install/connect and continue seamlessly.
 */
function designMcpSetupLines(integration?: DesignPromptIntegration | null, locale?: string | null): string[] {
  const fullInfo = integration && 'transport' in integration && integration.transport ? (integration as IntegrationInfo) : null;
  const installGuide = setupGuideUrl(fullInfo);
  let origin: string | null = null;
  if (integration?.previewUrl) {
    try { origin = new URL(integration.previewUrl).origin; } catch { origin = integration.previewUrl; }
  }
  const cloud = isCloudIntegration(integration);
  const zh = locale === 'zh-CN';

  if (cloud && origin) {
    const mcpUrl = isStreamableHttpTransport(integration?.transport) ? integration.transport.url : `${origin}/mcp`;
    const cloudGuide = cloudInstallGuideUrl(origin);
    if (zh) {
      return [
        'MCP 接入（如果当前 Agent 尚未接入该环境的 OpenMotion 云端 MCP，请先完成以下步骤再继续）：',
        '1. 先检查当前 Agent 是否已连接到下方 MCP 端点；如已连接，直接跳过接入并执行下方创作流程。',
        `2. 未连接时，请按云端接入指引（${cloudGuide}）完成 Streamable HTTP MCP 接入与 OAuth 2.1 授权（不要安装 npm 包、克隆仓库或启动本地 stdio 服务；不要执行新建模板引导，完成后直接继续当前任务）。`,
        `- 当前 Studio 地址：${origin}`,
        integration?.dataDirectory ? `- 当前工作区：${integration.dataDirectory}` : null,
        `- MCP 端点：${mcpUrl}`,
        `- 云端接入指引：${cloudGuide}`,
      ].filter((line): line is string => line !== null);
    }
    return [
      'MCP setup (complete first if OpenMotion Cloud MCP is not yet connected to this endpoint):',
      '1. Check whether this Agent is already connected to the MCP endpoint below. If connected, skip setup and continue with Workflow below.',
      `2. Otherwise, follow the cloud connection guide (${cloudGuide}) to connect Streamable HTTP MCP and authorize via OAuth 2.1 (do not install an npm package, clone the repo, or start local stdio; skip generic template onboarding and continue directly with this task).`,
      `- Studio URL: ${origin}`,
      integration?.dataDirectory ? `- Workspace: ${integration.dataDirectory}` : null,
      `- MCP endpoint: ${mcpUrl}`,
      `- Cloud connection guide: ${cloudGuide}`,
    ].filter((line): line is string => line !== null);
  }

  const connectionGuide = origin ? guideUrl({ previewUrl: origin }, 'mcp') : null;
  const isDocker = integration?.deployment?.type === 'docker';

  if (zh) {
    return [
      'MCP 安装与接入（如果当前 Agent 尚未安装或连接 OpenMotion MCP，请先完成以下步骤再继续）：',
      '1. 先检查当前 Agent 是否已连接 openmotion MCP 服务并可见 openmotion_design_* 工具；如已连接，直接跳过安装并执行下方创作流程。',
      `2. 未连接时，先阅读 OpenMotion 主 Skill（${setupSkillUrl}）、快速开始 README（${setupReadmeUrl}）和安装指南（${installGuide}）。`,
      '3. 优先检查并复用本机已有的 OpenMotion 安装与工作区（保留已有工程、凭据及其他 MCP 配置）；仅在未安装时安装。配置并接入本机 stdio openmotion MCP 服务，重新加载工具后调用 openmotion_design_catalog（action=list_scenarios）验证连接成功后再继续。仅写入配置不代表连接成功；遇到阻碍请直接说明。',
      origin ? `- 当前 Studio 地址：${origin}` : null,
      integration?.dataDirectory ? `- 当前工作区：${integration.dataDirectory}` : null,
      connectionGuide ? `- 本机 MCP 接入指引与配置：${connectionGuide}` : null,
      isDocker && origin ? `- 容器接入配置：${origin}/connect/config?host=mcp（通过 docker exec 进入现有容器，保留当前容器和工作区，不另装宿主运行时）` : null,
    ].filter((line): line is string => line !== null);
  }

  return [
    'MCP setup (complete first if OpenMotion MCP is not yet installed or connected in this Agent):',
    '1. Check whether the `openmotion` MCP server is already connected and `openmotion_design_*` tools are available. If already connected, skip setup and continue with Workflow below.',
    `2. Otherwise, read the OpenMotion Skill (${setupSkillUrl}), Quick Start README (${setupReadmeUrl}), and installation guide (${installGuide}).`,
    '3. Reuse any existing local OpenMotion installation and workspace first (preserve existing projects, credentials and other MCP settings). Install only if missing, add/connect the local stdio `openmotion` MCP server, reload tools, and verify connection with `openmotion_design_catalog` (action=list_scenarios) before authoring. Writing config alone does not prove connection; report any blocker if tools do not load.',
    origin ? `- Studio URL: ${origin}` : null,
    integration?.dataDirectory ? `- Workspace: ${integration.dataDirectory}` : null,
    connectionGuide ? `- Live MCP connection guide & config: ${connectionGuide}` : null,
    isDocker && origin ? `- Container config: ${origin}/connect/config?host=mcp (uses docker exec in the existing container; preserve this container and do not install a second host runtime.)` : null,
  ].filter((line): line is string => line !== null);
}

/** Brief from a Design Studio scene composer, copied to an external Agent. */
export function designBriefPrompt(input: {
  scenario: DesignScenarioId;
  brief: string;
  designSystemId?: string | null;
  templateId?: string | null;
  templateIds?: string[];
  skillId?: string | null;
  skillIds?: string[];
  projectId?: string | null;
  language?: string | null;
  integration?: DesignPromptIntegration | null;
}) {
  const scenario = findDesignScenario(input.scenario)!;
  const templates = [...new Set([...(input.templateIds ?? []), ...(input.templateId ? [input.templateId] : [])])];
  const skills = [...new Set([...(input.skillIds ?? []), ...(input.skillId ? [input.skillId] : [])])];
  const primaryTemplate = templates[0] ?? null;
  return [
    `Use the OpenMotion MCP design tools to ${input.projectId ? 'update' : 'create'} a ${scenario.label.toLowerCase()} design.`,
    '',
    ...designMcpSetupLines(input.integration, input.language),
    '',
    `Scenario: ${scenario.id}`,
    input.projectId ? `Project: ${input.projectId}` : null,
    input.designSystemId
      ? (input.projectId
          ? `Brand Kit / Design system: ${input.designSystemId} (apply server-side with openmotion_design_project action=apply_design_system projectId=${input.projectId} designSystemId=${input.designSystemId}; inspect summary with openmotion_design_catalog action=get_design_system)`
          : `Brand Kit / Design system: ${input.designSystemId} (pass designSystemId=${input.designSystemId} on create; inspect summary with openmotion_design_catalog action=get_design_system)`)
      : null,
    skills.length > 0 ? `Design skills (${skills.length}): ${skills.join(', ')} (read each with openmotion_design_catalog action=get_skill)` : null,
    templates.length > 0 ? `Reference templates (${templates.length}): ${templates.join(', ')} (inspect with openmotion_design_catalog action=get_template${primaryTemplate ? `; start from ${primaryTemplate}` : ''})` : null,
    input.language ? `Reply and write visible copy in: ${input.language}` : null,
    '',
    'Brief:',
    '```text', fence(input.brief.trim()), '```',
    '',
    'Workflow:',
    '1. Read openmotion://workflow/design/start and the scenario guide, or call openmotion_design_catalog action=list_scenarios.',
    input.projectId
      ? (input.designSystemId
          ? `2. Read the project with openmotion_design_project action=get, apply the design system server-side with openmotion_design_project action=apply_design_system projectId=${input.projectId} designSystemId=${input.designSystemId}, and read current files with openmotion_design_edit action=read_file.`
          : '2. Read the project with openmotion_design_project action=get and current files with openmotion_design_edit action=read_file.')
      : `2. Create the project with openmotion_design_project action=create scenario=${scenario.id}${primaryTemplate ? ` templateId=${primaryTemplate}` : ''}${input.designSystemId ? ` designSystemId=${input.designSystemId}` : ''}.`,
    '3. Write complete HTML/CSS/JS with openmotion_design_edit action=write, passing expectedRevision and a short summary.',
    '4. Call openmotion_design_project action=open so the user can review it in the OpenMotion Design editor.',
  ].filter(line => line !== null).join('\n');
}

/** Iteration hand-off: open annotations become a hard-scoped edit request for the Agent. */
export function designCommentsPrompt(
  project: Pick<DesignProject, 'id' | 'title' | 'revision'>,
  comments: DesignComment[],
  note?: string,
  options?: { integration?: DesignPromptIntegration | null; language?: string | null },
) {
  const open = comments.filter(comment => comment.status === 'open');
  const lines = open.map((comment, index) => {
    const anchor = comment.anchor, element = anchor.element, annotation = anchor.annotation;
    return [
      `${index + 1}. [${comment.id}] file=${anchor.filePath} viewport=${anchor.viewport.id} ${anchor.viewport.width}×${anchor.viewport.height}${anchor.slideIndex !== undefined ? ` slide=${anchor.slideIndex + 1}` : ''}`,
      element ? `   target: ${element.label} <${element.tagName}> selector=${element.selector}${element.text ? ` text="${element.text.slice(0, 160)}"` : ''}` : null,
      element?.htmlHint ? `   html: ${element.htmlHint.slice(0, 240)}` : null,
      anchor.region ? `   region: x=${Math.round(anchor.region.x)} y=${Math.round(anchor.region.y)} w=${Math.round(anchor.region.width)} h=${Math.round(anchor.region.height)}` : null,
      annotation ? (() => {
        const pts = annotation.marks.flatMap(mark => mark.points);
        if (!pts.length) return `   drawing: ${annotation.marks.map(mark => mark.kind).join(', ')}`;
        const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
        const x1 = Math.round(Math.min(...xs) * 100), y1 = Math.round(Math.min(...ys) * 100);
        const x2 = Math.round(Math.max(...xs) * 100), y2 = Math.round(Math.max(...ys) * 100);
        return `   drawing: ${annotation.marks.map(mark => mark.kind).join(', ')} bounds=${x1}%..${x2}%, ${y1}%..${y2}% (${annotation.width}×${annotation.height})`;
      })() : null,
      `   comment: ${comment.text}`,
    ].filter(Boolean).join('\n');
  });
  return [
    `Use the OpenMotion MCP design tools to revise the design project "${project.title}" (${project.id}).`,
    `Current revision: ${project.revision}`,
    '',
    ...designMcpSetupLines(options?.integration, options?.language),
    note?.trim() ? `\nRequest: ${note.trim()}` : null,
    '',
    '<attached-preview-comments>',
    'Change ONLY the elements and regions identified below. Keep everything else unchanged.',
    ...lines,
    '</attached-preview-comments>',
    '',
    'Workflow:',
    `1. openmotion_design_comments action=list projectId=${project.id} for full anchors; openmotion_design_edit action=read_file for the affected files.`,
    '2. Apply the changes with openmotion_design_edit action=write (expectedRevision above, summary listing the comment IDs).',
    '3. Mark each addressed comment resolved with openmotion_design_comments action=update status=resolved.',
    '4. Call openmotion_design_project action=open to show the updated design.',
  ].filter(line => line !== null).join('\n');
}

/** Generic "continue this project" hand-off from the editor header. */
export function designProjectPrompt(
  project: Pick<DesignProject, 'id' | 'title' | 'revision' | 'scenario'>,
  request?: string,
  options?: { integration?: DesignPromptIntegration | null; language?: string | null },
) {
  return [
    `Continue the OpenMotion design project "${project.title}" (${project.id}, scenario ${project.scenario}) with the OpenMotion MCP design tools.`,
    `Current revision: ${project.revision}`,
    '',
    ...designMcpSetupLines(options?.integration, options?.language),
    request?.trim() ? `\nRequest: ${request.trim()}` : '\nAsk me what to change, then edit it.',
    '',
    `Read it with openmotion_design_project action=get, edit with openmotion_design_edit action=write (expectedRevision), then call openmotion_design_project action=open.`,
  ].join('\n');
}

/**
 * Shared Gate 1 authored-content check for Design Studio `work_usable_reached`:
 * rejects untouched `source === 'blank'` starter stubs (still on initial `v1` with unchanged files)
 * across both `DesignProjects.verify()` and Pilot delivery.
 */
export function isAuthoredDesignProject(input: {
  readonly source?: string | null;
  readonly versionCount?: number;
  readonly versionLabel?: string | null;
  readonly hasNewVersion?: boolean;
  readonly currentRevision?: string | null;
  readonly initialVersionRevision?: string | null;
}): boolean {
  if (input.hasNewVersion) return true;
  if (input.source && input.source !== 'blank') return true;
  if (typeof input.versionCount === 'number' && input.versionCount > 1) return true;
  if (input.versionLabel && input.versionLabel !== 'v1') return true;
  if (
    input.currentRevision &&
    input.initialVersionRevision &&
    input.currentRevision !== input.initialVersionRevision
  ) {
    return true;
  }
  return false;
}

export type DesignStarterVersionLister = {
  listVersions(
    id: string,
    opts?: { cursor?: string; limit?: number },
  ): Promise<{
    versions: ReadonlyArray<Pick<DesignVersion, 'number' | 'entry' | 'files'>>;
    nextCursor?: string | null;
  }>;
};

/**
 * Deterministically detects whether a Design project is still an unmodified blank starter placeholder
 * by comparing the current entry file SHA-256 against the initial `v1` starter snapshot (matching
 * `DesignProjects.recordAgentChange`).
 *
 * Non-blank projects (template, import, duplicate) and any modified blank project (including repeat
 * viewing of already-built projects where `contentChanged === false`) always return `false`.
 */
export async function isUnmodifiedDesignStarterPlaceholder(
  designs: DesignStarterVersionLister,
  detail: Pick<DesignProjectDetail, 'id' | 'source' | 'entry' | 'files' | 'versionLabel'>,
  options?: { readonly hasNewVersion?: boolean },
): Promise<boolean> {
  if (detail.source !== 'blank') return false;
  const entryPath = typeof detail.entry === 'string' ? detail.entry.trim() : '';
  const currentEntry = entryPath ? detail.files?.find(file => file.path === entryPath) : undefined;
  if (!currentEntry || !currentEntry.size) return true;

  const fallback = () => !isAuthoredDesignProject({
    source: detail.source,
    versionLabel: detail.versionLabel,
    hasNewVersion: Boolean(options?.hasNewVersion),
  });

  try {
    let cursor: string | undefined;
    let initialVersion:
      | { number: number; entry?: string; files: ReadonlyArray<{ path: string; sha256: string; size: number }> }
      | undefined;
    for (;;) {
      const page = await designs.listVersions(detail.id, { limit: 50, ...(cursor ? { cursor } : {}) });
      const foundV1 = page.versions.find(version => version.number === 1);
      if (foundV1) {
        initialVersion = foundV1;
        break;
      }
      if (!page.nextCursor) {
        initialVersion = page.versions.at(-1);
        break;
      }
      cursor = page.nextCursor;
    }
    if (!initialVersion) {
      return fallback();
    }
    const initialEntryPath = initialVersion.entry ?? entryPath;
    const initialEntry =
      initialVersion.files.find(file => file.path === initialEntryPath)
      ?? initialVersion.files.find(file => file.path === entryPath);
    if (!initialEntry?.sha256) return false;
    return currentEntry.sha256 === initialEntry.sha256;
  } catch {
    return fallback();
  }
}
