import { BRAND } from '@shared/brand';
import { useEffect, useRef, useState } from 'react';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiLayoutMasonryLine from 'open-design-ui/icons/layout-masonry-line';
import RiMagicLine from 'open-design-ui/icons/magic-line';
import { Button } from 'open-design-ui/button';
import { useNavigate } from 'react-router';
import { ensureNonOverlappingLayout } from '@shared/canvas-graph';
import type { AspectRatio, CanvasEdge, CanvasNode, WorkflowTemplate } from '@shared/types';
import { isCloud } from '../../api/cloud';
import { HOME_TAB_PATHS, buildWorkspacePath } from '../../router/paths';
import { getTranslations } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { markCanvasPendingTemplateLayout } from '../canvas/useTemplateAutoLayout';
import { FeaturedTemplateWall } from './FeaturedTemplateWall';
import academy1 from '../../assets/coming-soon/academy-1.webp';
import academy2 from '../../assets/coming-soon/academy-2.webp';
import academy3 from '../../assets/coming-soon/academy-3.webp';
import challenge1 from '../../assets/coming-soon/challenge-1.webp';
import challenge2 from '../../assets/coming-soon/challenge-2.webp';
import challenge3 from '../../assets/coming-soon/challenge-3.webp';

interface ShowcaseTemplate {
  id: string;
  kind: 'short-drama' | 'comic-drama' | 'video';
  aspectRatio: AspectRatio;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
  estCost: string;
  compareSavings: string;
  tags: string[];
  buildGraph: (aspectRatio: AspectRatio) => { nodes: CanvasNode[]; edges: CanvasEdge[] };
}

// Unsplash License images (free for commercial use, no attribution required), bundled as
// WebP so the mounted build shows them without a server route. Sources: assets/coming-soon/SOURCES.md.
const COMING_SOON_IMAGES: Record<'academy' | 'challenge', string[]> = {
  challenge: [challenge1, challenge2, challenge3],
  academy: [academy1, academy2, academy3],
};

