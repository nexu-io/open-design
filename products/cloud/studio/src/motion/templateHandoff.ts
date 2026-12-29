import { getCachedCloudDisklessMode, isKnownCloudGuest } from '../utils/cloudRuntime';
import { motionApi, type ProjectCatalog, type WorkspaceStatus } from './useWorkspace';
import { isEditableTemplate, type GalleryTemplate } from '../../../shared/catalog';
import { formatLocalizedTemplateHandoff } from '../../../shared/template-prompts';
import { clearAuthPendingDraft, currentReturnToPath, saveAuthPendingDraft } from './authRecoveryStore';
import { hasEntitlementModalListeners, openEntitlementModal } from './entitlementModalBus';
import type { GuestSignInIntent } from './WorkspaceChromeContext';

const enabledKey = 'motion.template-handoff.preview';
const resultKey = 'motion.template-handoff.results';
const pendingKey = 'motion.template-handoff.pending';

export function requestTemplateSuperAgent(options: {
  guestMode?: boolean;
  chrome?: { guestMode?: boolean; startGuestSignIn?: (intent: GuestSignInIntent) => void } | null;
  templateId: string;
  onOpen: () => void;
}) {
  if (options.guestMode || options.chrome?.guestMode || isKnownCloudGuest()) {
    const returnTo = currentReturnToPath();
    const persistDraft = () => saveAuthPendingDraft({ action: 'use_template', templateId: options.templateId, returnTo });
    const continueOpen = () => {
      clearAuthPendingDraft();
      options.onOpen();
    };
    if (!hasEntitlementModalListeners() && options.chrome?.startGuestSignIn) {
      options.chrome.startGuestSignIn({ action: 'use_template', templateId: options.templateId, hookId: 'template_use' });
      return;
    }
    openEntitlementModal({
      mode: 'guest',
      hookId: 'template_use',
      returnTo,
      preferPopup: true,
      attribution: { studioId: 'motion', templateId: options.templateId },
      pendingRedirectDraft: { action: 'use_template', templateId: options.templateId },
      onBeforeAuthRedirect: persistDraft,
      onAuthSuccess: continueOpen,
      onOfferContinue: continueOpen,
    });
    return;
  }
  options.onOpen();
}

export function templateHandoffEnabled() {
  try {
    const override = new URLSearchParams(location.search).get('templateHandoffPreview');
    if (override === '0' || override === '1') sessionStorage.setItem(enabledKey, override);
    return sessionStorage.getItem(enabledKey) !== '0';
  } catch { return new URLSearchParams(location.search).get('templateHandoffPreview') !== '0'; }
}

