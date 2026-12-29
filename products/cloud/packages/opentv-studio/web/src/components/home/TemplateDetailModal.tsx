import { useEffect, useMemo, useRef, useState } from 'react';
import RiArrowRightLine from 'open-design-ui/icons/arrow-right-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiExternalLinkLine from 'open-design-ui/icons/external-link-line';
import RiEyeLine from 'open-design-ui/icons/eye-line';
import RiFileCopyLine from 'open-design-ui/icons/file-copy-line';
import RiFullscreenExitLine from 'open-design-ui/icons/fullscreen-exit-line';
import RiFullscreenLine from 'open-design-ui/icons/fullscreen-line';
import RiMore2Line from 'open-design-ui/icons/more-2-line';
import RiPauseFill from 'open-design-ui/icons/pause-fill';
import RiPictureInPicture2Line from 'open-design-ui/icons/picture-in-picture-2-line';
import RiPlayFill from 'open-design-ui/icons/play-fill';
import RiShareLine from 'open-design-ui/icons/share-line';
import RiVolumeMuteLine from 'open-design-ui/icons/volume-mute-line';
import RiVolumeUpLine from 'open-design-ui/icons/volume-up-line';
import { Button, buttonClasses, buttonIconSizes, buttonSizes } from 'open-design-ui/button';
import { Dropdown, DropdownContent, DropdownItem, DropdownSeparator, DropdownTrigger } from 'open-design-ui/dropdown';
import { Modal } from 'open-design-ui/modal';
import { Slider } from 'open-design-ui/slider';
import { useHref } from 'react-router';
import type { CanvasNode, TemplateBeat } from '@shared/types';
import { streamPreviews } from '@/data/examplePreviews';
import { useMediaScrubber } from '@/components/common/useMediaScrubber';
import { api } from '../../api/client';
import { productMediaUrl } from '../../api/transport';
import { cloudEnabled } from '../../api/cloud';
import {
  localizedFeaturedCategory,
  resolveFeaturedCaseCopy,
  type FeaturedCanvasCase,
  type FeaturedCategory,
} from '../../data/featuredCases';
import type { Locale } from '../../i18n/locale';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { normalizeTrackingTemplateId } from '@shared/tracking-config';
import { trackUiClick } from '../../tracking/tracert';
import { useElementViewed } from '../../tracking/useElementViewed';
import {
  canPreviewTemplateCanvas,
  formatModelLabel,
  normalizeCreationPrompt,
  resolveTemplateMode,
  sanitizeTemplateNodeLabel,
  shouldShowWorkflowNodes,
  type ResolvedTemplateMode,
} from './templateHelpers';
import { TemplateCoverImage } from './TemplateCoverImage';
import { LazyStyle } from '@/components/common/LazyStyle';
import templateDetailModalCss from './template-detail-modal.css?inline';

export { formatModelLabel, resolveTemplateMode, type ResolvedTemplateMode };

export interface TemplateCategoryMeta {
  id: FeaturedCategory;
  zh: string;
  en: string;
}

export function buildTemplateRemixPrompt(item: FeaturedCanvasCase, localeOrZh: Locale | boolean): string {
  const locale: Locale = typeof localeOrZh === 'boolean' ? (localeOrZh ? 'zh-CN' : 'en-US') : localeOrZh;
  const zh = locale === 'zh-CN';
  const locCopy = resolveFeaturedCaseCopy(item, locale);
  const normalizedPrompt = normalizeCreationPrompt(locCopy.creationPrompt);
  if (normalizedPrompt) return normalizedPrompt;

  const graphNodes = item.nodes?.length ? item.nodes : (item.buildGraph?.().nodes ?? []);
  const nodePrompts = graphNodes
    .map((node) => {
      const data = node.data as { label?: string; prompt?: string; dialogueText?: string } | undefined;
      const text = (data?.prompt || data?.dialogueText || '').trim();
      if (!text) return '';
      return data?.label ? `[${data.label}] ${text}` : text;
    })
    .filter(Boolean)
    .slice(0, 4);
  if (nodePrompts.length > 0) {
    return nodePrompts.join('\n\n');
  }

  const title = locCopy.title;
  const subtitle = locCopy.subtitle;
  const modelsText = item.models?.length ? ` (${item.models.slice(0, 4).join(', ')})` : '';
  const durationText = locCopy.durationLabel ? (zh ? `，目标时长约 ${locCopy.durationLabel}` : `, target duration ~${locCopy.durationLabel}`) : '';

  if (zh) {
    return `参考「${title}」的节奏与镜头语言，帮我策划一条 ${item.aspectRatio} 的原创复刻作品${durationText}。\n核心参考：${subtitle}${modelsText ? `\n推荐参考模型：${item.models?.slice(0, 4).join(' / ')}` : ''}\n请先拆解 4 幕核心分镜（含黄金 3 秒钩子、冲突升级、反转高潮、结尾留钩），并给出可直接替换的主角人设、关键帧提示词与台词配音建议。`;
  }
  return `Create an original ${item.aspectRatio} remix inspired by "${title}"${durationText}.\nReference summary: ${subtitle}${modelsText}\nBreak down a 4-beat shot list (3-second hook, escalating conflict, twist payoff, ending hook) with swappable character descriptions, keyframe prompts, and dialogue cues.`;
}

function formatNodeTypeTag(type: string, zh: boolean): string {
  const key = type.toLowerCase();
  const map: Record<string, [string, string]> = {
    text: ['TEXT', 'TEXT'],
    director: ['DIRECTOR', 'DIRECTOR'],
    image: ['IMAGE', 'IMAGE'],
    video: ['VIDEO', 'VIDEO'],
    audio: ['AUDIO', 'AUDIO'],
    editor: ['EDITOR', 'EDITOR'],
    lipsync: ['LIPSYNC', 'LIPSYNC'],
    stage3d: ['3D STAGE', '3D STAGE'],
  };
  const found = map[key];
  return found ? (zh ? found[0] : found[1]) : key.toUpperCase().slice(0, 12);
}

