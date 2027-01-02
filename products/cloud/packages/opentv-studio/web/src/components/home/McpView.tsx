import { mcpConfigPreview } from '../../utils/mcpConfigPreview';
import { BRAND, MAC_APP_NAME } from '@shared/brand';
import { useScopedTimeout } from '../common/useScopedTimeout';
import { formatUserError } from '../../utils/errorDisplay';
import { external, getHost } from '../../host';
import { DEFAULT_MCP_URL, DEFAULT_OPENTV_PORT } from '@shared/ports';
import { useEffect, useMemo, useRef, useState } from 'react';
import RiLinkUnlink from 'open-design-ui/icons/link-unlink';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCheckboxCircleLine from 'open-design-ui/icons/checkbox-circle-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiDownload2Line from 'open-design-ui/icons/download-2-line';
import RiEqualizerLine from 'open-design-ui/icons/equalizer-line';
import RiErrorWarningLine from 'open-design-ui/icons/error-warning-line';
import RiExternalLinkLine from 'open-design-ui/icons/external-link-line';
import RiFileCopyLine from 'open-design-ui/icons/file-copy-line';
import RiPlugLine from 'open-design-ui/icons/plug-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import RiShieldCheckLine from 'open-design-ui/icons/shield-check-line';
import RiWrenchLine from 'open-design-ui/icons/wrench-line';
import { OverwriteConfigIcon } from '@/components/common/ToolIcons';
import { Alert } from 'open-design-ui/alert';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { ApiError, api, type McpCheckResponse, type McpClientConfig, type McpToolCategory } from '../../api/client';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { normalizeTrackingHostId } from '@shared/tracking-config';
import { trackUiClick } from '../../tracking/tracert';
import { McpClientAvatar } from '../common/BrandIcons';
import { LazyStyle } from '../common/LazyStyle';
import mcpHubCss from './mcp-hub.css?inline';

type ToolFilterCategory = 'all' | McpToolCategory;

interface HostInstallFeedback {
  ok: boolean;
  conflict?: boolean;
  message: string;
}

const CATEGORY_LABELS: Record<ToolFilterCategory, { zh: string; en: string }> = {
  all: { zh: '全部工具', en: 'All Tools' },
  project: { zh: '项目与诊断', en: 'Project & Doctor' },
  canvas: { zh: '画布编排', en: 'Canvas Graph' },
  asset: { zh: '资源与 3D', en: 'Assets & 3D' },
  execution: { zh: '执行与模型', en: 'Run, Jobs & Models' },
  export: { zh: '导出与模板', en: 'Export & Templates' },
};

const TOOL_ZH_SUMMARY: Record<string, { summary: string; keywords: string }> = {
  opentv_account_login: {
    summary: '获取 OpenDesign 浏览器授权链接，重复调用可继续当前登录。',
    keywords: '登录 账号 授权 login OpenDesign',
  },
  opentv_account_status: {
    summary: '检查 OpenDesign 登录状态、自带密钥配置和浏览器确认进度。',
    keywords: '登录 账号 状态 密钥 BYOK OpenDesign',
  },
  opentv_doctor: {
    summary: '检查本机环境、模型供应商、FFmpeg/FFprobe 与项目目录就绪状态（自动脱敏）。',
    keywords: '诊断 自检 环境 健康 检查 doctor ffmpeg',
  },
  opentv_list_projects: {
    summary: `列出本机所有 ${BRAND.displayName} 短剧/漫剧项目与最近更新时间。`,
    keywords: '项目 列表 目录 查看',
  },
  opentv_create_project: {
    summary: '在本地新建短剧、漫剧或通用视频项目，并初始化默认画布。',
    keywords: '新建 创建 项目 初始化 短剧 漫剧',
  },
  opentv_open_project: {
    summary: '切换当前 MCP 会话的活跃项目，便于后续工具省略 projectId。',
    keywords: '打开 切换 活跃 项目',
  },
  opentv_open_preview: {
    summary: `在浏览器或已连接的 ${BRAND.displayName} 页面中直接聚焦并打开项目画布或指定视图。`,
    keywords: '打开 预览 浏览器 跳转 聚焦 画布 preview studio',
  },
  opentv_export_project: {
    summary: '将项目画布、剧本与本地素材打包导出为便携式 .opendesign-tv.zip 归档。',
    keywords: '导出 打包 归档 zip 迁移 分享 项目',
  },
  opentv_list_canvases: {
    summary: '查看指定项目下的所有画布（如各集分镜画布）。',
    keywords: '画布 列表 分集',
  },
  opentv_create_canvas: {
    summary: '在项目中新建独立画布（适合多集短剧或 A/B 版本方案）。',
    keywords: '新建 创建 画布 分集',
  },
  opentv_get_canvas: {
    summary: '读取画布完整节点、连线及 SHA-256 版本号（canvasRevision）。',
    keywords: '读取 获取 画布 节点 连线 版本 乐观锁',
  },
  opentv_get_node: {
    summary: '查询单个画布节点的提示词、模型参数、生成结果与运行状态。',
    keywords: '查询 读取 节点 详情 参数',
  },
  opentv_add_node: {
    summary: '向画布添加文本、脚本、导演、生图、生视频、音频、剪辑或 3D 片场节点。',
    keywords: '添加 新增 节点 画布 生图 生视频 配音 剪辑',
  },
  opentv_update_node: {
    summary: '修改已有节点的提示词、模型、画幅、时长或参考素材绑定。',
    keywords: '更新 修改 编辑 节点 提示词 模型 参数',
  },
  opentv_delete_node: {
    summary: '删除指定画布节点并自动清理关联连线。',
    keywords: '删除 移除 节点 连线',
  },
  opentv_connect_nodes: {
    summary: '连接上游输出节点与下游输入节点，组建多模态生成管线。',
    keywords: '连接 连线 编排 管线 工作流',
  },
  opentv_disconnect_nodes: {
    summary: '断开两个节点之间的连线关系。',
    keywords: '断开 取消 连线',
  },
  opentv_batch_build_workflow: {
    summary: '一次性原子化批量创建多个节点与连线，快速搭建整套短剧/漫剧工作流。',
    keywords: '批量 搭建 工作流 画布 编排 短剧 漫剧',
  },
  opentv_run_node: {
    summary: '触发单个生图、生视频、音频或合成节点执行并返回异步任务 ID。',
    keywords: '运行 执行 生成 节点 任务 渲染',
  },
  opentv_run_workflow: {
    summary: '按拓扑依赖顺序批量执行整条画布工作流。',
    keywords: '运行 执行 整条 工作流 批量 渲染',
  },
  opentv_list_models: {
    summary: '查询当前可用的图像、视频、音频与文本模型（含成本与参考图能力）。',
    keywords: '模型 列表 价格 成本 生图 生视频 h3 happywan',
  },
  opentv_list_assets: {
    summary: '列出项目内已生成或导入的图片、视频、音频、脚本与 3D 资产。',
    keywords: '素材 资产 列表 媒体 文件',
  },
  opentv_import_asset: {
    summary: '一步导入本地图片、视频、音频、字幕或脚本文件并登记为项目素材。',
    keywords: '导入 本地 文件 素材 图片 视频 音频 字幕',
  },
  opentv_inspect_media: {
    summary: '用 FFprobe 验收媒体文件的时长、分辨率、帧率、音轨与编码质量。',
    keywords: '媒体 验收 检测 信息 分辨率 时长 ffprobe',
  },
  opentv_stitch_video: {
    summary: '调用本地 FFmpeg 将多段镜头视频、配音、BGM 与 SRT 字幕合成为成品 MP4。',
    keywords: '合成 拼接 剪辑 导出 成片 mp4 字幕 配音 ffmpeg',
  },
  opentv_extract_entities: {
    summary: '从剧本/大纲自动提取角色、场景、道具等实体，用于保持画风一致。',
    keywords: '提取 实体 角色 场景 剧本 一致性',
  },
  opentv_list_templates: {
    summary: '列出内置与社区短剧、漫剧及模型对比工作流模板。',
    keywords: '模板 列表 短剧 漫剧 精选',
  },
  opentv_instantiate_template: {
    summary: '一键实例化指定模板，快速生成含完整节点和连线的项目画布。',
    keywords: '实例化 复用 模板 创建 短剧 漫剧',
  },
  opentv_get_job: {
    summary: '查询单个异步生成/渲染任务的最新进度、输出资产或错误原因。',
    keywords: '任务 进度 查询 状态 异步',
  },
  opentv_list_jobs: {
    summary: '查看项目内全部运行中、已完成或失败的生成任务列表。',
    keywords: '任务 列表 队列 状态',
  },
  opentv_cancel_job: {
    summary: '中止正在排队或执行中的异步生成任务。',
    keywords: '取消 停止 中止 任务',
  },
  opentv_build_3d_sculta: {
    summary: '用 Sculta 纯 Rust 3D 引擎编译脚本或预设为 .glb 模型及无 GPU 多视角参考图。',
    keywords: '3d 建模 场景 道具 glb sculta 参考图',
  },
  opentv_render_3d_views: {
    summary: '对项目内 .glb 3D 资产渲染正/侧/顶/等轴测参考图，供生图生视频对齐构图。',
    keywords: '3d 渲染 视角 机位 参考图 glb',
  },
  opentv_local_h3_status: {
    summary: '查询本机 MiniMax H3 本地视频模型与 Sculta 就绪状态、下载速度/ETA，并可触发启动。',
    keywords: '本地 h3 minimax 下载 进度 启动 显卡 模型',
  },
  opentv_stage_update: {
    summary: '实时更新画布上的 3D 虚拟片场节点（场景、角色站位与多机位镜头），画布即刻同步。',
    keywords: '3d 片场 舞台 机位 镜头 角色 站位 stage3d',
  },
};