export type PreparedTemplateProject = {
  projectId: string; sessionId: string; title: string; templateId: string;
  originalProjectId?: string; requestId: string;
};
type TemplateProjectRequest = Pick<PreparedTemplateProject, 'templateId' | 'originalProjectId' | 'requestId'>;
/** The edit guard or template catalog confirmed that no independent project was created. */
export class TemplatePreparationBlockedError extends Error {}
export function pendingTemplateProjects(): TemplateProjectRequest[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(pendingKey) || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is TemplateProjectRequest => item && typeof item === 'object'
      && ['templateId', 'requestId'].every(key => typeof item[key] === 'string')
      && (item.originalProjectId === undefined || typeof item.originalProjectId === 'string')).slice(-20);
  } catch { return []; }
}
export function rememberTemplateRequest(request: TemplateProjectRequest) {
  try {
    const requests = pendingTemplateProjects().filter(item => item.requestId !== request.requestId);
    sessionStorage.setItem(pendingKey, JSON.stringify([...requests, request].slice(-20)));
  } catch { /* The mounted view still retains the request identity. */ }
}
export function forgetTemplateRequest(requestId: string) {
  try { sessionStorage.setItem(pendingKey, JSON.stringify(pendingTemplateProjects().filter(item => item.requestId !== requestId))); }
  catch { /* A retained request can still be reconciled against its exact session. */ }
}
export function preparedTemplateProjects(): PreparedTemplateProject[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(resultKey) || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is PreparedTemplateProject => item && typeof item === 'object'
      && ['projectId', 'sessionId', 'templateId', 'requestId', 'title'].every(key => typeof item[key] === 'string')
      && (item.originalProjectId === undefined || typeof item.originalProjectId === 'string')).slice(-20);
  } catch { return []; }
}
function remember(result: PreparedTemplateProject) {
  forgetTemplateRequest(result.requestId);
  try {
    const records = preparedTemplateProjects().filter(item => item.requestId !== result.requestId);
    sessionStorage.setItem(resultKey, JSON.stringify([...records, result].slice(-20)));
  } catch { /* The current view still retains the exact result. */ }
  return result;
}
const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Reconcile only the explicitly requested session, never the newest project. */
function preparedFromCatalog(catalog: ProjectCatalog, template: GalleryTemplate, originalProjectId: string | undefined, requestId: string) {
  if (!Array.isArray(catalog.projects) || !Array.isArray(catalog.sessions)) throw new Error('Project lookup did not return a complete catalog.');
  const session = catalog.sessions?.find(item => item.id === requestId && item.templateId === template.id);
  const artifact = session?.artifacts.find(item => item.id === session.activeArtifactId) ?? session?.artifacts[0];
  if (!session || !artifact) return null;
  const project = catalog.projects.find(item => item.id === artifact.projectId && !item.trashedAt);
  if (!project) return null;
  return remember({ projectId: project.id, sessionId: session.id, title: project.title, templateId: template.id, originalProjectId, requestId });
}
export async function findPreparedTemplate(template: GalleryTemplate, originalProjectId: string | undefined, requestId: string) {
  return preparedFromCatalog(await motionApi<ProjectCatalog>('/projects'), template, originalProjectId, requestId);
}

/** Compose existing guarded session/artifact operations into an independent editable project. */
export async function prepareTemplateProject(template: GalleryTemplate, originalProjectId: string | undefined, requestId: string) {
  if (!isEditableTemplate(template)) throw new Error('此资源只有参考说明，没有可直接打开的工程。');
  const catalog = await motionApi<ProjectCatalog>('/projects');
  const existing = preparedFromCatalog(catalog, template, originalProjectId, requestId);
  if (existing) return existing;
  const session = catalog.sessions!.find(item => item.id === requestId);
  if (session && session.templateId !== template.id) throw new Error('The request belongs to a different template.');
  // An acknowledged empty session is the same request, even if the UI language
  // (and therefore its display title) changed before the user retried.
  const sessionId = session?.id ?? (await motionApi<{ sessionId: string }>('/sessions', json({ id: requestId, templateId: template.id, mode: 'motion', title: template.title }))).sessionId;
  // Native sessions guard their active file before adding an artifact. The cloud clone only touches the new project.
  const current = getCachedCloudDisklessMode() ? undefined : await motionApi<WorkspaceStatus>('/project/status?view=summary', undefined, originalProjectId);
  const result = await motionApi<WorkspaceStatus>(`/sessions/${sessionId}/artifacts`, json({
    templateId: template.id, projectType: 'template', requestId,
    ...(current && { expectedRevision: current.revision, expectedProjectId: current.projectId }),
  }), originalProjectId).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && (error.code === 'TEMPLATE_NOT_COPYABLE' || error.code === 'TEMPLATE_MEDIA_UNAVAILABLE')) {
      throw new TemplatePreparationBlockedError(error.message);
    }
    throw error;
  });
  return remember({ projectId: result.projectId, sessionId, title: result.projectTitle,
    templateId: template.id, originalProjectId, requestId });
}