function defaultBeatsForCategory(
  category: Exclude<FeaturedCategory, 'recommended'>,
  zh: boolean,
): TemplateBeat[] {
  if (!zh) {
    return [
      { title: '3-Second Hook', description: 'Open directly on the highest-tension frame or provocative line to stop the scroll.' },
      { title: 'Setup & Conflict', description: 'Establish character stakes, contrast, or core product problem in 1–2 crisp shots.' },
      { title: 'Twist / Payoff', description: 'Deliver the identity reveal, emotional turn, or visual transformation hero shot.' },
      { title: 'Cliffhanger / CTA', description: 'Hold on an expressive close-up with a next-episode hook or action prompt.' },
    ];
  }
  switch (category) {
    case 'comic-drama':
      return [
        { title: '高燃开篇画格', description: '强构图全景或特写直出世界观压迫感，首句独白/音效立刻抓人。' },
        { title: '人物登场立设', description: '固定主角画风与服饰特征，用 2 个对切画格交代立场与敌我冲突。' },
        { title: '技能 / 反转爆发', description: '动态漫效叠加粒子与运镜推拉，引爆本段情绪与视觉峰值。' },
        { title: '留白与下集钩子', description: '定格主角眼神特写或悬念字幕，顺滑衔接下一话连载。' },
      ];
    case 'pet-ip':
      return [
        { title: '萌宠反差定格', description: '固定 IP 主角正脸特写，用拟人化动作或夸张表情瞬间建立记忆点。' },
        { title: '日常小风波', description: '抛出生活化小任务或突发状况，保持统一场景光线与毛发一致性。' },
        { title: '神反转 / 暖心互动', description: '用俏皮配音或字幕放大情绪笑点，完成单集核心包袱。' },
        { title: '招牌收尾', description: '复用固定片尾动作或口头禅，强化系列日更账号的识别度。' },
      ];
    case 'game-ad':
      return [
        { title: '吸睛失败 / 选择钩子', description: '前 3 秒抛出紧迫危机或直观二选一难题，激发玩家“我上我也行”的冲动。' },
        { title: '爽感升级演示', description: '快速切换角色成长、数值暴涨或连招清屏画面，节奏紧凑不拖沓。' },
        { title: '高阶 Boss / 反转', description: '呈现核心玩法卖点或稀有奖励掉落，强化转化期待。' },
        { title: '强引导落地页', description: '定格游戏标题与福利卖点，配合口播引导点击试玩。' },
      ];
    case 'commercial':
      return [
        { title: '痛点 / 奇观开场', description: '用高质感微距镜头或反常识剧情切入，3 秒锁定目标人群注意力。' },
        { title: '主角产品亮相', description: '主视觉居中呈现核心外观与质感，突出 1 个最易懂的差异化卖点。' },
        { title: '场景对比实证', description: '放入真实使用前后的情绪与效果对比，增强信任与种草欲。' },
        { title: '品牌定版与口令', description: '干净收尾展示卖点标签与行动指引，方便批量替换不同 SKU。' },
      ];
    case 'mv':
      return [
        { title: '氛围建立前奏', description: '大景深空镜搭配光影呼吸感，跟随音乐前奏铺开情绪基调。' },
        { title: '主体入画踩点', description: '核心人物或意象在鼓点切入，镜头匀速推进强化沉浸感。' },
        { title: '副歌蒙太奇爆发', description: '高密度跨场景转场与视觉奇观呼应高潮旋律，拉满大片感。' },
        { title: '余韵淡出', description: '节奏放缓回到标志性构图，留出情绪回味空间。' },
      ];
    case 'workflow':
      return [
        { title: '输入脚本 / 素材', description: '填写主题梗概、台词文本或上传参考底图，定义输出画幅与风格。' },
        { title: '多路并行生成', description: '并行调用图像或视频模型生成候选镜头，支持同镜双模型对比。' },
        { title: '音画同步增强', description: '补充配音、口型同步或字幕轨道，校验节拍与情绪连贯性。' },
        { title: '合成导出成片', description: '汇总全部确认片段进入剪辑拼接节点，一键导出最终成片。' },
      ];
    case 'short-drama':
    default:
      return [
        { title: '黄金 3 秒冲突钩子', description: '直接切入压迫感最强的误解或危机瞬间，第一句台词即抛出核心矛盾。' },
        { title: '情绪铺垫与施压', description: '反派或环境持续加码，用近景微表情反打放大主角的隐忍与处境。' },
        { title: '身份揭晓 / 反转打脸', description: '关键信物或人物入场引爆局势翻转，切换节奏更快的特写连切。' },
        { title: '强钩子定格收尾', description: '留下一句悬念金句或新危机线索，自然衔接下一集连播。' },
      ];
  }
}

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
interface DetailVideoPlayerProps {
  video: string;
  poster?: string;
  showBackdrop: boolean;
  sourceUrl?: string;
  title: string;
  zh: boolean;
  stageRef: React.RefObject<HTMLDivElement | null>;
  onMediaDimensions: (width: number, height: number) => void;
  onError?: () => void;
}

function isCrossOriginMediaUrl(video: string): boolean {
  if (!video || video.startsWith('/') || video.startsWith('data:')) return false;
  if (video.startsWith('blob:')) return true;
  try {
    const parsed = new URL(video, window.location.href);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return parsed.origin !== window.location.origin;
  } catch {
    // fail-open: unparseable URL falls back to same-origin blob loader
    return false;
  }
}