const RESOURCE_ZH_DESC: Record<string, string> = {
  'opentv://skills/director': `${BRAND.displayName} 导演总控规范：外部 Agent 如何编排画布节点与本地项目目录。`,
  'opentv://skills/short-drama': '9:16 竖屏短剧全流程指南：剧本 → 关键帧 → H3/HappyWan → 配音/BGM → FFmpeg 成片。',
  'opentv://skills/comic-drama': '国风/二次元漫剧制作指南：小说拆解 → 角色定妆 → 条漫分镜 → 动态成片。',
  'opentv://skills/sculta-3d': 'Sculta 纯 Rust 3D 预演指南：参数化搭景并将多视角参考图接入视频工作流。',
  'opentv://project/current/canvas': `当前活跃 ${BRAND.displayName} 项目与画布的实时 JSON 快照。`,
};

const FALLBACK_RESOURCES = [
  {
    uri: 'opentv://skills/director',
    name: 'opentv-director',
    title: `${BRAND.displayName} Director Playbook`,
    description: `How coding agents operate an ${BRAND.displayName} local folder & MCP tools to build infinite-canvas video workflows.`,
  },
  {
    uri: 'opentv://skills/short-drama',
    name: 'opentv-short-drama',
    title: `${BRAND.displayName} Short Drama Playbook`,
    description: 'End-to-end 9:16 vertical short drama production playbook (script -> keyframes -> H3/HappyWan -> TTS/BGM -> FFmpeg).',
  },
  {
    uri: 'opentv://skills/comic-drama',
    name: 'opentv-comic-drama',
    title: `${BRAND.displayName} Motion Comic Playbook`,
    description: 'End-to-end motion comic production playbook (novel -> character sheet -> panels -> motion video -> FFmpeg).',
  },
  {
    uri: 'opentv://skills/sculta-3d',
    name: 'opentv-3d-sculta',
    title: `${BRAND.displayName} 3D Blocking with Sculta`,
    description: 'How to model parametric 3D scenes & props with Sculta-Pipe and wire multi-view renders into video workflows.',
  },
  {
    uri: 'opentv://project/current/canvas',
    name: 'current-canvas',
    title: 'Current Active Canvas JSON',
    description: `Live JSON snapshot of the active or most recently updated ${BRAND.displayName} project and its active canvas.`,
  },
];