const TEMPLATES: ShowcaseTemplate[] = [
  {
    id: 'tpl-neon-rain',
    kind: 'short-drama',
    aspectRatio: '9:16',
    titleZh: '霓虹雨夜 · 9:16 赛博悬疑短剧',
    titleEn: 'Neon Rain · 9:16 Cyber Suspense Short Drama',
    subtitleZh: '完整 3 镜短剧工作流：Nano Banana 3 关键帧 + Seedance 2.0 竖屏视频 + BytePlus TTS 中文配音 + 视频合成',
    subtitleEn: 'Complete 3-shot drama DAG: Nano Banana 3 frames + Seedance 2.0 video + BytePlus TTS + video editing',
    estCost: '$0.21 / 集',
    compareSavings: '节省 88%',
    tags: ['霓虹雨夜', '短剧', '9:16', 'Seedance 2.0'],
    buildGraph: (aspectRatio) => {
      const nodes: CanvasNode[] = [
        {
          id: 'tpl-text-1',
          type: 'text',
          position: { x: 80, y: 240 },
          data: {
            label: '故事大纲 · 霓虹雨夜',
            nodeType: 'text',
            status: 'idle',
            prompt:
              '霓虹雨夜都市悬疑短剧：凌晨两点暴雨街巷，侦探林夜收到失踪妹妹的加密定位芯片，黑客少女苏晚撑着半透明伞现身警告：别相信记忆。',
            aspectRatio,
          },
        },
        {
          id: 'tpl-img-1',
          type: 'image',
          position: { x: 560, y: 80 },
          data: {
            label: '分镜1 · 雨夜回眸首帧',
            nodeType: 'image',
            status: 'idle',
            model: 'google/nano-banana-3/text-to-image',
            mode: 'text-to-image',
            aspectRatio,
            prompt:
              '雨夜霓虹街头，身穿深黑风衣的冷峻东亚男侦探撑伞停步回头，潮湿柏油路面反射青蓝与琥珀霓虹光斑，35mm电影感，9:16 竖屏构图',
          },
        },
        {
          id: 'tpl-vid-1',
          type: 'video',
          position: { x: 970, y: 80 },
          data: {
            label: '分镜1 · Seedance 2.0 推镜视频',
            nodeType: 'video',
            status: 'idle',
            model: 'doubao-seedance-2-0',
            mode: 'image-to-video',
            aspectRatio,
            durationSec: 5,
            prompt: '镜头缓慢向侦探眼部推近，细密雨丝斜落，风衣下摆随风轻晃，霓虹倒影在积水路面荡漾',
          },
        },
        {
          id: 'tpl-aud-1',
          type: 'audio',
          position: { x: 970, y: 700 },
          data: {
            label: '悬疑旁白 TTS',
            nodeType: 'audio',
            status: 'idle',
            model: 'byteplus-tts-2',
            mode: 'text-to-speech',
            voiceId: 'zh_male_m191_uranus_bigtts',
            speakerVoice: 'zh_male_m191_uranus_bigtts',
            prompt: '三年前那场雨夜，失踪的并不是一个人，而是整段被抹去的记忆。',
          },
        },
        {
          id: 'tpl-ed-1',
          type: 'editor',
          position: { x: 1470, y: 240 },
          data: {
            label: '成片剪辑器',
            nodeType: 'editor',
            status: 'idle',
            aspectRatio,
          },
        },
      ];
      const edges: CanvasEdge[] = [
        { id: 'e1', source: 'tpl-text-1', target: 'tpl-img-1' },
        { id: 'e2', source: 'tpl-img-1', target: 'tpl-vid-1' },
        { id: 'e3', source: 'tpl-text-1', target: 'tpl-aud-1' },
        { id: 'e4', source: 'tpl-vid-1', target: 'tpl-ed-1' },
        { id: 'e5', source: 'tpl-aud-1', target: 'tpl-ed-1' },
      ];
      return { nodes, edges };
    },
  },
  {
    id: 'tpl-cyber-changan',
    kind: 'comic-drama',
    aspectRatio: '9:16',
    titleZh: '赛博长安 · 国风漫剧模板',
    titleEn: 'Cyber ChangAn · Guofeng Motion Comic',
    subtitleZh: '角色一致性定妆 + GPT Image 2.5 Flare ($0.003/张) + HappyWan ($0.045/s) + 旁白合成',
    subtitleEn: 'Character consistency + GPT Image 2.5 Flare ($0.003/img) + HappyWan ($0.045/s) + voiceover',
    estCost: '$0.28 / 话',
    compareSavings: '节省 82%',
    tags: ['漫剧', '国风赛博', 'HappyWan'],
    buildGraph: (aspectRatio) => {
      const nodes: CanvasNode[] = [
        {
          id: 'comic-dir-1',
          type: 'director',
          position: { x: 80, y: 180 },
          data: {
            label: 'AI 漫剧导演台',
            nodeType: 'director',
            status: 'idle',
            model: 'deepseek-v4.1-flash',
            prompt: '国风赛博漫剧《赛博长安》：朱雀大街全息灯笼下，玄墨唐装机械臂剑客沈清迎战机关傀儡。',
            aspectRatio,
          },
        },
        {
          id: 'comic-img-1',
          type: 'image',
          position: { x: 620, y: 80 },
          data: {
            label: '漫剧主视觉 · 飞檐剑客',
            nodeType: 'image',
            status: 'idle',
            model: 'openai/gpt-image-2.5-flare/text-to-image',
            mode: 'text-to-image',
            aspectRatio,
            prompt:
              '国风赛博漫剧厚涂插画，玄墨金纹唐装剑客立于朱雀大街飞檐之上，左臂精密机械义体泛起青铜微光，全息灯笼矩阵闪烁',
          },
        },
        {
          id: 'comic-vid-1',
          type: 'video',
          position: { x: 1030, y: 80 },
          data: {
            label: 'HappyWan 漫剧动效',
            nodeType: 'video',
            status: 'idle',
            model: 'alibaba/happywan/image-to-video',
            mode: 'image-to-video',
            aspectRatio,
            durationSec: 5,
            prompt: '剑客披风猎猎作响，青铜机械臂亮起灵纹光束，镜头环绕推进，漫剧打击顿挫感',
          },
        },
        {
          id: 'comic-ed-1',
          type: 'editor',
          position: { x: 1440, y: 80 },
          data: {
            label: '漫剧成片合成',
            nodeType: 'editor',
            status: 'idle',
            aspectRatio,
          },
        },
      ];
      const edges: CanvasEdge[] = [
        { id: 'ce1', source: 'comic-dir-1', target: 'comic-img-1' },
        { id: 'ce2', source: 'comic-img-1', target: 'comic-vid-1' },
        { id: 'ce3', source: 'comic-vid-1', target: 'comic-ed-1' },
      ];
      return { nodes, edges };
    },
  },
];