function DetailVideoPlayer({
  video,
  poster,
  showBackdrop,
  sourceUrl,
  title,
  zh,
  stageRef,
  onMediaDimensions,
  onError,
}: DetailVideoPlayerProps) {
  const shouldStream = streamPreviews || isCrossOriginMediaUrl(video);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [src, setSrc] = useState<string | undefined>(shouldStream ? video : undefined);
  const [failed, setFailed] = useState(false);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const activeSrc = shouldStream ? video : src;
  const { playing, currentTime, scrubberStep, onSeekPreview, onSeekCommit, onSeekEnd } = useMediaScrubber({
    mediaRef: videoRef,
    mediaKey: activeSrc ?? video,
    duration,
  });

  useEffect(() => {
    setFailed(false);
    setDuration(0);
    setMuted(true);
    setPlaybackRate(1);
    if (shouldStream) {
      setSrc(video);
      return;
    }
    setSrc(undefined);
    // Same-origin bundled static files may return whole 200 responses without
    // range support; load into an object URL while open so seeking stays smooth.
    const controller = new AbortController();
    let objectUrl: string | undefined;
    async function load() {
      try {
        const response = await fetch(video, { signal: controller.signal });
        if (!response.ok) throw new Error(response.statusText);
        const file = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(file.slice(0, file.size, 'video/mp4'));
        setSrc(objectUrl);
      } catch {
        if (!controller.signal.aborted) {
          setFailed(true);
          onError?.();
        }
      }
    }
    void load();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [shouldStream, video]);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(stageRef.current && document.fullscreenElement === stageRef.current));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, [stageRef]);

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused || el.ended) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const toggleMute = () => {
    const el = videoRef.current;
    if (!el) return;
    const nextMuted = !el.muted;
    el.muted = nextMuted;
    if (!nextMuted && el.volume === 0) {
      el.volume = 1;
    }
    setMuted(nextMuted);
  };

  const applyPlaybackRate = (rate: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.playbackRate = rate;
    setPlaybackRate(rate);
  };

  const toggleFullscreen = () => {
    const stage = stageRef.current;
    if (!stage) return;
    if (document.fullscreenElement === stage) {
      void document.exitFullscreen?.().catch(() => {});
    } else {
      void stage.requestFullscreen?.().catch(() => {});
    }
  };

  const togglePip = () => {
    const el = videoRef.current;
    if (!el || !document.pictureInPictureEnabled) return;
    if (document.pictureInPictureElement === el) {
      void document.exitPictureInPicture?.().catch(() => {});
    } else {
      void el.requestPictureInPicture?.().catch(() => {});
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = videoRef.current;
    if (!el) return;
    if (e.key === ' ' || e.key.toLowerCase() === 'k') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onSeekCommit(Math.max(0, currentTime - 5));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onSeekCommit(Math.min(duration || el.duration || 0, currentTime + 5));
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      toggleMute();
    } else if (e.key.toLowerCase() === 'f') {
      e.preventDefault();
      toggleFullscreen();
    }
  };

  if (failed) {
    return (
      <div className="otv-tpl-media-error">
        {poster && <img src={poster} alt="" className="otv-tpl-media-cover" />}
        <div className="otv-tpl-media-error-scrim" role="alert">
          <p>{zh ? '样片暂时无法播放，仍可直接使用模板。' : 'Preview unavailable. You can still use this template.'}</p>
          {sourceUrl && (
            <a
              className={buttonClasses('secondary', buttonSizes.sm)}
              href={sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <RiExternalLinkLine size={13} aria-hidden="true" />
              {zh ? '打开原视频页' : 'Open source'}
            </a>
          )}
        </div>
      </div>
    );
  }

  const maxDuration = duration > 0 ? duration : 1;
  const canPip = typeof document !== 'undefined' && Boolean(document.pictureInPictureEnabled);

  return (
    <div
      className="otv-tpl-player"
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      {showBackdrop && poster && <img src={poster} alt="" aria-hidden="true" className="otv-tpl-media-blur" />}
      <video
        ref={videoRef}
        className="otv-tpl-video"
        src={activeSrc}
        poster={poster}
        aria-label={title}
        autoPlay
        muted
        playsInline
        preload="metadata"
        onClick={togglePlay}
        onDoubleClick={toggleFullscreen}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setDuration(el.duration);
          }
          if (el.videoWidth > 0 && el.videoHeight > 0) {
            onMediaDimensions(el.videoWidth, el.videoHeight);
          }
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onVolumeChange={(e) => {
          const el = e.currentTarget;
          setMuted(el.muted || el.volume === 0);
        }}
        onError={() => {
          setFailed(true);
          onError?.();
        }}
      />

      <div className="otv-tpl-player-hud" onClick={(e) => e.stopPropagation()}>
        <div className="otv-tpl-player-bar">
          <div className="otv-tpl-player-group">
            <Button
              type="button"
              variant="plain"
              className="otv-tpl-player-btn"
              aria-label={playing ? (zh ? '暂停' : 'Pause') : (zh ? '播放' : 'Play')}
              onClick={togglePlay}
            >
              {playing ? <RiPauseFill size={16} aria-hidden="true" /> : <RiPlayFill size={16} aria-hidden="true" />}
            </Button>
            <span className="otv-tpl-player-time">
              {formatPlayerTime(currentTime)} / {formatPlayerTime(duration)}
            </span>
          </div>

          <div className="otv-tpl-player-group">
            <Button
              type="button"
              variant="plain"
              className="otv-tpl-player-btn"
              aria-label={muted ? (zh ? '取消静音' : 'Unmute') : (zh ? '静音' : 'Mute')}
              onClick={toggleMute}
            >
              {muted ? <RiVolumeMuteLine size={16} aria-hidden="true" /> : <RiVolumeUpLine size={16} aria-hidden="true" />}
            </Button>

            <Button
              type="button"
              variant="plain"
              className="otv-tpl-player-btn"
              aria-label={isFullscreen ? (zh ? '退出全屏' : 'Exit fullscreen') : (zh ? '全屏' : 'Fullscreen')}
              onClick={toggleFullscreen}
            >
              {isFullscreen ? <RiFullscreenExitLine size={16} aria-hidden="true" /> : <RiFullscreenLine size={16} aria-hidden="true" />}
            </Button>

            <Dropdown>
              <DropdownTrigger
                render={
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-tpl-player-btn"
                    aria-label={zh ? '更多播放选项' : 'More playback options'}
                  >
                    <RiMore2Line size={16} aria-hidden="true" />
                  </Button>
                }
              />
              <DropdownContent
                container={stageRef.current ?? undefined}
                placement="top-end"
                sideOffset={8}
                positionerClassName="otv-od-positioner"
                className="otv-tpl-player-menu"
              >
                {PLAYBACK_RATES.map((rate) => (
                  <DropdownItem key={rate} onClick={() => applyPlaybackRate(rate)}>
                    <span className="otv-tpl-player-menu-row">
                      <span>{rate === 1 ? (zh ? '正常速度 (1x)' : 'Normal (1x)') : `${rate}x`}</span>
                      {playbackRate === rate && <RiCheckLine size={14} aria-hidden="true" />}
                    </span>
                  </DropdownItem>
                ))}
                {canPip && (
                  <>
                    <DropdownSeparator />
                    <DropdownItem onClick={togglePip}>
                      <RiPictureInPicture2Line size={14} aria-hidden="true" />
                      <span>{zh ? '画中画' : 'Picture in Picture'}</span>
                    </DropdownItem>
                  </>
                )}
              </DropdownContent>
            </Dropdown>
          </div>
        </div>

        <Slider
          label={zh ? '播放进度' : 'Seek timeline'}
          className="otv-tpl-player-scrubber"
          min={0}
          max={maxDuration}
          step={scrubberStep}
          value={Math.min(currentTime, maxDuration)}
          onPreview={onSeekPreview}
          onCommit={onSeekCommit}
          onTrack={onSeekEnd}
        />
      </div>
    </div>
  );
}