function extractErrorCode(error: unknown): string | undefined {
  if (error instanceof ApiError && error.body && typeof error.body === 'object') {
    const code = (error.body as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}

export function McpView() {
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const isZh = locale === 'zh-CN';
  const mcpConfig = useAppStore((s) => s.mcpConfig);
  const localAgents = useAppStore((s) => s.localAgents);
  const refreshAgents = useAppStore((s) => s.refreshAgents);
  const refreshMcpConfig = useAppStore((s) => s.refreshMcpConfig);
  const pushToast = useAppStore((s) => s.pushToast);

  const schedule = useScopedTimeout();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [checkingMcp, setCheckingMcp] = useState(false);
  const [mcpCheck, setMcpCheck] = useState<McpCheckResponse | null>(null);
  const [mcpCheckError, setMcpCheckError] = useState<string | null>(null);

  const [setupTransport, setSetupTransport] = useState<'stdio' | 'http'>('stdio');
  const [dshMode, setDshMode] = useState<'mcp' | 'plugin'>('mcp');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);

  const [installingHostId, setInstallingHostId] = useState<string | null>(null);
  const [deeplinkingHostId, setDeeplinkingHostId] = useState<string | null>(null);
  const [uninstallingHostId, setUninstallingHostId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [hostInstallStatus, setHostInstallStatus] = useState<Record<string, HostInstallFeedback>>({});

  const [toolCategory, setToolCategory] = useState<ToolFilterCategory>('all');
  const [toolSearch, setToolSearch] = useState('');
  const [expandedParamTools, setExpandedParamTools] = useState<Record<string, boolean>>({});

  const localizeOutdatedReason = (rawReason: string | undefined): string => {
    if (!rawReason) {
      return isZh ? '启动器路径或内置 Skills 需要同步更新。' : 'Launcher or bundled skills need sync.';
    }
    const staleSession = 'HTTP session authorization or address is stale.';
    if (!isZh) return rawReason.replace(staleSession, t.plugins.staleSession);
    const parts: string[] = [];
    if (rawReason.includes('Managed launcher points to an older')) parts.push('受管启动器指向旧版路径');
    if (rawReason.includes('no longer exists')) parts.push('运行时路径已失效');
    if (rawReason.includes('main macOS app binary')) parts.push('需升级为 Helper 静默运行时');
    if (rawReason.includes('current managed launcher')) parts.push('配置未指向当前受管启动器');
    if (rawReason.includes('HTTP endpoint')) parts.push('HTTP 端口与当前服务不一致');
    if (rawReason.includes('skills need sync')) parts.push('内置 Skills 需更新同步');
    const other = parts.length ? `${parts.join('，')}。` : '';
    return rawReason.includes(staleSession) ? t.plugins.staleSession + other : other || rawReason;
  };

  const openExternalDeeplink = async (url: string): Promise<{ ok: boolean; error?: string }> => {
    const host = getHost();
    if (host.available(external)) {
      const result = await host.invoke<{ ok: boolean; error?: string }>(external, 'openExternal', { url });
      return result.ok ? result.data : { ok: false, error: result.error.message };
    }
    window.location.assign(url);
    return { ok: true };
  };

  const copyText = async (id: string, text: string) => {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied && typeof document !== 'undefined') {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', 'true');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.pointerEvents = 'none';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      if (id !== 'starter-prompt' && !id.startsWith('prompt-') && !id.startsWith('opentv://')) {
        trackUiClick('mcp_hub', 'copy_config', {
          option_value: normalizeTrackingHostId(id.replace(/^(?:cmd|plugin)-/, '')),
        });
      }
      setCopiedId(id);
      schedule(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } else {
      pushToast(t.plugins.copyFailed, 'error');
    }
  };

  const runMcpSelfCheck = async () => {
    trackUiClick('mcp_hub', 'run_self_check');
    setCheckingMcp(true);
    setMcpCheckError(null);
    try {
      const result = await api.checkMcpConnection('both');
      setMcpCheck(result);
    } catch (error) {
      setMcpCheckError(
        formatUserError(error instanceof Error ? error.message : String(error), isZh ? 'zh-CN' : 'en-US'),
      );
    } finally {
      setCheckingMcp(false);
    }
  };

  const endpointUrl = mcpConfig?.endpoint ?? DEFAULT_MCP_URL;
  const endpointPort = useMemo(() => {
    try {
      const parsed = new URL(endpointUrl);
      return parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
    } catch {
      return String(DEFAULT_OPENTV_PORT);
    }
  }, [endpointUrl]);
  const stdioCmd = mcpConfig?.stdioCommand ?? 'npm run mcp --silent';
  const timeoutSec = mcpConfig?.recommendedTimeoutSec ?? 1200;

  const rawClients: McpClientConfig[] = useMemo(
    () =>
      mcpConfig?.clients ?? [
        {
          id: 'claude-code',
          hostId: 'claude',
          name: 'Claude Code',
          format: 'json',
          pathHint: '~/.claude.json',
          setupCommand: 'npm run setup -- --host claude',
          supportsOneClickSetup: true,
          configText: JSON.stringify(
            { mcpServers: { opentv: { type: 'http', url: endpointUrl } } },
            null,
            2,
          ),
        },
        {
          id: 'codex',
          hostId: 'codex',
          name: 'Codex CLI',
          format: 'toml',
          pathHint: '~/.codex/config.toml',
          setupCommand: 'npm run setup -- --host codex',
          supportsOneClickSetup: true,
          configText: `[mcp_servers.opentv]\nurl = "${endpointUrl}"\ntool_timeout_sec = ${timeoutSec}`,
        },
        {
          id: 'antigravity',
          hostId: 'agy',
          name: 'Antigravity',
          format: 'json',
          pathHint: '~/.gemini/config/mcp_config.json',
          setupCommand: 'npm run setup -- --host agy',
          supportsOneClickSetup: true,
          configText: JSON.stringify(
            { mcpServers: { opentv: { url: endpointUrl, timeoutSeconds: timeoutSec } } },
            null,
            2,
          ),
        },
        {
          id: 'cursor',
          hostId: 'cursor',
          name: 'Cursor',
          format: 'json',
          pathHint: '~/.cursor/mcp.json',
          setupCommand: 'npm run setup -- --host cursor',
          supportsOneClickSetup: true,
          configText: JSON.stringify(
            { mcpServers: { opentv: { url: endpointUrl } } },
            null,
            2,
          ),
        },
      ],
    [mcpConfig?.clients, endpointUrl, timeoutSec],
  );

  const detectedAgentIds = useMemo(() => {
    const ids = new Set<string>();
    for (const agent of localAgents) {
      if (!agent.installed) continue;
      ids.add(agent.id);
      if (agent.id === 'cursor-agent') ids.add('cursor');
    }
    return ids;
  }, [localAgents]);

  const sortedClients = useMemo(() => {
    const rank = (c: McpClientConfig) => {
      const st = c.connection?.status;
      if (st === 'outdated') return 0;
      if (st === 'connected' || st === 'handoff_ready') return 1;
      if (detectedAgentIds.has(c.hostId ?? '') || detectedAgentIds.has(c.id)) return 2;
      if (st === 'external_conflict') return 3;
      if (c.supportsOneClickSetup === true || Boolean(c.deeplinkUrl)) return 4;
      return 5;
    };
    return [...rawClients].sort((a, b) => rank(a) - rank(b));
  }, [rawClients, detectedAgentIds]);

  const [activeClientId, setActiveClientId] = useState<string>(sortedClients[0]?.id ?? 'claude-code');
  const [userPickedClient, setUserPickedClient] = useState(false);
  const lastFocusRefreshRef = useRef(0);

  useEffect(() => {
    if (!userPickedClient && sortedClients[0] && sortedClients[0].id !== activeClientId) {
      setActiveClientId(sortedClients[0].id);
    }
  }, [sortedClients, userPickedClient, activeClientId]);

  useEffect(() => {
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 3_000) return;
      lastFocusRefreshRef.current = now;
      void refreshMcpConfig();
      void refreshAgents(true);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshMcpConfig, refreshAgents]);

  const activeClient = sortedClients.find((c) => c.id === activeClientId) ?? sortedClients[0];
  const activeConn = activeClient?.connection;
  const activeConnStatus = activeConn?.status ?? 'not_installed';
  const SetupIcon = activeConnStatus === 'outdated'
    ? RiWrenchLine
    : activeConnStatus === 'connected' ? RiRefreshLine : RiPlugLine;
  const activeIsNativePlugin = Boolean(activeClient?.nativePlugin && dshMode === 'plugin');
  const activeStatusKey = activeClient ? `${activeClient.id}:${setupTransport}` : '';
  const activeFeedback = activeStatusKey ? hostInstallStatus[activeStatusKey] : undefined;

  const activeConfigText = activeClient
    ? activeIsNativePlugin && activeClient.nativePlugin
      ? activeClient.nativePlugin.configText
      : setupTransport === 'http'
        ? activeClient.httpConfigText ?? activeClient.configText
        : activeClient.stdioConfigText ?? activeClient.configText
    : '';
  const activeSetupCommand = activeClient
    ? activeIsNativePlugin && activeClient.nativePlugin
      ? activeClient.nativePlugin.startCommand
      : setupTransport === 'http'
        ? activeClient.httpSetupCommand ??
          (activeClient.setupCommand ? `${activeClient.setupCommand} --transport http` : undefined)
        : activeClient.stdioSetupCommand ?? activeClient.setupCommand
    : undefined;
  const activePathHint = activeClient
    ? activeIsNativePlugin && activeClient.nativePlugin
      ? activeClient.nativePlugin.pathHint
      : activeConn?.configFile ?? activeClient.pathHint
    : undefined;
  const activeDeeplinkUrl = activeClient
    ? setupTransport === 'http'
      ? activeClient.httpDeeplinkUrl ?? activeClient.deeplinkUrl
      : activeClient.stdioDeeplinkUrl ?? activeClient.deeplinkUrl
    : undefined;

  const failedHosts = [...new Set(mcpConfig?.failedHosts)].map(
    id => sortedClients.find(client => client.hostId === id)?.name ?? id,
  );
  const connectedCount = sortedClients.filter(({ connection }) =>
    connection?.status === 'connected' || connection?.status === 'handoff_ready',
  ).length;
  const needsSync = sortedClients.some(client => client.connection?.status === 'outdated');
  const availableSkillCount = mcpConfig?.availableSkills?.length ?? 4;
  const activeInstalledSkillCount = activeConn?.installedSkills?.length ?? 0;

  const anyHostBusy =
    installingHostId !== null ||
    deeplinkingHostId !== null ||
    uninstallingHostId !== null ||
    syncingAll;

  const installToHost = async (client: McpClientConfig, options?: { force?: boolean }) => {
    setUserPickedClient(true);
    const hostId = client.hostId ?? client.id;
    trackUiClick('mcp_hub', 'install_host', {
      option_value: normalizeTrackingHostId(hostId),
    });
    const statusKey = `${client.id}:${setupTransport}`;
    setInstallingHostId(client.id);
    setSyncNotice(null);
    try {
      const res = await api.setupMcpHost({
        host: hostId,
        transport: setupTransport,
        installSkills: true,
        force: options?.force ?? false,
        verify: true,
      });
      const verified = res.verification?.ok;
      const target = res.setup.configFile ?? res.setup.launcherPath;
      const isHandoff = res.setup.registrationMode === 'agent-handoff';
      setHostInstallStatus((prev) => ({
        ...prev,
        [statusKey]: {
          ok: res.setup.ok && verified !== false,
          message: isZh
            ? isHandoff
              ? `已准备好启动器，请复制下方配置粘贴到 ${client.name}。`
              : `已连接到 ${client.name}（写入 ${target}），重启后即可使用。`
            : isHandoff
              ? `Launcher ready. Paste the config below into ${client.name}.`
              : `Connected ${client.name} (${target}). Restart ${client.name} to activate.`,
        },
      }));
      await refreshMcpConfig();
    } catch (error) {
      const code = extractErrorCode(error);
      const isConflict =
        code === 'MCP_OWNERSHIP_CONFLICT' ||
        (error instanceof ApiError && error.status === 409);
      setHostInstallStatus((prev) => ({
        ...prev,
        [statusKey]: {
          ok: false,
          conflict: isConflict,
          message: isConflict
            ? isZh
              ? `检测到已有非 ${BRAND.displayName} 托管的 opentv 配置，已暂停写入以防误覆盖。`
              : 'An unmanaged "opentv" entry already exists and was left untouched.'
            : `${client.name}: ${error instanceof Error ? error.message : String(error)}`,
        },
      }));
    } finally {
      setInstallingHostId(null);
    }
  };

  const uninstallFromHost = async (client: McpClientConfig) => {
    setUserPickedClient(true);
    const hostId = client.hostId ?? client.id;
    trackUiClick('mcp_hub', 'uninstall_host', {
      option_value: normalizeTrackingHostId(hostId),
    });
    const statusKey = `${client.id}:${setupTransport}`;
    setUninstallingHostId(client.id);
    setSyncNotice(null);
    try {
      await api.uninstallMcpHost({ host: hostId, removeSkills: true });
      setHostInstallStatus((prev) => ({
        ...prev,
        [statusKey]: {
          ok: true,
          message: isZh
            ? `已断开 ${client.name}，下次启动客户端不会再自动重连。`
            : `Disconnected ${client.name}. Desktop launch will not auto-reconnect it.`,
        },
      }));
      await refreshMcpConfig();
    } catch (error) {
      setHostInstallStatus((prev) => ({
        ...prev,
        [statusKey]: {
          ok: false,
          message: `${client.name}: ${error instanceof Error ? error.message : String(error)}`,
        },
      }));
    } finally {
      setUninstallingHostId(null);
    }
  };

  const syncAllHosts = async () => {
    trackUiClick('mcp_hub', 'sync_all');
    setSyncingAll(true);
    setSyncNotice(null);
    try {
      const res = await api.syncMcpHosts();
      const s = res.sync;
      if (s.skippedTranslocated) {
        setSyncNotice({
          ok: false,
          message: isZh
            ? `请先将 ${MAC_APP_NAME}移至「应用程序」并重新打开，再重试同步。`
            : `Move ${MAC_APP_NAME} to /Applications and relaunch before syncing.`,
        });
      } else if (s.failedHosts?.length) {
        setSyncNotice({ ok: false, message: `${s.failedHosts.join(', ')}. ${t.plugins.syncRetry}` });
      } else if (s.synced) {
        setSyncNotice({
          ok: true,
          message: isZh
            ? `已同步 ${s.updatedHosts.length} 个宿主与内置技能。`
            : `Synced ${s.updatedHosts.length} host(s) and bundled skills.`,
        });
      } else {
        setSyncNotice({
          ok: true,
          message: isZh ? '所有已连接宿主均为最新。' : 'All connected hosts are up to date.',
        });
      }
      await refreshMcpConfig();
    } catch (error) {
      setSyncNotice({
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSyncingAll(false);
    }
  };

  const openHostDeeplink = async (client: McpClientConfig) => {
    const deeplink =
      setupTransport === 'http'
        ? client.httpDeeplinkUrl ?? client.deeplinkUrl
        : client.stdioDeeplinkUrl ?? client.deeplinkUrl;
    if (!deeplink) return;
    const statusKey = `${client.id}:${setupTransport}`;
    setDeeplinkingHostId(client.id);
    setSyncNotice(null);
    try {
      if (setupTransport === 'stdio' && !client.connection?.launcherUpToDate) {
        await api.setupMcpHost({
          host: client.hostId ?? client.id,
          transport: 'stdio',
          launcherOnly: true,
          installSkills: true,
          verify: false,
        });
        await refreshMcpConfig();
      }
      const res = await openExternalDeeplink(deeplink);
      setHostInstallStatus((prev) => ({
        ...prev,
        [statusKey]: {
          ok: res.ok,
          message: res.ok
            ? isZh
              ? `已唤起 ${client.name} 安装确认框。`
              : `Opened ${client.name} install prompt.`
            : `${client.name}: ${res.error ?? 'Failed to open deeplink'}`,
        },
      }));
    } catch (error) {
      setHostInstallStatus((prev) => ({
        ...prev,
        [statusKey]: {
          ok: false,
          message: `${client.name}: ${error instanceof Error ? error.message : String(error)}`,
        },
      }));
    } finally {
      setDeeplinkingHostId(null);
    }
  };

  const tools = mcpConfig?.tools ?? [];
  const toolTotal = mcpConfig?.tools?.length;
  const resources = mcpConfig?.resources?.length ? mcpConfig.resources : FALLBACK_RESOURCES;

  const searchMatchedTools = useMemo(() => {
    const q = toolSearch.trim().toLowerCase();
    if (!q) return tools;
    return tools.filter((tool) => {
      const zhMeta = TOOL_ZH_SUMMARY[tool.name];
      return (
        tool.name.toLowerCase().includes(q) ||
        (tool.title?.toLowerCase().includes(q) ?? false) ||
        (tool.description?.toLowerCase().includes(q) ?? false) ||
        (zhMeta?.summary.toLowerCase().includes(q) ?? false) ||
        (zhMeta?.keywords.toLowerCase().includes(q) ?? false) ||
        (tool.params?.some((p) => p.toLowerCase().includes(q)) ?? false)
      );
    });
  }, [tools, toolSearch]);

  const categoryCounts = useMemo(() => {
    const counts: Record<ToolFilterCategory, number> = {
      all: searchMatchedTools.length,
      project: 0,
      canvas: 0,
      asset: 0,
      execution: 0,
      export: 0,
    };
    for (const tool of searchMatchedTools) {
      const cat = tool.category ?? 'canvas';
      counts[cat] = (counts[cat] ?? 0) + 1;
    }
    return counts;
  }, [searchMatchedTools]);

  const filteredTools = useMemo(() => {
    if (toolCategory === 'all') return searchMatchedTools;
    return searchMatchedTools.filter((tool) => (tool.category ?? 'canvas') === toolCategory);
  }, [searchMatchedTools, toolCategory]);

  const starterPrompt = isZh
    ? `帮我检查 ${BRAND.displayName} 本地环境，并列出当前项目。`
    : `Check my ${BRAND.displayName} local setup and list current projects.`;

  const isManualOnly =
    Boolean(activeClient) &&
    activeClient.supportsOneClickSetup === false &&
    !activeDeeplinkUrl &&
    !activeIsNativePlugin;

  const syncButton = (
    <Button type="button" variant="ghost" size="xs" loading={syncingAll} disabled={anyHostBusy}
      icon={syncingAll ? undefined : <RiRefreshLine size={12} aria-hidden="true" />}
      onClick={() => void syncAllHosts()} data-testid="mcp-sync-all-btn">
      <span>{isZh ? '同步' : 'Sync'}</span>
    </Button>
  );

  return (
    <div className="otv-mcp-page" data-testid="mcp-hub-view">
      <LazyStyle id="mcp-hub" css={mcpHubCss} />
      {/* Minimal Header */}
      <div className="otv-mcp-header">
        <h1 className="otv-page-title">
          {isZh ? 'MCP · 外部 Agent 接入' : 'MCP · External Agents'}
        </h1>
        <div className="otv-page-subtitle">
          {isZh
            ? `让外部编码 Agent 本地直连操控 ${BRAND.displayName} 画布。`
            : `Let external coding Agents control ${BRAND.displayName} locally via MCP.`}
        </div>
      </div>

      {/* macOS App Translocation Guard */}
      {mcpConfig?.translocated && (
        <Alert
          variant="warning"
          className="w-full"
          title={
            isZh
              ? '检测到 macOS 临时随机路径运行（App Translocation）'
              : 'Running from macOS App Translocation'
          }
          description={
            isZh
              ? `请先将 ${MAC_APP_NAME}拖入「应用程序 (/Applications)」并重新打开，再连接本地 Agent。`
              : `Move ${MAC_APP_NAME} to /Applications and relaunch before connecting local Agents.`
          }
        />
      )}

      {failedHosts.length > 0 && (
        <Alert variant="warning" data-testid="mcp-sync-failures" className="w-full"
          title={failedHosts.join(', ')} description={syncNotice?.ok === false ? syncNotice.message : t.plugins.syncRetry} action={syncButton} />
      )}

      {/* Master-Detail Setup Card */}
      {activeClient && (mcpConfig || getHost().surface !== 'desktop') && (
        <section className="otv-card otv-mcp-split" data-testid="mcp-setup-wizard">
          {/* Left Host List */}
          <aside className="otv-mcp-rail" data-testid="mcp-host-matrix">
            {(connectedCount > 0 || (needsSync && !failedHosts.length)) && (
              <div className="otv-mcp-rail-bar">
                {connectedCount > 0 && (
                  <span className="otv-badge otv-badge-success">
                    {isZh ? `${connectedCount} 已连接` : `${connectedCount} Connected`}
                  </span>
                )}
                {!failedHosts.length && syncButton}
              </div>
            )}

            <Tabs
              orientation="vertical"
              variant="text"
              size="sm"
              value={activeClient.id}
              onValueChange={(value) => {
                setUserPickedClient(true);
                setActiveClientId(String(value));
              }}
              className="w-full"
            >
              <TabsList
                className="otv-mcp-rail-list w-full"
                aria-label="MCP Hosts"
                data-testid="mcp-host-selector"
              >
                {sortedClients.map((client) => {
                  const st = client.connection?.status ?? 'not_installed';
                  const detected =
                    detectedAgentIds.has(client.hostId ?? '') || detectedAgentIds.has(client.id);
                  return (
                    <TabsTrigger
                      key={client.id}
                      value={client.id}
                      className="otv-mcp-host-row"
                      data-testid={`mcp-host-card-${client.hostId ?? client.id}`}
                    >
                      <span className="otv-mcp-host-ident">
                        <McpClientAvatar clientId={client.id} hostId={client.hostId} size="sm" />
                        <span className="otv-mcp-host-name" title={client.name}>
                          {client.name}
                        </span>
                      </span>
                      {st === 'outdated' && (
                        <span className="otv-mcp-host-tag otv-mcp-host-tag--warning">
                          {isZh ? '需修复' : 'Sync'}
                        </span>
                      )}
                      {st === 'connected' && (
                        <span className="otv-mcp-host-tag otv-mcp-host-tag--connected">
                          {isZh ? '已连接' : 'Connected'}
                        </span>
                      )}
                      {st === 'handoff_ready' && (
                        <span className="otv-mcp-host-tag otv-mcp-host-tag--launcher">
                          {isZh ? '已就绪' : 'Ready'}
                        </span>
                      )}
                      {st === 'external_conflict' && (
                        <span className="otv-mcp-host-tag otv-mcp-host-tag--warning">
                          {isZh ? '冲突' : 'Conflict'}
                        </span>
                      )}
                      {st === 'not_installed' && detected && (
                        <span className="otv-mcp-host-tag otv-mcp-host-tag--installed">
                          {isZh ? '已装' : 'Detected'}
                        </span>
                      )}
                    </TabsTrigger>
                  );
                })}
              </TabsList>
            </Tabs>
          </aside>

          {/* Right Focused Detail Pane */}
          <div className="otv-mcp-detail">
            <div className="otv-mcp-detail-main">
              {syncNotice && !failedHosts.length && (
                <Alert
                  variant={syncNotice.ok ? 'success' : 'error'}
                  className="w-full rounded-xl"
                  description={syncNotice.message}
                />
              )}

              <div className="otv-mcp-detail-head">
                <div className="otv-mcp-detail-title-wrap">
                  <McpClientAvatar clientId={activeClient.id} hostId={activeClient.hostId} size="lg" />
                  <h2 className="otv-mcp-detail-title">{activeClient.name}</h2>
                  {activeConnStatus === 'connected' && (
                    <span className="otv-badge otv-badge-success">
                      {isZh ? '已连接' : 'Connected'}
                    </span>
                  )}
                  {activeConnStatus === 'outdated' && (
                    <span className="otv-badge otv-mcp-badge-warning">
                      {isZh ? '需修复同步' : 'Needs Sync'}
                    </span>
                  )}
                  {activeConnStatus === 'external_conflict' && (
                    <span className="otv-badge otv-mcp-badge-warning">
                      {isZh ? '存在外部配置' : 'External Config'}
                    </span>
                  )}
                  {setupTransport === 'http' && !activeIsNativePlugin && (
                    <span className="otv-badge otv-badge-accent">
                      HTTP :{endpointPort}
                    </span>
                  )}
                </div>

                {activeClient.nativePlugin && (
                  <Tabs
                    variant="pill"
                    size="sm"
                    value={dshMode}
                    onValueChange={(value) => setDshMode(value as 'mcp' | 'plugin')}
                  >
                    <TabsList aria-label="DSH Integration Mode">
                      <TabsIndicator />
                      <TabsTrigger value="mcp">
                        {isZh ? '标准 MCP' : 'Standard MCP'}
                      </TabsTrigger>
                      <TabsTrigger value="plugin">
                        {isZh ? 'Cordis 插件' : 'Cordis Plugin'}
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                )}
              </div>

              {activeIsNativePlugin && activeClient.nativePlugin ? (
                <>
                  <div className="otv-mcp-note">
                    {isZh
                      ? `在 DeepSeek Harness 中以原生侧边栏插件运行 ${BRAND.displayName}。`
                      : `Run ${BRAND.displayName} as a native sidebar plugin inside DeepSeek Harness.`}
                  </div>
                  <div className="otv-kv-copy">
                    <code title={activeClient.nativePlugin.startCommand}>
                      {activeClient.nativePlugin.startCommand}
                    </code>
                    <Button
                      type="button"
                      variant="primary"
                      size="xs"
                      className="otv-mcp-copy-config-btn"
                      icon={copiedId === 'dsh-plugin-start' ? <RiCheckLine size={12} aria-hidden="true" /> : <RiFileCopyLine size={12} aria-hidden="true" />}
                      onClick={() => void copyText('dsh-plugin-start', activeClient.nativePlugin!.startCommand)}
                    >
                      <span>{copiedId === 'dsh-plugin-start' ? t.app.copied : isZh ? '复制命令' : 'Copy Cmd'}</span>
                    </Button>
                  </div>
                  <div className="otv-mcp-plugin-block">
                    <div className="otv-mcp-action-row">
                      <span className="otv-mcp-field-label otv-mcp-field-label--flush">
                        cordis.patch.yml
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        className="otv-mcp-copy-config-btn"
                        icon={copiedId === 'dsh-plugin-cfg' ? <RiCheckLine size={12} aria-hidden="true" /> : <RiFileCopyLine size={12} aria-hidden="true" />}
                        onClick={() => void copyText('dsh-plugin-cfg', activeClient.nativePlugin!.configText)}
                      >
                        <span>{copiedId === 'dsh-plugin-cfg' ? t.app.copied : t.plugins.copyConfig}</span>
                      </Button>
                    </div>
                    <pre className="otv-code-block">{activeClient.nativePlugin.configText}</pre>
                  </div>
                </>
              ) : (
                <>
                  {/* Only show contextual note when action needs explanation (outdated / conflict / manual) */}
                  {activeConnStatus === 'outdated' && (
                    <div className="otv-mcp-note">{localizeOutdatedReason(activeConn?.reason)}</div>
                  )}
                  {activeConnStatus === 'external_conflict' && (
                    <div className="otv-mcp-note">
                      {isZh
                        ? `检测到已有非 ${BRAND.displayName} 托管的同名配置，默认保留未改动。`
                        : 'An unmanaged "opentv" entry exists and was left untouched.'}
                    </div>
                  )}
                  {activeConnStatus === 'connected' && activeConn?.autoConnected && (
                    <div className="otv-mcp-note" data-testid="mcp-autoconnect-note">
                      {isZh
                        ? '已在启动客户端时自动接入 MCP 与内置技能；如需关闭可点击「断开」，后续不会再自动重连。'
                        : 'Auto-connected MCP and bundled skills on desktop launch. Click Disconnect to opt out of future auto-connect.'}
                    </div>
                  )}
                  {activeConnStatus === 'not_installed' && activeConn?.dismissed && (
                    <div className="otv-mcp-note" data-testid="mcp-dismissed-note">
                      {isZh
                        ? '已手动断开，客户端启动时不会再自动重连；随时可点击下方重新连接。'
                        : 'Manually disconnected. Desktop launch will not auto-reconnect until you connect again.'}
                    </div>
                  )}
                  {isManualOnly && activeConnStatus !== 'external_conflict' && (
                    <div className="otv-mcp-note">
                      {isZh
                        ? `复制下方配置粘贴到 ${activeClient.name} 的 MCP 设置即可。`
                        : `Paste the config below into ${activeClient.name} MCP settings.`}
                    </div>
                  )}

                  {/* Clean Action Row */}
                  <div className="otv-mcp-action-group">
                    {activeConnStatus === 'external_conflict' ? (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        loading={installingHostId === activeClient.id}
                        disabled={anyHostBusy || Boolean(mcpConfig?.translocated)}
                        icon={installingHostId === activeClient.id ? undefined : <OverwriteConfigIcon size={14} />}
                        onClick={() => void installToHost(activeClient, { force: true })}
                        data-testid="mcp-conflict-overwrite-btn"
                      >
                        <span>{isZh ? '覆盖已有配置' : 'Overwrite Config'}</span>
                      </Button>
                    ) : activeClient.supportsOneClickSetup !== false ? (
                      <Button
                        type="button"
                        variant={activeConnStatus === 'connected' ? 'secondary' : 'primary'}
                        size="sm"
                        loading={installingHostId === activeClient.id}
                        disabled={anyHostBusy || Boolean(mcpConfig?.translocated)}
                        icon={installingHostId === activeClient.id ? undefined : <SetupIcon size={14} aria-hidden="true" />}
                        onClick={() => void installToHost(activeClient)}
                        data-testid="mcp-install-host-btn"
                      >
                        <span>
                          {installingHostId === activeClient.id
                            ? isZh
                              ? '连接中...'
                              : 'Connecting...'
                            : activeConnStatus === 'outdated'
                              ? t.plugins.repair
                              : activeConnStatus === 'connected'
                                ? isZh
                                  ? '重新同步'
                                  : 'Resync'
                                : isZh
                                  ? `一键连接 ${activeClient.name}`
                                  : `Connect ${activeClient.name}`}
                        </span>
                      </Button>
                    ) : activeDeeplinkUrl ? (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        loading={deeplinkingHostId === activeClient.id}
                        disabled={anyHostBusy || Boolean(mcpConfig?.translocated)}
                        icon={deeplinkingHostId === activeClient.id ? undefined : <RiExternalLinkLine size={14} aria-hidden="true" />}
                        onClick={() => void openHostDeeplink(activeClient)}
                        data-testid="mcp-deeplink-btn"
                      >
                        <span>{isZh ? `唤起 ${activeClient.name}` : `Open ${activeClient.name}`}</span>
                      </Button>
                    ) : (
                      <>
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          className="otv-mcp-copy-config-btn"
                          icon={copiedId === activeClient.id ? <RiCheckLine size={14} aria-hidden="true" /> : <RiFileCopyLine size={14} aria-hidden="true" />}
                          onClick={() => void copyText(activeClient.id, activeConfigText)}
                        >
                          <span>{copiedId === activeClient.id ? t.app.copied : t.plugins.copyConfig}</span>
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          loading={installingHostId === activeClient.id}
                          disabled={anyHostBusy || Boolean(mcpConfig?.translocated)}
                          icon={installingHostId === activeClient.id ? undefined : <RiDownload2Line size={13} aria-hidden="true" />}
                          onClick={() => void installToHost(activeClient)}
                          data-testid="mcp-install-host-btn"
                        >
                          <span>{isZh ? '准备启动器' : 'Prepare Launcher'}</span>
                        </Button>
                      </>
                    )}

                    {activeClient.supportsOneClickSetup !== false &&
                      activeDeeplinkUrl &&
                      activeConnStatus !== 'external_conflict' && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          loading={deeplinkingHostId === activeClient.id}
                          disabled={anyHostBusy || Boolean(mcpConfig?.translocated)}
                          icon={deeplinkingHostId === activeClient.id ? undefined : <RiExternalLinkLine size={13} aria-hidden="true" />}
                          onClick={() => void openHostDeeplink(activeClient)}
                          data-testid="mcp-deeplink-btn"
                        >
                          <span>{isZh ? `唤起 ${activeClient.name}` : `Open ${activeClient.name}`}</span>
                        </Button>
                      )}

                    {(activeConnStatus === 'connected' ||
                      activeConnStatus === 'outdated' ||
                      activeConnStatus === 'handoff_ready') && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={uninstallingHostId === activeClient.id}
                        disabled={anyHostBusy}
                        icon={uninstallingHostId === activeClient.id ? undefined : <RiLinkUnlink size={13} aria-hidden="true" />}
                        onClick={() => void uninstallFromHost(activeClient)}
                        data-testid="mcp-uninstall-host-btn"
                      >
                        <span>{isZh ? '断开' : 'Disconnect'}</span>
                      </Button>
                    )}

                    {!isManualOnly && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="otv-mcp-copy-config-btn"
                        icon={copiedId === activeClient.id ? <RiCheckLine size={13} aria-hidden="true" /> : <RiFileCopyLine size={13} aria-hidden="true" />}
                        onClick={() => void copyText(activeClient.id, activeConfigText)}
                      >
                        <span>{copiedId === activeClient.id ? t.app.copied : t.plugins.copyConfig}</span>
                      </Button>
                    )}
                  </div>

                  {/* Action Feedback + 409 Conflict Overwrite */}
                  {activeFeedback && (
                    <Alert
                      variant={activeFeedback.ok ? 'success' : activeFeedback.conflict ? 'warning' : 'error'}
                      className="w-full rounded-xl"
                      description={
                        <div>
                          <div>{activeFeedback.message}</div>
                          {activeFeedback.conflict && (
                            <div className="otv-mcp-conflict-actions">
                              <Button
                                type="button"
                                variant="primary"
                                size="xs"
                                loading={installingHostId === activeClient.id}
                                disabled={anyHostBusy}
                                icon={installingHostId === activeClient.id ? undefined : <OverwriteConfigIcon size={12} />}
                                onClick={() => void installToHost(activeClient, { force: true })}
                                data-testid="mcp-conflict-overwrite-btn"
                              >
                                <span>{isZh ? '确认覆盖已有配置' : 'Overwrite Config'}</span>
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                size="xs"
                                onClick={() =>
                                  setHostInstallStatus((prev) => {
                                    const next = { ...prev };
                                    delete next[activeStatusKey];
                                    return next;
                                  })
                                }
                              >
                                <span>{isZh ? '取消' : 'Cancel'}</span>
                              </Button>
                            </div>
                          )}
                        </div>
                      }
                    />
                  )}

                  {isManualOnly && <pre className="otv-code-block">{mcpConfigPreview(activeConfigText)}</pre>}

                  {/* Single Clean 1-Line Verification Prompt */}
                  <div className="otv-mcp-verify-block">
                    <div className="otv-mcp-verify-label">
                      {isZh
                        ? `连接后重启 ${activeClient.name}，发送这句验证：`
                        : `After connecting, restart ${activeClient.name} and try:`}
                    </div>
                    <div className="otv-kv-copy">
                      <code title={starterPrompt}>{starterPrompt}</code>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        className="otv-mcp-copy-btn"
                        icon={copiedId === 'starter-prompt' ? <RiCheckLine size={12} aria-hidden="true" /> : <RiFileCopyLine size={12} aria-hidden="true" />}
                        onClick={() => void copyText('starter-prompt', starterPrompt)}
                        data-testid="mcp-starter-prompt-copy"
                      >
                        <span>{copiedId === 'starter-prompt' ? t.app.copied : t.app.copy}</span>
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Subtle Collapsible Advanced & Engineering Details */}
            {!activeIsNativePlugin && (
              <div className="otv-mcp-advanced-wrap">
                <div className="otv-mcp-advanced-trigger-row">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    icon={<RiEqualizerLine size={13} aria-hidden="true" />}
                    aria-expanded={advancedOpen}
                    onClick={() => setAdvancedOpen((v) => !v)}
                    data-testid="mcp-advanced-toggle"
                  >
                    <span>{isZh ? '高级与手动配置' : 'Advanced & manual setup'}</span>
                    <RiArrowDownSLine
                      size={13}
                      aria-hidden="true"
                      className="otv-mcp-toggle-chevron"
                      data-open={advancedOpen ? 'true' : undefined}
                    />
                  </Button>
                </div>

                {advancedOpen && (
                  <div className="otv-mcp-advanced" data-testid="mcp-advanced-panel">
                    {activePathHint && (
                      <div className="otv-mcp-advanced-meta">
                        <span>{isZh ? '配置文件：' : 'Config:'}</span>
                        <span className="otv-mcp-path-pill" title={activePathHint}>
                          {activePathHint}
                        </span>
                        {activeClient.supportsOneClickSetup !== false && (
                          <span>
                            {isZh
                              ? `· 内置技能 ${activeInstalledSkillCount}/${availableSkillCount}`
                              : `· Skills ${activeInstalledSkillCount}/${availableSkillCount}`}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="otv-mcp-advanced-row">
                      <div>
                        <div className="otv-mcp-field-label otv-mcp-field-label--tight">
                          {isZh ? '传输模式' : 'Transport'}
                        </div>
                        <div className="otv-subtle otv-mcp-transport-desc">
                          {setupTransport === 'stdio'
                            ? isZh
                              ? `受管 Stdio 使用桌面密钥或账号时，请保持 ${BRAND.displayName} 运行。升级后请重新连接 MCP。`
                              : `Keep ${BRAND.displayName} open to use desktop keys or sign-in over stdio. Reconnect MCP after upgrading.`
                            : activeConfigText.includes('Bearer ')
                              ? <span data-testid="mcp-session-note">{t.plugins.httpSession}</span>
                              : t.plugins.httpAvailability}
                        </div>
                      </div>
                      <Tabs
                        variant="pill"
                        size="sm"
                        value={setupTransport}
                        onValueChange={(value) => setSetupTransport(value as 'stdio' | 'http')}
                      >
                        <TabsList aria-label="MCP Transport">
                          <TabsIndicator />
                          <TabsTrigger value="stdio">
                            {isZh ? '受管 Stdio' : 'Managed Stdio'}
                          </TabsTrigger>
                          <TabsTrigger value="http">HTTP (:{endpointPort})</TabsTrigger>
                        </TabsList>
                      </Tabs>
                    </div>

                    {activeClient.pluginInstallCommand && (
                      <div>
                        <div className="otv-mcp-field-label">
                          {isZh ? 'Agent Plugin 市场命令' : 'Plugin Marketplace'}
                        </div>
                        <div className="otv-kv-copy">
                          <code title={activeClient.pluginInstallCommand}>
                            {activeClient.pluginInstallCommand}
                          </code>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            className="otv-mcp-copy-btn"
                            icon={copiedId === `plugin-${activeClient.id}` ? <RiCheckLine size={12} aria-hidden="true" /> : <RiFileCopyLine size={12} aria-hidden="true" />}
                            onClick={() =>
                              void copyText(`plugin-${activeClient.id}`, activeClient.pluginInstallCommand!)
                            }
                          >
                            <span>{copiedId === `plugin-${activeClient.id}` ? t.app.copied : t.app.copy}</span>
                          </Button>
                        </div>
                      </div>
                    )}

                    {activeSetupCommand && (
                      <div>
                        <div className="otv-mcp-field-label">CLI</div>
                        <div className="otv-kv-copy">
                          <code title={activeSetupCommand}>{activeSetupCommand}</code>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            className="otv-mcp-copy-btn"
                            icon={copiedId === `cmd-${activeClient.id}` ? <RiCheckLine size={12} aria-hidden="true" /> : <RiFileCopyLine size={12} aria-hidden="true" />}
                            onClick={() => void copyText(`cmd-${activeClient.id}`, activeSetupCommand)}
                          >
                            <span>{copiedId === `cmd-${activeClient.id}` ? t.app.copied : t.app.copy}</span>
                          </Button>
                        </div>
                      </div>
                    )}

                    {!isManualOnly && (
                      <div>
                        <div className="otv-mcp-field-label">
                          {activeClient.format.toUpperCase()}
                        </div>
                        <pre className="otv-code-block">{mcpConfigPreview(activeConfigText)}</pre>
                      </div>
                    )}

                    <div className="otv-grid-2">
                      <div>
                        <div className="otv-mcp-field-label">{t.plugins.mcpEndpoint}</div>
                        <div className="otv-kv-copy">
                          <code title={endpointUrl}>{endpointUrl}</code>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            className="otv-mcp-copy-btn"
                            icon={copiedId === 'endpoint' ? <RiCheckLine size={12} aria-hidden="true" /> : <RiFileCopyLine size={12} aria-hidden="true" />}
                            disabled={!activeClient.httpConfigText}
                            onClick={() => activeClient.httpConfigText && void copyText('endpoint', activeClient.httpConfigText)}
                          >
                            <span>{copiedId === 'endpoint' ? t.app.copied : t.plugins.copyConfig}</span>
                          </Button>
                        </div>
                      </div>
                      <div>
                        <div className="otv-mcp-field-label">{t.plugins.stdioCommand}</div>
                        <div className="otv-kv-copy">
                          <code title={stdioCmd}>{stdioCmd}</code>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            className="otv-mcp-copy-btn"
                            icon={copiedId === 'stdio' ? <RiCheckLine size={12} aria-hidden="true" /> : <RiFileCopyLine size={12} aria-hidden="true" />}
                            onClick={() => void copyText('stdio', stdioCmd)}
                          >
                            <span>{copiedId === 'stdio' ? t.app.copied : t.app.copy}</span>
                          </Button>
                        </div>
                      </div>
                    </div>

                    {/* Local MCP Diagnostics tucked inside Advanced */}
                    <div className="otv-mcp-diag-row">
                      <span className="otv-subtle otv-mcp-transport-desc">
                        {isZh ? '连接异常？排查本机 MCP 服务端与 Stdio 入口' : 'Troubleshooting? Verify local HTTP & Stdio runtime'}
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={checkingMcp}
                        icon={checkingMcp ? undefined : <RiShieldCheckLine size={13} aria-hidden="true" />}
                        onClick={() => void runMcpSelfCheck()}
                        data-testid="mcp-self-check-btn"
                      >
                        <span>
                          {isZh
                            ? checkingMcp
                              ? '诊断中...'
                              : '本地服务诊断'
                            : checkingMcp
                              ? 'Checking...'
                              : 'Run Diagnostics'}
                        </span>
                      </Button>
                    </div>

                    {(mcpCheck || mcpCheckError) && (
                      <div className="otv-mcp-check-card" data-testid="mcp-self-check-result">
                        <div className="otv-form-row">
                          <div className="otv-mcp-check-title-wrap">
                            {mcpCheck?.ok && !mcpCheckError ? (
                              <RiCheckboxCircleLine size={14} className="otv-mcp-icon-success" />
                            ) : (
                              <RiErrorWarningLine size={14} className="otv-mcp-icon-danger" />
                            )}
                            <strong className="otv-mcp-check-title">
                              {isZh
                                ? mcpCheck?.ok && !mcpCheckError
                                  ? '本机 MCP 服务正常（HTTP + Stdio）'
                                  : '本机 MCP 诊断异常'
                                : mcpCheck?.ok && !mcpCheckError
                                  ? 'Local MCP Runtime Healthy (HTTP + Stdio)'
                                  : 'Local MCP Diagnostics Failed'}
                            </strong>
                          </div>
                          <div className="otv-mcp-check-meta">
                            {mcpCheck?.checkedAt && (
                              <span className="otv-subtle otv-mcp-check-time">
                                {new Date(mcpCheck.checkedAt).toLocaleTimeString()}
                              </span>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              icon={<RiCloseLine size={12} aria-hidden="true" />}
                              aria-label={isZh ? '关闭诊断结果' : 'Dismiss diagnostics'}
                              onClick={() => {
                                setMcpCheck(null);
                                setMcpCheckError(null);
                              }}
                            />
                          </div>
                        </div>
                        {mcpCheckError && (
                          <Alert variant="error" className="w-full rounded-xl" description={mcpCheckError} />
                        )}
                        {mcpCheck && (
                          <div className="otv-grid-2">
                            {(['http', 'stdio'] as const).map((kind) => {
                              const probe = mcpCheck[kind];
                              if (!probe) return null;
                              return (
                                <div key={kind} className="otv-mcp-probe-box">
                                  <div className="otv-form-row">
                                    <strong>{kind === 'http' ? 'HTTP (/mcp)' : 'Stdio'}</strong>
                                    <span className={`otv-badge ${probe.ok ? 'otv-badge-success' : ''}`}>
                                      {probe.ok
                                        ? `${probe.toolCount == null ? '—' : probe.toolCount} tools · ${probe.latencyMs}ms`
                                        : probe.code ?? 'FAILED'}
                                    </span>
                                  </div>
                                  {probe.ok ? (
                                    <div className="otv-subtle otv-mcp-probe-meta">
                                      {probe.resourceCount == null ? '—' : probe.resourceCount} resources
                                      {typeof probe.projectCount === 'number' ? ` · ${probe.projectCount} projects` : ''}
                                    </div>
                                  ) : (
                                    <div className="otv-mcp-probe-err">{probe.error}</div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Collapsed Capability Reference Bar (keeps raw engineering APIs out of the way by default) */}
      <section className="otv-card otv-card-pad otv-mcp-catalog-card" data-testid="mcp-tools-catalog">
        <div className="otv-mcp-catalog-summary">
          <div className="otv-mcp-catalog-summary-left">
            <h2 className="otv-mcp-catalog-title">
              {isZh ? 'MCP 能力目录' : 'MCP Capabilities'}
            </h2>
            <span className="otv-mcp-catalog-meta">
              {isZh
                ? `${toolTotal == null ? '—' : toolTotal} 个工具 · ${resources.length} 个内置剧本资源（项目 / 画布 / 素材 / 渲染 / 3D / 导出）`
                : `${toolTotal == null ? '—' : toolTotal} tools · ${resources.length} built-in resources (Projects, Canvas, Assets, Render, 3D, Export)`}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="otv-mcp-catalog-toggle"
            aria-expanded={catalogOpen}
            onClick={() => setCatalogOpen((v) => !v)}
            data-testid="mcp-catalog-toggle"
          >
            <span>
              {catalogOpen
                ? isZh
                  ? '收起目录'
                  : 'Collapse'
                : isZh
                  ? '展开查看'
                  : 'Explore'}
            </span>
            <RiArrowDownSLine
              size={13}
              aria-hidden="true"
              className="otv-mcp-toggle-chevron"
              data-open={catalogOpen ? 'true' : undefined}
            />
          </Button>
        </div>

        {catalogOpen && (
          <div className="otv-mcp-catalog-body">
            <div className="otv-mcp-catalog-toolbar">
              <Tabs
                variant="pill"
                size="sm"
                value={toolCategory}
                onValueChange={(value) => setToolCategory(value as ToolFilterCategory)}
                className="otv-od-tabs-wrap"
              >
                <TabsList aria-label="MCP Tool Categories">
                  {(Object.keys(CATEGORY_LABELS) as ToolFilterCategory[]).map((cat) => (
                    <TabsTrigger key={cat} value={cat}>
                      {isZh ? CATEGORY_LABELS[cat].zh : CATEGORY_LABELS[cat].en} ({mcpConfig?.tools ? categoryCounts[cat] : '—'})
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>

              <Input
                type="text"
                className="otv-mcp-search-box"
                prefix={<RiSearchLine size={13} className="otv-subtle" aria-hidden="true" />}
                value={toolSearch}
                onChange={(e) => setToolSearch(e.target.value)}
                placeholder={
                  isZh
                    ? '搜索工具或中文词（如 导出 / 画布 / 3D）'
                    : 'Filter tools (doctor, import, stitch, 3d)...'
                }
                data-testid="mcp-tool-search"
              />
            </div>

            {filteredTools.length === 0 ? (
              <div className="otv-mcp-empty" data-testid="mcp-tools-empty">
                <div>
                  {isZh
                    ? `未找到匹配「${toolSearch.trim()}」的工具。`
                    : `No tools matched "${toolSearch.trim()}".`}
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setToolSearch('');
                    setToolCategory('all');
                  }}
                >
                  <span>{isZh ? '清空筛选' : 'Reset filters'}</span>
                </Button>
              </div>
            ) : (
              <div className="otv-grid-2">
                {filteredTools.map((tool) => {
                  const zhMeta = TOOL_ZH_SUMMARY[tool.name];
                  const displayDesc = isZh ? zhMeta?.summary ?? tool.description : tool.description;
                  const params = tool.params ?? [];
                  const showAllParams = Boolean(expandedParamTools[tool.name]);
                  const displayedParams = showAllParams ? params : params.slice(0, 6);
                  const remainingParams = params.length - displayedParams.length;
                  return (
                    <div key={tool.name} className="otv-mcp-tool-card">
                      <div className="otv-form-row otv-mcp-tool-row">
                        <code className="otv-mcp-tool-name">{tool.name}</code>
                        <span
                          className={`otv-badge ${
                            tool.destructive
                              ? 'otv-mcp-badge-danger'
                              : tool.readOnly
                                ? 'otv-badge-success'
                                : 'otv-badge-accent'
                          }`}
                        >
                          {tool.destructive
                            ? isZh
                              ? '删除'
                              : 'Destructive'
                            : tool.readOnly
                              ? isZh
                                ? '只读'
                                : 'Read'
                              : isZh
                                ? '读写'
                                : 'Write'}
                        </span>
                      </div>
                      {displayDesc && (
                        <div className="otv-muted otv-mcp-tool-desc">{displayDesc}</div>
                      )}
                      {params.length > 0 && (
                        <div className="otv-mcp-tool-params">
                          {displayedParams.map((param) => (
                            <span key={param} className="otv-mcp-param-pill">
                              {param}
                            </span>
                          ))}
                          {remainingParams > 0 && (
                            <Button
                              type="button"
                              variant="plain"
                              className="otv-mcp-param-more"
                              onClick={() =>
                                setExpandedParamTools((prev) => ({ ...prev, [tool.name]: true }))
                              }
                            >
                              <span>+{remainingParams}</span>
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="otv-mcp-resources-wrap">
              <div className="otv-mcp-resources-title">
                {isZh ? `内置资源（${resources.length}）` : `Built-In Resources (${resources.length})`}
              </div>
              <div className="otv-grid-2">
                {resources.map((res) => {
                  const desc = isZh ? RESOURCE_ZH_DESC[res.uri] ?? res.description : res.description;
                  const promptText = isZh
                    ? `请先读取 ${BRAND.displayName} MCP 资源 ${res.uri}，然后按其中的规范协助我完成当前创作任务。`
                    : `Read the ${BRAND.displayName} MCP resource ${res.uri} first, then follow it to assist with my workflow.`;
                  return (
                    <div key={res.uri} className="otv-mcp-resource-card">
                      <div className="otv-form-row otv-mcp-resource-row">
                        <code className="otv-mcp-resource-uri">{res.uri}</code>
                        <div className="otv-mcp-resource-actions">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            icon={copiedId === `prompt-${res.uri}` ? <RiCheckLine size={12} aria-hidden="true" /> : <RiFileCopyLine size={12} aria-hidden="true" />}
                            onClick={() => void copyText(`prompt-${res.uri}`, promptText)}
                          >
                            <span>
                              {copiedId === `prompt-${res.uri}`
                                ? t.app.copied
                                : isZh
                                  ? '复制引用'
                                  : 'Copy Prompt'}
                            </span>
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            icon={copiedId === res.uri ? <RiCheckLine size={12} aria-hidden="true" /> : <RiFileCopyLine size={12} aria-hidden="true" />}
                            onClick={() => void copyText(res.uri, res.uri)}
                          >
                            <span>{copiedId === res.uri ? t.app.copied : 'URI'}</span>
                          </Button>
                        </div>
                      </div>
                      {desc && (
                        <div className="otv-subtle otv-mcp-resource-desc">{desc}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