export function templateHandoffPrompt(template: GalleryTemplate, locale: string, info?: { previewUrl?: string; transport?: { type?: string } } | null) {
  const editable = isEditableTemplate(template);
  const isCloud = info?.transport?.type === 'streamable-http' || (!info && getCachedCloudDisklessMode());
  const cloudSetupUrl = isCloud
    ? `${(info?.previewUrl || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '')}/install.md`
    : undefined;
  const localized = formatLocalizedTemplateHandoff(template, editable, locale, cloudSetupUrl);
  if (localized !== undefined) return localized;
  if (cloudSetupUrl) {
    return locale === 'zh-CN' ? `使用说明：请使用已连接的 OpenMotion 云端 MCP（需核对为当前云端 Streamable HTTP 端点）；如未接入或仍连接着旧版 local stdio OpenMotion MCP / 本地插件，请先按 ${cloudSetupUrl} 移除旧本地配置、接入云端 MCP 并完成 OAuth 授权（保留本地工程文件，不要按本地 GitHub 仓库重新部署，不要执行新建模板引导，接入后直接基于下方指定模板继续）。
指定模板：${template.title}（${template.id}）；资源类型：${editable ? '可编辑工程' : '参考创作，仅有参考视频与动效说明，没有原片工程'}。
创作要求：先读取这条准确资源，${editable ? '基于完整模板创建独立工程，再按我的要求修改' : '根据参考和我的内容创建独立作品，不承诺精确复刻'}；保留已有工程。先核对产品名、功能文案；需要界面展示时核对截图或录屏，缺必要材料先说明。Logo可用文字品牌，未提供音频时静音。交付时返回准确工程链接，打开并检查自己的内容，后续在同一工程接着改。
我的要求：
` : `Instructions: Use the connected OpenMotion Cloud MCP (verify it targets this cloud Streamable HTTP endpoint). If not connected yet, or if a legacy local stdio OpenMotion MCP server or local plugin is still configured, follow ${cloudSetupUrl} to remove the legacy local registration, connect Cloud MCP, and authorize via OAuth 2.1 (keep local project files intact; do not install or self-host locally from GitHub; skip generic template onboarding and continue directly with the selected template below).
Selected template: ${template.title} (${template.id}). Resource: ${editable ? 'editable project' : 'reference video and motion guidance; no original editable project'}.
Creation requirements: Read this exact resource. ${editable ? 'Create an independent project from the complete template, then adapt it to my request.' : 'Create an independent work from the reference and my content; do not promise an exact reconstruction.'} Preserve existing projects. Check product name, copy and any required screenshots or recordings; ask for missing essential inputs. A text brand may replace a logo. Use silence if no audio is supplied. Return the exact project link, open it to check my content, and continue in that same project.
My request:
`;
  }
  return locale === 'zh-CN' ? `使用说明：请使用已连接的 OpenMotion 插件；未安装时先按 https://github.com/nexu-io/openmotion 安装并验证连接。
指定模板：${template.title}（${template.id}）；资源类型：${editable ? '可编辑工程' : '参考创作，仅有参考视频与动效说明，没有原片工程'}。
创作要求：先读取这条准确资源，${editable ? '基于完整模板创建独立工程，再按我的要求修改' : '根据参考和我的内容创建独立作品，不承诺精确复刻'}；保留已有工程。先核对产品名、功能文案；需要界面展示时核对截图或录屏，缺必要材料先说明。Logo可用文字品牌，未提供音频时静音。交付时返回准确工程链接，打开并检查自己的内容，后续在同一工程接着改。
我的要求：
` : `Instructions: Use the connected OpenMotion plugin. If needed, install it from https://github.com/nexu-io/openmotion and verify the connection.
Selected template: ${template.title} (${template.id}). Resource: ${editable ? 'editable project' : 'reference video and motion guidance; no original editable project'}.
Creation requirements: Read this exact resource. ${editable ? 'Create an independent project from the complete template, then adapt it to my request.' : 'Create an independent work from the reference and my content; do not promise an exact reconstruction.'} Preserve existing projects. Check product name, copy and any required screenshots or recordings; ask for missing essential inputs. A text brand may replace a logo. Use silence if no audio is supplied. Return the exact project link, open it to check my content, and continue in that same project.
My request:
`;
}