interface TemplateDetailModalProps {
  item: FeaturedCanvasCase | null;
  categories: readonly TemplateCategoryMeta[];
  allItems: FeaturedCanvasCase[];
  busy: boolean;
  openingCaseId: string | null;
  onClose: () => void;
  onSelect: (next: FeaturedCanvasCase) => void;
  onSelectCategory: (cat: Exclude<FeaturedCategory, 'recommended'>) => void;
  onRemix: (item: FeaturedCanvasCase) => void;
  onPreviewCanvas?: (item: FeaturedCanvasCase) => void;
}

export function TemplateDetailModal({
  item,
  categories,
  allItems,
  busy,
  openingCaseId,
  onClose,
  onSelect,
  onSelectCategory,
  onRemix,
  onPreviewCanvas,
}: TemplateDetailModalProps) {
  const t = useI18n();
  const featuredHref = useHref('/featured');
  const locale = useAppStore((s) => s.locale);
  const zh = locale === 'zh-CN';
  const pushToast = useAppStore((s) => s.pushToast);

  const bodyRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const coverImgRef = useRef<HTMLImageElement>(null);
  const promptTimerRef = useRef<number | undefined>(undefined);
  const shareTimerRef = useRef<number | undefined>(undefined);
  const [activeTab, setActiveTab] = useState<'primary' | 'prompt'>('primary');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [modelsExpanded, setModelsExpanded] = useState(false);
  const [mediaDims, setMediaDims] = useState<{ id: string; w: number; h: number } | null>(null);
  const [failedCoverSrc, setFailedCoverSrc] = useState<string | null>(null);
  const [failedVideoKey, setFailedVideoKey] = useState<string | null>(null);
  const closingViaActionRef = useRef(false);
  const trackedTemplateId = item ? normalizeTrackingTemplateId(item.serverTemplateId ?? item.id, true) : undefined;
  useElementViewed(
    Boolean(item),
    item ? `template_detail:${item.id}` : null,
    'template_detail',
    'modal',
    trackedTemplateId ? { template_id: trackedTemplateId } : undefined,
  );
  const handleDismiss = () => {
    if (!closingViaActionRef.current && item) {
      trackUiClick('template_detail', 'dismiss', {
        ...(trackedTemplateId ? { template_id: trackedTemplateId } : {}),
      });
    }
    closingViaActionRef.current = false;
    onClose();
  };

  useEffect(() => {
    return () => {
      window.clearTimeout(promptTimerRef.current);
      window.clearTimeout(shareTimerRef.current);
    };
  }, []);

  const [showAllNodes, setShowAllNodes] = useState(false);

  useEffect(() => {
    setActiveTab('primary');
    window.clearTimeout(promptTimerRef.current);
    window.clearTimeout(shareTimerRef.current);
    setCopiedPrompt(false);
    setCopiedShare(false);
    setModelsExpanded(false);
    setShowAllNodes(false);
    setMediaDims(null);
    setFailedCoverSrc(null);
    setFailedVideoKey(null);
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [item?.id]);

  useEffect(() => {
    const el = coverImgRef.current;
    if (item && el?.complete && el.naturalWidth > 0 && el.naturalHeight > 0) {
      setMediaDims({ id: item.id, w: el.naturalWidth, h: el.naturalHeight });
    }
  }, [item]);

  const [hydratedPreview, setHydratedPreview] = useState<{
    id: string;
    nodes: CanvasNode[];
    creationPrompt?: string;
  } | null>(null);

  useEffect(() => {
    if (!item || (item.nodes && item.nodes.length > 0 && item.creationPrompt) || item.buildGraph || !item.hasBundle || !item.serverTemplateId) {
      return undefined;
    }
    const controller = new AbortController();
    const targetId = item.id;
    void api
      .getTemplatePreview(item.serverTemplateId, { locale, signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        const nodes = (res.canvases ?? []).flatMap((canvas) => (Array.isArray(canvas.nodes) ? canvas.nodes : []));
        const creationPrompt = res.template?.creationPrompt;
        if (nodes.length > 0 || creationPrompt) {
          setHydratedPreview({ id: targetId, nodes, creationPrompt });
        }
      })
      .catch(() => {
        // fail-open: fallback beats and creationPrompt remain available
      });
    return () => controller.abort();
  }, [item, locale]);

  const mode: ResolvedTemplateMode = item ? resolveTemplateMode(item) : 'agent-remix';
  const hasWorkflow = mode === 'canvas' || mode === 'reference';
  const canOpenCanvas = mode === 'canvas';
  const canPreviewCanvas = Boolean(item && canPreviewTemplateCanvas(item));

  const hydratedMatch = item && hydratedPreview && hydratedPreview.id === item.id ? hydratedPreview : null;

  const allPreviewNodes = useMemo<CanvasNode[]>(() => {
    if (!item) return [];
    if (item.nodes && item.nodes.length > 0) return item.nodes;
    if (hydratedMatch && hydratedMatch.nodes.length > 0) {
      return hydratedMatch.nodes;
    }
    if (item.buildGraph) return item.buildGraph().nodes;
    return [];
  }, [item, hydratedMatch]);

  const previewNodes = useMemo<CanvasNode[]>(
    () => (showAllNodes ? allPreviewNodes : allPreviewNodes.slice(0, 10)),
    [allPreviewNodes, showAllNodes],
  );

  const liveModels = useAppStore((s) => s.models);

  const resolvedModels = useMemo<string[]>(() => {
    if (!item) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    const add = (raw: string | undefined) => {
      if (!raw) return;
      const label = formatModelLabel(raw, liveModels);
      if (!label || seen.has(label.toLowerCase())) return;
      seen.add(label.toLowerCase());
      out.push(label);
    };
    for (const m of item.models ?? []) add(m);
    for (const n of previewNodes) {
      const model = (n.data as { model?: string } | undefined)?.model;
      add(model);
    }
    return out.slice(0, 8);
  }, [item, liveModels, previewNodes]);

  const resolvedPrompt = useMemo(() => {
    if (!item) return '';
    const hydratedItem =
      (allPreviewNodes.length > 0 && !item.nodes?.length) || (hydratedMatch?.creationPrompt && !item.creationPrompt)
        ? {
            ...item,
            ...(allPreviewNodes.length > 0 && !item.nodes?.length ? { nodes: allPreviewNodes } : {}),
            ...(hydratedMatch?.creationPrompt && !item.creationPrompt
              ? { creationPrompt: hydratedMatch.creationPrompt }
              : {}),
          }
        : item;
    return buildTemplateRemixPrompt(hydratedItem, locale);
  }, [item, allPreviewNodes, hydratedMatch, locale]);

  const locCopy = useMemo(
    () => (item ? resolveFeaturedCaseCopy(item, locale) : null),
    [item, locale],
  );

  const resolvedBeats = useMemo<TemplateBeat[]>(() => {
    if (!item) return [];
    if (locCopy?.beats && locCopy.beats.length > 0) return locCopy.beats;
    return defaultBeatsForCategory(item.category, zh);
  }, [item, locCopy, zh]);

  const relatedItems = useMemo<FeaturedCanvasCase[]>(() => {
    if (!item) return [];
    const sameCat = allItems.filter((c) => c.id !== item.id && c.category === item.category);
    if (sameCat.length >= 4) return sameCat.slice(0, 4);
    const others = allItems.filter((c) => c.id !== item.id && c.category !== item.category);
    return [...sameCat, ...others].slice(0, 4);
  }, [allItems, item]);

  const categoryLabel = item ? localizedFeaturedCategory(item.category, locale) : '';
  const title = locCopy?.title ?? '';
  const subtitle = locCopy?.subtitle ?? '';
  const resolvedCover = item?.coverImage ? productMediaUrl(item.coverImage) : undefined;
  const rawPoster = item?.sample?.poster || item?.coverImage;
  const poster = rawPoster ? productMediaUrl(rawPoster) : undefined;
  const activeDims = item && mediaDims?.id === item.id ? mediaDims : null;
  const declaredPortraitVideo = Boolean(
    item?.sample?.video && (item.aspectRatio === '9:16' || item.aspectRatio === '3:4'),
  );
  const isPortraitStage = activeDims
    ? activeDims.h > activeDims.w * 1.05
    : declaredPortraitVideo;
  const isNarrowMedia = activeDims
    ? activeDims.w / activeDims.h < 1.5
    : Boolean(item?.sample?.video && (item.aspectRatio === '9:16' || item.aspectRatio === '3:4' || item.aspectRatio === '1:1' || item.aspectRatio === '4:3'));

  const modeLabel =
    mode === 'canvas'
      ? t.featuredWall.canvas
      : mode === 'reference'
        ? t.featuredWall.blueprint
        : t.featuredWall.aiRemix;

  const handleCopyPrompt = async () => {
    if (!resolvedPrompt) return;
    try {
      await navigator.clipboard.writeText(resolvedPrompt);
      setCopiedPrompt(true);
      pushToast(zh ? '已复制参考提示词' : 'Prompt copied', 'success');
      window.clearTimeout(promptTimerRef.current);
      promptTimerRef.current = window.setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      pushToast(zh ? '复制失败，请手动选中复制' : 'Failed to copy prompt', 'error');
    }
  };

  const handleShare = async () => {
    if (!item) return;
    try {
      const shareUrl = new URL(featuredHref, window.location.origin);
      shareUrl.searchParams.set('template', item.id);
      await navigator.clipboard.writeText(shareUrl.href);
      setCopiedShare(true);
      pushToast(zh ? '已复制模板链接' : 'Template link copied', 'success');
      window.clearTimeout(shareTimerRef.current);
      shareTimerRef.current = window.setTimeout(() => setCopiedShare(false), 1800);
    } catch {
      pushToast(zh ? '复制链接失败' : 'Failed to copy link', 'error');
    }
  };

  const isMultiEpisode = Boolean(
    item?.episodesLabel &&
    !/^(单集|第[一1][集话章])$/.test(item.episodesLabel.trim()) &&
    /连载|合集|全集|季|\d+\s*[-–~]\s*\d+\s*[集话章]|共\s*\d+\s*[集话章]|EP0?1\s*[-–/]/i.test(item.episodesLabel),
  );
  const metric4Label = item?.durationLabel
    ? (zh ? '参考时长' : 'Duration')
    : item?.episodesLabel
      ? (zh ? '集数说明' : 'Episodes')
      : (zh ? '参考时长' : 'Duration');
  const metric4Value = item?.durationLabel || item?.episodesLabel || (zh ? '约 15 秒' : '~15s');
  const showWorkflowNodes = shouldShowWorkflowNodes(previewNodes.length);

  return (
    <>
      <LazyStyle id="otv-template-detail-modal" css={templateDetailModalCss} />
      <Modal
        open={Boolean(item)}
        title={<span className="otv-tpl-breadcrumb-current" title={title}>{title}</span>}
        labels={{ close: t.app.close }}
        footer={null}
        className="otv-od-modal-flex otv-tpl-dialog"
        onOpenChange={(open) => {
          if (!open) handleDismiss();
        }}
      >
        {item && (
          <div className="otv-tpl-dialog-shell" data-testid="template-detail-dialog">
            <div ref={bodyRef} className="otv-tpl-dialog-body">
            <div className="otv-tpl-layout">
              <div className="otv-tpl-main">
                <div
                  ref={stageRef}
                  className="otv-tpl-media-stage"
                  data-portrait={isPortraitStage ? 'true' : 'false'}
                  style={{ background: item.posterGradient }}
                >
                  {item.sample?.video ? (
                    <DetailVideoPlayer
                      key={item.id}
                      video={item.sample.video}
                      poster={poster}
                      showBackdrop={isNarrowMedia}
                      sourceUrl={item.sourceUrl}
                      title={title}
                      zh={zh}
                      stageRef={stageRef}
                      onMediaDimensions={(w, h) => setMediaDims({ id: item.id, w, h })}
                      onError={() => setFailedVideoKey(`${item.id}:${item.sample?.video ?? ''}`)}
                    />
                  ) : resolvedCover && failedCoverSrc !== resolvedCover ? (
                    <>
                      {isNarrowMedia && (
                        <img src={resolvedCover} alt="" aria-hidden="true" className="otv-tpl-media-blur" />
                      )}
                      <img
                        ref={coverImgRef}
                        src={resolvedCover}
                        alt={title}
                        className={isNarrowMedia ? 'otv-tpl-media-cover otv-tpl-media-cover-contain' : 'otv-tpl-media-cover'}
                        style={isNarrowMedia ? undefined : { objectPosition: item.coverPosition }}
                        onLoad={(e) => {
                          const img = e.currentTarget;
                          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                            setMediaDims({ id: item.id, w: img.naturalWidth, h: img.naturalHeight });
                          }
                        }}
                        onError={() => setFailedCoverSrc(resolvedCover)}
                      />
                    </>
                  ) : (
                    <span className="otv-tpl-media-fallback">{title}</span>
                  )}

                  {(!item.sample?.video || failedVideoKey === `${item.id}:${item.sample.video}`) && item.episodesLabel && (
                    <span className="otv-tpl-media-tag">
                      {item.episodesLabel}
                    </span>
                  )}
                </div>
              </div>

              <div className="otv-tpl-inspector-slot">
                <aside className="otv-tpl-inspector">
                  <div className="otv-tpl-inspector-scroll">
                    <div className="otv-tpl-pills">
                      <span className="otv-tpl-pill otv-tpl-pill-mode" data-mode={mode}>
                        <span className="otv-tpl-dot" aria-hidden="true" />
                        {modeLabel}
                      </span>
                      {categoryLabel && <span className="otv-tpl-pill">{categoryLabel}</span>}
                      <span className="otv-tpl-pill">{item.aspectRatio}</span>
                    </div>

                    <h2 className="otv-tpl-title" id="otv-tpl-dialog-title">{title}</h2>
                    {subtitle && <p className="otv-tpl-desc" title={subtitle}>{subtitle}</p>}

                    <div className="otv-tpl-metrics">
                      {hasWorkflow && (
                        <div className="otv-tpl-metric">
                          <span className="otv-tpl-metric-label">{zh ? '工作流节点' : 'Workflow Nodes'}</span>
                          <strong className="otv-tpl-metric-val">
                            {`${item.nodeCount} ${zh ? '个节点' : 'nodes'}`}
                          </strong>
                        </div>
                      )}
                      <div className="otv-tpl-metric">
                        <span className="otv-tpl-metric-label">{zh ? '预估单次成本' : 'Est. Cost'}</span>
                        <strong className="otv-tpl-metric-val">{item.estCost || '~$0.25'}</strong>
                      </div>
                      <div className="otv-tpl-metric">
                        <span className="otv-tpl-metric-label">{metric4Label}</span>
                        <strong className="otv-tpl-metric-val" title={metric4Value}>{metric4Value}</strong>
                      </div>
                    </div>

                    {resolvedModels.length > 0 && (() => {
                      const MAX_VISIBLE_MODELS = 4;
                      const hiddenCount = resolvedModels.length - MAX_VISIBLE_MODELS;
                      const visibleModels = modelsExpanded || hiddenCount <= 0
                        ? resolvedModels
                        : resolvedModels.slice(0, MAX_VISIBLE_MODELS);
                      return (
                        <div className="otv-tpl-section">
                          <span className="otv-tpl-section-label">{zh ? '使用模型' : 'Models'}</span>
                          <div className="otv-tpl-chips">
                            {visibleModels.map((model) => (
                              <span key={model} className="otv-tpl-chip">{model}</span>
                            ))}
                            {hiddenCount > 0 && (
                              <Button
                                type="button"
                                variant="plain"
                                className="otv-tpl-chip otv-tpl-chip-toggle"
                                aria-expanded={modelsExpanded}
                                onClick={() => setModelsExpanded((prev) => !prev)}
                              >
                                {modelsExpanded ? (zh ? '收起' : 'Less') : `+${hiddenCount}`}
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="otv-tpl-actions">
                    <div className="otv-tpl-actions-row">
                      <Button
                        type="button"
                        variant="primary"
                        size="lg"
                        className="otv-tpl-cta-primary"
                        data-testid="use-preview-template"
                        disabled={busy}
                        loading={openingCaseId === item.id}
                        onClick={() => {
                          closingViaActionRef.current = true;
                          onClose();
                          onRemix(item);
                        }}
                      >
                        {mode === 'canvas' ? t.featuredWall.copyProject : t.featuredWall.remixTemplate}
                      </Button>

                      {onPreviewCanvas && canPreviewCanvas && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="lg"
                          data-testid="preview-template-canvas"
                          disabled={busy}
                          onClick={() => {
                            closingViaActionRef.current = true;
                            onClose();
                            onPreviewCanvas(item);
                          }}
                        >
                          <RiEyeLine size={16} aria-hidden="true" />
                          {t.featuredWall.previewCanvas}
                        </Button>
                      )}

                      {!canOpenCanvas && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="md"
                          aria-label={copiedPrompt ? t.featuredWall.promptCopied : t.featuredWall.copyPrompt}
                          title={copiedPrompt ? t.featuredWall.promptCopied : t.featuredWall.copyPrompt}
                          data-icon-tooltip={copiedPrompt ? t.featuredWall.promptCopied : t.featuredWall.copyPrompt}
                          icon={copiedPrompt ? <RiCheckLine size={16} /> : <RiFileCopyLine size={16} />}
                          onClick={() => void handleCopyPrompt()}
                        />
                      )}

                      {item.sourceUrl && (
                        <a
                          className={`${buttonClasses('secondary', buttonIconSizes.md)} otv-tpl-icon-link`}
                          href={item.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={isMultiEpisode ? t.featuredWall.viewFullSeries : t.featuredWall.openSource}
                          aria-label={isMultiEpisode ? t.featuredWall.viewFullSeries : t.featuredWall.openSource}
                          data-icon-tooltip={isMultiEpisode ? t.featuredWall.viewFullSeries : t.featuredWall.openSource}
                          data-testid="template-source-link"
                        >
                          <RiExternalLinkLine size={16} aria-hidden="true" />
                        </a>
                      )}

                      <Button
                        type="button"
                        variant="secondary"
                        size="lg"
                        aria-label={t.featuredWall.shareTemplate}
                        title={copiedShare ? t.featuredWall.linkCopied : t.featuredWall.copyTemplateLink}
                        data-icon-tooltip={copiedShare ? t.featuredWall.linkCopied : t.featuredWall.copyTemplateLink}
                        icon={copiedShare ? <RiCheckLine size={16} /> : <RiShareLine size={16} />}
                        onClick={() => void handleShare()}
                      />
                    </div>

                    {item.sourceUrl && isMultiEpisode && (
                      <a
                        className="otv-tpl-series-link"
                        href={item.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span>{`${t.featuredWall.viewFullSeries} (${locCopy?.episodesLabel || item.episodesLabel})`}</span>
                        <RiExternalLinkLine size={12} aria-hidden="true" />
                      </a>
                    )}

                    {isMultiEpisode && (
                      <p className="otv-tpl-footnote">
                        {t.featuredWall.serializedNote}
                      </p>
                    )}
                  </div>
                </aside>
              </div>
            </div>

            <div className="otv-tpl-tabs-block">
              <div className="otv-tpl-tabs" role="tablist" aria-label={zh ? '模板详情切换' : 'Template details'}>
                <Button
                  type="button"
                  variant="plain"
                  role="tab"
                  aria-selected={activeTab === 'primary'}
                  className={`otv-tpl-tab ${activeTab === 'primary' ? 'active' : ''}`}
                  onClick={() => setActiveTab('primary')}
                >
                  {showWorkflowNodes
                    ? t.featuredWall.workflowNodes(item.nodeCount)
                    : t.featuredWall.shotBeats}
                </Button>
                <Button
                  type="button"
                  variant="plain"
                  role="tab"
                  aria-selected={activeTab === 'prompt'}
                  className={`otv-tpl-tab ${activeTab === 'prompt' ? 'active' : ''}`}
                  onClick={() => setActiveTab('prompt')}
                >
                  {t.featuredWall.referencePrompt}
                </Button>
              </div>

              <div className="otv-tpl-tab-panel" role="tabpanel">
                {activeTab === 'primary' ? (
                  showWorkflowNodes ? (
                    <div className="otv-tpl-workflow-wrap">
                      <div className="otv-tpl-node-grid">
                        {previewNodes.map((node, idx) => {
                          const data = node.data as { label?: string; nodeType?: string; model?: string } | undefined;
                          const typeTag = formatNodeTypeTag(data?.nodeType || node.type || 'node', zh);
                          const nodeLabel = sanitizeTemplateNodeLabel(data?.label, typeTag, idx, zh);
                          const nodeModel = data?.model ? formatModelLabel(data.model, liveModels) : undefined;
                          return (
                            <div key={node.id || idx} className="otv-tpl-node-card">
                              <span className="otv-tpl-node-type">{typeTag}</span>
                              <strong className="otv-tpl-node-label" title={nodeLabel}>{nodeLabel}</strong>
                              {nodeModel && (
                                <span className="otv-tpl-node-model" title={nodeModel}>{nodeModel}</span>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {allPreviewNodes.length > 10 && !showAllNodes && (
                        <div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => setShowAllNodes(true)}
                          >
                            {t.featuredWall.showAllNodes(allPreviewNodes.length)}
                          </Button>
                        </div>
                      )}

                      {item.nodeCount > previewNodes.length && (
                        <p className="otv-tpl-workflow-note" style={{ marginBottom: 0 }}>
                          {t.featuredWall.showingNodesSummary(previewNodes.length, item.nodeCount)}
                        </p>
                      )}

                      {onPreviewCanvas && canPreviewCanvas && (
                        <div>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            data-testid="preview-template-canvas-inline"
                            onClick={() => {
                              closingViaActionRef.current = true;
                              onClose();
                              onPreviewCanvas(item);
                            }}
                          >
                            <RiEyeLine size={14} aria-hidden="true" />
                            {t.featuredWall.inspectFullCanvas}
                            <RiArrowRightLine size={13} aria-hidden="true" />
                          </Button>
                        </div>
                      )}

                      <p className="otv-tpl-workflow-note">
                        {t.featuredWall.noAutoChargeNote}
                      </p>
                    </div>
                  ) : (
                    <div className="otv-tpl-workflow-wrap">
                      <div className="otv-tpl-beats-grid">
                        {resolvedBeats.map((beat, idx) => (
                          <div key={`${beat.title}-${idx}`} className="otv-tpl-beat-card">
                            <div className="otv-tpl-beat-head">
                              <span className="otv-tpl-beat-index">{String(idx + 1).padStart(2, '0')}</span>
                              {beat.time && <span className="otv-tpl-beat-time">{beat.time}</span>}
                            </div>
                            <strong className="otv-tpl-beat-title">{beat.title}</strong>
                            <p className="otv-tpl-beat-desc">{beat.description}</p>
                          </div>
                        ))}
                      </div>
                      {mode === 'reference' && item.nodeCount > 0 && (
                        <p className="otv-tpl-workflow-note">
                          {!cloudEnabled('CanvasDirector')
                            ? (zh
                              ? `参考画布原含 ${item.nodeCount} 个节点，点击「一键做同款」将创建项目并把参考提示词带入左侧 SuperAgent。`
                              : `Reference blueprint spans ${item.nodeCount} nodes. Remix creates a project and loads the reference prompt into Super Agent.`)
                            : (zh
                              ? `参考画布原含 ${item.nodeCount} 个节点，点击「一键做同款」将创建项目并把参考提示词写入 AI 导演台。`
                              : `Reference blueprint spans ${item.nodeCount} nodes. Remix creates a project with the reference prompt loaded into the AI Director node.`)}
                        </p>
                      )}
                    </div>
                  )
                ) : (
                  <div className="otv-tpl-prompt-box">
                    <pre className="otv-tpl-prompt-text">{resolvedPrompt}</pre>
                    <div className="otv-tpl-prompt-actions">
                      <Button type="button" variant="secondary" size="sm" onClick={() => void handleCopyPrompt()}>
                        {copiedPrompt ? <RiCheckLine size={13} aria-hidden="true" /> : <RiFileCopyLine size={13} aria-hidden="true" />}
                        {copiedPrompt ? t.featuredWall.copied : t.featuredWall.copyPrompt}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {relatedItems.length > 0 && (
              <section className="otv-tpl-related">
                <div className="otv-tpl-related-head">
                  <h3>{t.featuredWall.relatedTemplates}</h3>
                  {categoryLabel && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        onSelectCategory(item.category);
                        onClose();
                      }}
                    >
                      {t.featuredWall.allInCategory(categoryLabel)}
                      <RiArrowRightLine size={13} aria-hidden="true" />
                    </Button>
                  )}
                </div>
                <div className="otv-tpl-related-grid">
                  {relatedItems.map((rel) => {
                    const relCopy = resolveFeaturedCaseCopy(rel, locale);
                    const relTitle = relCopy.title;
                    const relMode = resolveTemplateMode(rel);
                    const relMeta =
                      relMode === 'canvas'
                        ? `${rel.nodeCount} ${t.featuredWall.nodes} · ${t.featuredWall.canvas}`
                        : relMode === 'reference'
                          ? `${rel.nodeCount} ${t.featuredWall.nodes} · ${t.featuredWall.blueprint}`
                          : `${rel.aspectRatio}${relCopy.durationLabel ? ` · ${relCopy.durationLabel}` : ''} · ${t.featuredWall.aiRemix}`;
                    return (
                      <Button
                        key={rel.id}
                        type="button"
                        variant="plain"
                        className="otv-tpl-related-card"
                        onClick={() => onSelect(rel)}
                      >
                        <div className="otv-tpl-related-cover" style={{ background: rel.posterGradient }}>
                          {rel.coverImage ? (
                            <TemplateCoverImage
                              src={rel.coverImage}
                              objectPosition={rel.coverPosition}
                              fallback={<span className="otv-tpl-related-fallback">{relTitle}</span>}
                            />
                          ) : (
                            <span className="otv-tpl-related-fallback">{relTitle}</span>
                          )}
                        </div>
                        <strong className="otv-tpl-related-title" title={relTitle}>{relTitle}</strong>
                        <span className="otv-tpl-related-meta">{relMeta}</span>
                      </Button>
                    );
                  })}
                </div>
              </section>
            )}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