export function CommunityView({ mode }: { mode: 'academy' | 'featured' | 'challenge' }) {
  const t = useI18n();
  const navigate = useNavigate();
  const locale = useAppStore((s) => s.locale);
  const ready = useAppStore(s => s.runtimeConfig.featureFlags.communityContentReady);
  const templates = useAppStore((s) => s.templates);
  const refreshTemplates = useAppStore((s) => s.refreshTemplates);
  const createProjectFromTemplate = useAppStore((s) => s.createProjectFromTemplate);
  const deleteTemplate = useAppStore((s) => s.deleteTemplate);
  const createProject = useAppStore((s) => s.createProject);
  const setNodes = useAppStore((s) => s.setNodes);
  const setEdges = useAppStore((s) => s.setEdges);
  const pushToast = useAppStore((s) => s.pushToast);

  const projectsLoaded = useAppStore((s) => s.projectsLoaded);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const refreshAttemptRef = useRef(0);
  const mountedRef = useRef(true);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const lastRefreshToastRef = useRef<{ kind: 'success' | 'error'; message: string } | null>(null);

  const busy = openingId !== null || !projectsLoaded;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      refreshAttemptRef.current += 1;
      refreshingRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (mode === 'featured') {
      void refreshTemplates();
      return;
    }
    refreshAttemptRef.current += 1;
    refreshingRef.current = false;
    setRefreshing(false);
  }, [mode, refreshTemplates]);

  const dismissLastRefreshToast = () => {
    const previous = lastRefreshToastRef.current;
    if (!previous) return;
    const { toasts, dismissToast } = useAppStore.getState();
    for (const item of toasts) {
      if (item.kind === previous.kind && item.message === previous.message) {
        dismissToast(item.id);
      }
    }
    lastRefreshToastRef.current = null;
  };

  const handleRefreshTemplates = async () => {
    if (refreshingRef.current) return;
    const attempt = ++refreshAttemptRef.current;
    refreshingRef.current = true;
    setRefreshing(true);
    dismissLastRefreshToast();
    try {
      const result = await refreshTemplates();
      if (!mountedRef.current || modeRef.current !== 'featured' || attempt !== refreshAttemptRef.current) {
        return;
      }
      if (result.stale || result.aborted) {
        return;
      }
      dismissLastRefreshToast();
      const liveCopy = getTranslations(useAppStore.getState().locale).community;
      if (result.ok) {
        lastRefreshToastRef.current = { kind: 'success', message: liveCopy.refreshSuccess };
        pushToast(liveCopy.refreshSuccess, 'success');
      } else {
        const errorMsg = result.syncError
          ? liveCopy.refreshSyncFailed
          : liveCopy.refreshFailed;
        lastRefreshToastRef.current = { kind: 'error', message: errorMsg };
        pushToast(errorMsg, 'error');
      }
    } finally {
      if (attempt === refreshAttemptRef.current) {
        refreshingRef.current = false;
        if (mountedRef.current) {
          setRefreshing(false);
        }
      }
    }
  };

  const handleOpenTemplate = async (tpl: ShowcaseTemplate) => {
    if (busy) return;
    setOpeningId(tpl.id);
    try {
      const created = await createProject({
        name: locale === 'zh-CN' ? tpl.titleZh : tpl.titleEn,
        kind: tpl.kind,
        aspectRatio: tpl.aspectRatio,
        description: locale === 'zh-CN' ? tpl.subtitleZh : tpl.subtitleEn,
      });
      const graph = tpl.buildGraph(tpl.aspectRatio);
      const { nodes: laidOutNodes } = ensureNonOverlappingLayout(graph.nodes, graph.edges);
      const cid =
        useAppStore.getState().activeCanvasId ?? created.activeCanvasId ?? created.canvases?.[0]?.id;
      markCanvasPendingTemplateLayout(created.id, cid);
      setNodes(laidOutNodes, false);
      setEdges(graph.edges, true);
      void navigate(buildWorkspacePath(created.id, 'canvas', cid));
      pushToast(
        locale === 'zh-CN' ? '模板工作流已在画布中创建，可直接运行生成' : 'Template workflow ready in canvas',
        'success',
      );
    } finally {
      setOpeningId(null);
    }
  };

  const handleRemixServerTemplate = async (tpl: WorkflowTemplate) => {
    if (busy) return;
    setOpeningId(tpl.id);
    try {
      const created = await createProjectFromTemplate(tpl.id, tpl.name);
      const cid =
        useAppStore.getState().activeCanvasId ?? created.activeCanvasId ?? created.canvases?.[0]?.id;
      markCanvasPendingTemplateLayout(created.id, cid);
      void navigate(buildWorkspacePath(created.id, 'canvas', cid));
      pushToast(
        locale === 'zh-CN'
          ? isCloud()
            ? `已复用模板「${tpl.name}」并创建项目`
            : `已复用模板「${tpl.name}」并创建本地项目`
          : `Created project from template "${tpl.name}"`,
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to instantiate template', 'error');
    } finally {
      setOpeningId(null);
    }
  };

  if (!ready && (mode === 'challenge' || mode === 'academy')) {
    const copy = mode === 'challenge' ? t.community.comingSoon.challenge : t.community.comingSoon.academy;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-18)' }} data-testid={`${mode}-view`}>
        <h1 className="otv-page-title">
          {mode === 'challenge' ? t.community.challengeTitle : t.community.academyTitle}
        </h1>
        <section className="otv-coming-soon" data-testid={`${mode}-coming-soon`}>
          <div className="otv-coming-soon-preview" aria-hidden="true">
            {COMING_SOON_IMAGES[mode].map((src) => (
              <div key={src} className="otv-coming-soon-ghost">
                <img className="otv-coming-soon-ghost-media" src={src} alt="" decoding="async" />
              </div>
            ))}
          </div>
          <div className="otv-coming-soon-body">
            <span className="otv-coming-soon-pill">
              <RiSparkling2Line size={12} aria-hidden="true" />
              Coming soon
            </span>
            <h2 className="otv-coming-soon-title">{copy.title}</h2>
            <p className="otv-coming-soon-desc">{copy.desc}</p>
            <div className="otv-coming-soon-actions">
              <Button
                type="button"
                variant="primary"
                size="lg"
                icon={<RiMagicLine size={14} aria-hidden="true" />}
                onClick={() => void navigate(HOME_TAB_PATHS.home)}
                data-testid={`${mode}-coming-soon-create`}
              >
                <span>{t.community.comingSoon.createCta}</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                icon={<RiLayoutMasonryLine size={14} aria-hidden="true" />}
                onClick={() => void navigate(HOME_TAB_PATHS.featured)}
              >
                <span>{t.community.comingSoon.templatesCta}</span>
              </Button>
            </div>
          </div>
        </section>
      </div>
    );
  }

  if (mode === 'challenge') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-18)' }} data-testid="challenge-view">
        <h1 className="otv-page-title">{t.community.challengeTitle}</h1>
        <div
          className="otv-card otv-card-pad"
          style={{ background: 'var(--otv-grad-promo)', padding: 'var(--od-space-24)' }}
        >
          <p className="otv-muted" style={{ margin: 0, maxWidth: 680 }}>
            {locale === 'zh-CN'
              ? `使用 ${BRAND.displayName} + Seedance 2.0 / HappyWan 制作 30 秒以上完整短剧或漫剧，单集成本控制在 $0.5 以内即可参赛。`
              : `Produce a 30s+ short drama or motion comic under $0.50 per episode using ${BRAND.displayName} and Seedance 2.0 / HappyWan video models.`}
          </p>
        </div>

        <div className="otv-grid-2">
          {TEMPLATES.map((tpl) => (
            <div key={tpl.id} className="otv-card otv-card-pad" style={{ gap: 'var(--od-space-12)' }}>
              <div className="otv-form-row">
                <strong>{locale === 'zh-CN' ? tpl.titleZh : tpl.titleEn}</strong>
                <span className="otv-badge otv-badge-gold">{tpl.estCost}</span>
              </div>
              <div className="otv-muted" style={{ fontSize: 'var(--od-text-sm)' }}>
                {locale === 'zh-CN' ? tpl.subtitleZh : tpl.subtitleEn}
              </div>
              <Button
                type="button"
                variant="primary"
                size="lg"
                disabled={busy}
                loading={openingId === tpl.id}
                icon={openingId === tpl.id ? undefined : <RiPlayLine size={13} aria-hidden="true" />}
                onClick={() => void handleOpenTemplate(tpl)}
              >
                <span>{t.community.oneClickUse}</span>
              </Button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (mode === 'academy') {
    const lessons = [
      {
        title: locale === 'zh-CN' ? '01 · 5 分钟搭建 9:16 短剧 DAG 工作流' : '01 · Build a 9:16 Short Drama DAG in 5 Minutes',
        body: locale === 'zh-CN'
          ? '从文本节点输入剧本 -> AI 导演台自动拆解分镜 -> 首帧生图 -> Seedance 2.0 生视频 -> 一键拼接导出。'
          : 'Text prompt -> AI Director shotlist -> Keyframe image -> Seedance 2.0 clip -> Final cut.',
      },
      {
        title: locale === 'zh-CN' ? '02 · 如何用 @model / @node / @asset 让 Agent 精准编排' : '02 · Precision Orchestration with @ Mentions',
        body: locale === 'zh-CN'
          ? '在右侧 Agent 对话框输入 @ 可自动补全低成本模型、画布节点和本地资产，直接修改并运行画布。'
          : 'Use @ in the Agent composer to attach models, nodes, and local assets directly into execution.',
      },
      {
        title: locale === 'zh-CN' ? '03 · 接入 Codex / Antigravity / Claude Code MCP' : '03 · Connect Codex / Antigravity / Claude Code via MCP',
        body: locale === 'zh-CN'
          ? '在「连接应用」复制配置，外部 Coding Agent 即可通过内置 MCP 工具直接操控项目目录与画布。'
          : 'Copy the MCP config in Connect Apps so external coding agents control your local canvas directly.',
      },
    ];

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-18)' }} data-testid="academy-view">
        <h1 className="otv-page-title">{t.community.academyTitle}</h1>
        <div className="otv-grid-3">
          {lessons.map((l) => (
            <div key={l.title} className="otv-card otv-card-pad" style={{ gap: 'var(--od-space-8)' }}>
              <strong>{l.title}</strong>
              <p className="otv-muted" style={{ margin: 0, fontSize: 'var(--od-text-sm)' }}>{l.body}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const customTemplates = templates.filter((tpl) => !tpl.builtin);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-24)' }} data-testid="featured-view">
      <FeaturedTemplateWall
        variant="page"
        busy={busy}
        openingCaseId={openingId}
        onOpeningChange={setOpeningId}
        headerRight={
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={refreshing}
            loading={refreshing}
            icon={refreshing ? undefined : <RiRefreshLine size={14} aria-hidden="true" />}
            onClick={() => void handleRefreshTemplates()}
            data-testid="featured-refresh-btn"
          >
            <span>{refreshing ? t.community.refreshing : t.app.refresh}</span>
          </Button>
        }
      />

      {customTemplates.length > 0 && (
        <section className="otv-featured-section">
          <div className="otv-form-row" style={{ flexWrap: 'wrap' }}>
            <h2 className="otv-featured-home-heading">
              {locale === 'zh-CN' ? '我的自定义模板' : 'My Custom Templates'}
            </h2>
          </div>

          <div className="otv-grid-2">
            {customTemplates.map((tpl) => (
              <div key={tpl.id} className="otv-card otv-card-pad" style={{ gap: 'var(--od-space-12)' }}>
                <div className="otv-form-row">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)', minWidth: 0 }}>
                    <RiSparkling2Line size={16} style={{ color: 'var(--otv-accent-text)', flexShrink: 0 }} />
                    <strong
                      style={{
                        fontSize: 'var(--od-text-body)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {tpl.name}
                    </strong>
                  </div>
                  <span className="otv-badge otv-badge-cyan">
                    {tpl.nodeCount ?? tpl.nodes.length} {locale === 'zh-CN' ? '节点' : 'nodes'}
                  </span>
                </div>

                <p className="otv-muted" style={{ margin: 0, fontSize: 'var(--od-text-sm)' }}>
                  {tpl.description}
                </p>

                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-6)', flexWrap: 'wrap' }}>
                  <span className="otv-badge">{tpl.aspectRatio}</span>
                  {tpl.tags
                    .filter((tag) => {
                      const trimmed = tag.trim();
                      const lower = trimmed.toLowerCase();
                      return (
                        trimmed !== tpl.aspectRatio
                        && trimmed !== '自定义'
                        && trimmed !== '我的模板'
                        && lower !== 'custom'
                      );
                    })
                    .map((tag) => {
                      const displayTag =
                        locale === 'zh-CN'
                          ? tag
                          : tag === 'subgraph-snippet'
                            ? 'Subgraph'
                            : tag === 'agent-skill'
                              ? 'Agent Skill'
                              : tag;
                      return (
                        <span key={tag} className="otv-badge">{displayTag}</span>
                      );
                    })}
                  <span className="otv-badge otv-badge-accent">
                    {locale === 'zh-CN' ? '我的模板' : 'Custom'}
                  </span>
                </div>

                <div className="otv-form-row" style={{ marginTop: 'var(--od-space-4)' }}>
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    disabled={busy}
                    loading={openingId === tpl.id}
                    icon={openingId === tpl.id ? undefined : <RiPlayLine size={13} aria-hidden="true" />}
                    onClick={() => void handleRemixServerTemplate(tpl)}
                    data-testid={`remix-template-${tpl.id}`}
                  >
                    <span>{locale === 'zh-CN' ? '一键复用 / Remix' : 'Remix in Canvas'}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="md"
                    onClick={() => void deleteTemplate(tpl.id)}
                    title={t.app.delete}
                    aria-label={t.app.delete}
                    icon={<RiDeleteBinLine size={14} aria-hidden="true" />}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
