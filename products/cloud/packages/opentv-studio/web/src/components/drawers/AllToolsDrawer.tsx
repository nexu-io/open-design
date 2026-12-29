import React, { useEffect, useMemo, useState } from 'react';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiCodeSSlashLine from 'open-design-ui/icons/code-s-slash-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiFilmAiLine from 'open-design-ui/icons/film-ai-line';
import RiMovieAiLine from 'open-design-ui/icons/movie-ai-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import RiTimelineView from 'open-design-ui/icons/timeline-view';
import RiVidiconLine from 'open-design-ui/icons/vidicon-line';
import { ComicIcon, DirectorChairIcon, VideoStitchIcon } from '@/components/common/ToolIcons';
import { GenerationModeIcon } from '../canvas/GenerationModeIcon';
import { Badge } from 'open-design-ui/badge';
import { Button } from 'open-design-ui/button';
import { Divider } from 'open-design-ui/divider';
import { Input } from 'open-design-ui/input';
import { useNavigate } from 'react-router';
import type { WorkflowTemplate } from '@shared/types';
import { cloudEnabled, isCloud } from '@/api/cloud';
import { productMediaUrl } from '@/api/transport';
import { buildWorkspacePath } from '@/router/paths';
import { hasUnsavedChanges } from '@/store/canvasSaves';
import { confirmCanvasLeave, isCloudWorkspaceReadOnly, useAppStore } from '@/store/useAppStore';
import { trackUiClick } from '@/tracking/tracert';
import { markCanvasPendingTemplateLayout } from '../canvas/useTemplateAutoLayout';
import { resolveMultiCanvasUiState } from '../chrome/multiCanvasPolicy';
import { FloatingDrawerShell } from './FloatingDrawerShell';

interface ToolItem {
  id: string;
  title: string;
  desc: string;
  icon: React.ReactNode;
  keywords: string;
  onClick: () => void;
}

interface ToolSection {
  id: string;
  title: string;
  items: ToolItem[];
}

function resolveTemplateCover(tpl: WorkflowTemplate): string {
  if (tpl.coverImageUrl) return productMediaUrl(tpl.coverImageUrl);
  const hay = `${tpl.id} ${tpl.name} ${tpl.category}`.toLowerCase();
  if (hay.includes('changan') || hay.includes('comic') || hay.includes('漫剧')) {
    return productMediaUrl('/covers/cyber-changan.jpg');
  }
  if (hay.includes('lipsync') || hay.includes('口型') || hay.includes('digital')) {
    return productMediaUrl('/covers/digital-lipsync.jpg');
  }
  if (hay.includes('mecha') || hay.includes('sci') || hay.includes('机甲')) {
    return productMediaUrl('/covers/mecha-wasteland.jpg');
  }
  if (hay.includes('midnight') || hay.includes('call') || hay.includes('午夜')) {
    return productMediaUrl('/covers/midnight-call.jpg');
  }
  if (hay.includes('twist') || hay.includes('revenge') || hay.includes('反转')) {
    return productMediaUrl('/covers/twist-revenge.jpg');
  }
  if (hay.includes('xianxia') || hay.includes('sword') || hay.includes('仙侠')) {
    return productMediaUrl('/covers/xianxia-sword.jpg');
  }
  if (hay.includes('3d') || hay.includes('stage') || hay.includes('ab')) {
    return productMediaUrl('/covers/ab-compare.jpg');
  }
  return productMediaUrl('/covers/neon-rain.jpg');
}

export const AllToolsDrawer: React.FC = () => {
  const navigate = useNavigate();
  const locale = useAppStore((s) => s.locale);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const workspaceReadOnly = isCloudWorkspaceReadOnly(accountStatus);
  const viewMode = useAppStore((s) => s.viewMode);
  const drawerPinned = useAppStore((s) => s.drawerPinned);
  const templates = useAppStore((s) => s.templates);
  const refreshTemplates = useAppStore((s) => s.refreshTemplates);
  const createCanvasFromTemplate = useAppStore((s) => s.createCanvasFromTemplate);
  const createProjectFromTemplate = useAppStore((s) => s.createProjectFromTemplate);
  const deleteTemplate = useAppStore((s) => s.deleteTemplate);
  const addNode = useAppStore((s) => s.addNode);
  const connectNodes = useAppStore((s) => s.connectNodes);
  const getActiveCanvas = useAppStore((s) => s.getActiveCanvas);
  const setActiveDrawer = useAppStore((s) => s.setActiveDrawer);
  const openModal = useAppStore((s) => s.openModal);
  const openDirector3D = useAppStore((s) => s.openDirector3D);
  const openVideoEditor = useAppStore((s) => s.openVideoEditor);
  const pushToast = useAppStore((s) => s.pushToast);

  const [query, setQuery] = useState('');
  const isZh = locale === 'zh-CN';

  useEffect(() => {
    void refreshTemplates();
  }, [refreshTemplates]);

  const closeIfFloating = () => {
    if (!drawerPinned) {
      setActiveDrawer(null);
    }
  };

  const wireAndOpenVideoEditor = () => {
    const canvas = getActiveCanvas();
    const existingVideos = (canvas?.nodes ?? []).filter((n) => n.type === 'video');
    const existingAudios = (canvas?.nodes ?? []).filter((n) => n.type === 'audio');
    const editor = addNode('editor', {
      data: { label: isZh ? '多轨剪辑工作台' : 'Multi-Track Video Editor', aspectRatio: '9:16' },
    });
    if (editor) {
      for (const v of existingVideos) connectNodes(v.id, editor.id);
      for (const a of existingAudios) connectNodes(a.id, editor.id);
      openVideoEditor(editor.id);
      closeIfFloating();
    }
  };

  const spawnUpscale = () => {
    const pid = useAppStore.getState().activeProjectId;
    trackUiClick('canvas_create', 'add_preset_chain', { option_value: 'upscale', trigger: 'all_tools', ...(pid ? { work_id: pid } : {}) });
    addNode('image', {
      data: {
        label: isZh ? '高清放大 (Image Upscaler)' : 'HD Upscale',
        model: 'atlascloud/image-upscaler',
        providerId: 'atlascloud',
        mode: 'upscale',
        outscale: 2,
        prompt: 'upscale, ultra sharp details, restore crisp facial features and lighting',
      },
    });
    pushToast(isZh ? '已创建高清放大节点' : 'Created HD Upscale node', 'success');
    closeIfFloating();
  };

  const spawnFirstLastVideo = () => {
    const pid = useAppStore.getState().activeProjectId;
    trackUiClick('canvas_create', 'add_preset_chain', { option_value: 'first_last_video', trigger: 'all_tools', ...(pid ? { work_id: pid } : {}) });
    const first = addNode('image', {
      position: { x: 140, y: 120 },
      data: { label: isZh ? '首帧关键画' : 'First Frame', aspectRatio: '9:16' },
    });
    const last = addNode('image', {
      position: { x: 140, y: 390 },
      data: { label: isZh ? '尾帧关键画' : 'Last Frame', aspectRatio: '9:16' },
    });
    const vid = addNode('video', {
      position: { x: 500, y: 240 },
      data: {
        label: isZh ? '首尾帧过渡视频' : 'First-Last Frame Video',
        mode: 'first-last-frame',
        model: 'black-forest-labs/flux-3/first-last-frame-to-video',
        durationSec: 5,
        aspectRatio: '9:16',
      },
    });
    if (first && vid) connectNodes(first.id, vid.id);
    if (last && vid) connectNodes(last.id, vid.id);
    pushToast(isZh ? '已搭建首尾帧生视频工作流' : 'Created first/last-frame video workflow', 'success');
    closeIfFloating();
  };

  const spawnLipSync = () => {
    const pid = useAppStore.getState().activeProjectId;
    trackUiClick('canvas_create', 'add_preset_chain', { option_value: 'lipsync', trigger: 'all_tools', ...(pid ? { work_id: pid } : {}) });
    const vidSrc = addNode('video', {
      position: { x: 140, y: 120 },
      data: {
        label: isZh ? '人物说话原视频' : 'Source Video',
        model: 'minimax/h3-developer/image-to-video',
        aspectRatio: '9:16',
      },
    });
    const audioSrc = addNode('audio', {
      position: { x: 140, y: 380 },
      data: {
        label: isZh ? '角色对白配音' : 'Dialogue TTS',
        mode: 'text-to-speech',
        audioTrackKind: 'voiceover',
        prompt: isZh ? '三年前的雨夜，真相就在这张记忆芯片里。' : 'The truth was hidden inside this chip.',
      },
    });
    const syncNode = addNode('video', {
      position: { x: 510, y: 240 },
      data: {
        label: isZh ? 'VEED 唇形同步' : 'VEED Lip-Sync',
        model: 'veed/lipsync',
        mode: 'lipsync',
        aspectRatio: '9:16',
      },
    });
    if (vidSrc && syncNode) connectNodes(vidSrc.id, syncNode.id);
    if (audioSrc && syncNode) connectNodes(audioSrc.id, syncNode.id);
    pushToast(isZh ? '已搭建唇形同步（对口型）工作流' : 'Created Lip-Sync workflow', 'success');
    closeIfFloating();
  };

  const spawnVideoExtend = () => {
    const pid = useAppStore.getState().activeProjectId;
    trackUiClick('canvas_create', 'add_preset_chain', { option_value: 'video_extend', trigger: 'all_tools', ...(pid ? { work_id: pid } : {}) });
    addNode('video', {
      data: {
        label: isZh ? '视频续写' : 'Video Extend',
        mode: 'video-extend',
        durationSec: 5,
        prompt: isZh ? '镜头继续平滑前推，延续人物动作与雨夜氛围' : 'Continue camera and character motion seamlessly',
      },
    });
    pushToast(isZh ? '已创建视频续写节点' : 'Created Video Extend node', 'success');
    closeIfFloating();
  };

  const wireStitcher = () => {
    const canvas = getActiveCanvas();
    const existingVideos = (canvas?.nodes ?? []).filter((n) => n.type === 'video');
    const existingAudios = (canvas?.nodes ?? []).filter((n) => n.type === 'audio');
    const editor = addNode('editor', {
      data: { label: isZh ? '视频拼接导出' : 'Video Stitcher', aspectRatio: '9:16' },
    });
    if (editor) {
      for (const v of existingVideos) connectNodes(v.id, editor.id);
      for (const a of existingAudios) connectNodes(a.id, editor.id);
    }
    pushToast(
      isZh
        ? `已创建剪辑器并自动关联 ${existingVideos.length} 个视频 + ${existingAudios.length} 个音频`
        : `Wired ${existingVideos.length} video + ${existingAudios.length} audio nodes`,
      'success',
    );
    closeIfFloating();
  };

  const openNewDirector3D = () => {
    const node = addNode('stage3d', {
      data: { label: isZh ? '3D 导演台' : '3D Director Stage' },
    });
    if (node) {
      openDirector3D(node.id);
      closeIfFloating();
    }
  };

  const spawnStage3DV2VPipeline = () => {
    const stage = addNode('stage3d', {
      position: { x: 140, y: 180 },
      data: {
        label: isZh ? '3D 运镜白模' : '3D Blockout Stage',
      },
    });
    const vid = addNode('video', {
      position: { x: 520, y: 180 },
      data: {
        label: isZh ? '3D 白模重绘视频' : '3D Blockout V2V',
        mode: 'image-to-video',
        model: 'minimax/h3-developer/image-to-video',
        durationSec: 5,
        prompt: isZh
          ? '保持 3D 白模空间透视与人物站位构图，渲染为电影级写实光影画面，镜头平稳推进'
          : 'Preserve 3D spatial blocking and camera perspective, render into photorealistic cinema footage',
      },
    });
    if (stage && vid) connectNodes(stage.id, vid.id);
    pushToast(
      isZh ? '已搭建 3D 运镜白模 → 视频重绘工作流' : 'Created 3D Blockout -> V2V pipeline',
      'success',
    );
    closeIfFloating();
  };

  const spawnBatchStoryboard = () => {
    const txt = addNode('text', {
      position: { x: 120, y: 180 },
      data: {
        label: isZh ? '故事灵感' : 'Story Premise',
        prompt: isZh
          ? '都市雨夜悬疑短剧：黑色风衣侦探在霓虹巷口发现失踪三年的神秘全息怀表，眼神瞬间震惊。'
          : 'Neon rain detective discovers a missing holographic pocket watch in a dark alley.',
      },
    });
    const dir = addNode('director', {
      position: { x: 470, y: 180 },
      data: {
        label: isZh ? 'AI 分镜导演台' : 'AI Storyboard Director',
        model: 'deepseek-v4.1-flash',
        autoCreateWorkflow: true,
      },
    });
    if (txt && dir) connectNodes(txt.id, dir.id);
    pushToast(isZh ? '已创建分镜批量生成工作流，点击导演台即可拆解' : 'Created batch storyboard workflow', 'success');
    closeIfFloating();
  };

  const spawnDramaPipeline = (kind: 'short' | 'comic') => {
    const isComic = kind === 'comic';
    const text = addNode('text', {
      position: { x: 80, y: 180 },
      data: {
        label: isComic ? (isZh ? '漫剧世界观与角色' : 'Comic Bible') : isZh ? '短剧剧本大纲' : 'Short Drama Premise',
        prompt: isComic
          ? '国风赛博长安漫剧：朱雀大街上空全息灯笼矩阵闪烁，玄墨唐装剑客沈清立于飞檐之上，机械左臂泛起青铜光纹。'
          : '9:16 竖屏悬疑短剧《霓虹雨夜》：侦探林夜在雨夜霓虹街头截获神秘档案，黑客少女苏晚从全息屏幕现身警告。',
        aspectRatio: '9:16',
      },
    });
    const img1 = addNode('image', {
      position: { x: 420, y: 80 },
      data: {
        label: isComic ? (isZh ? '漫剧分镜 1 · 飞檐现身' : 'Comic Panel 1') : isZh ? '分镜 1 · 雨夜回眸' : 'Shot 1 Keyframe',
        model: isComic ? 'openai/gpt-image-2.5-flare/text-to-image' : 'google/nano-banana-3/text-to-image',
        aspectRatio: '9:16',
        prompt: isComic
          ? '赛博长安夜色，玄墨唐装剑客立于飞檐，左臂墨金机械义体青铜发光，国风赛博漫剧画风，9:16'
          : '雨夜霓虹街头，黑风衣侦探撑伞回头，湿润路面反射青蓝琥珀霓虹，35mm电影质感，9:16',
      },
    });
    const vid1 = addNode('video', {
      position: { x: 760, y: 80 },
      data: {
        label: isZh ? (isCloud() ? '动态片段 1' : '动态片段 1 (H3 $0.015/s)') : 'Motion Clip 1',
        model: 'minimax/h3-developer/image-to-video',
        mode: 'image-to-video',
        durationSec: 5,
        aspectRatio: '9:16',
        prompt: '缓慢推近镜头，雨丝与衣袂随风微动，眼神锐利凝视镜头',
      },
    });
    const audio1 = addNode('audio', {
      position: { x: 760, y: 360 },
      data: {
        label: isZh ? '旁白配音 1' : 'Narration TTS 1',
        mode: 'text-to-speech',
        audioTrackKind: 'voiceover',
        prompt: isComic
          ? '朱雀大街的霓虹从未熄灭，而这一次，机械剑客回来了。'
          : '三年前那场雨夜，消失的不是一个人，而是整座城市的记忆。',
      },
    });
    const editor = addNode('editor', {
      position: { x: 1110, y: 200 },
      data: {
        label: isComic ? (isZh ? '漫剧成片合成' : 'Comic Final Stitch') : isZh ? '短剧成片合成' : 'Drama Final Stitch',
        aspectRatio: '9:16',
      },
    });

    if (text && img1) connectNodes(text.id, img1.id);
    if (img1 && vid1) connectNodes(img1.id, vid1.id);
    if (text && audio1) connectNodes(text.id, audio1.id);
    if (vid1 && editor) connectNodes(vid1.id, editor.id);
    if (audio1 && editor) connectNodes(audio1.id, editor.id);

    pushToast(
      isComic
        ? isZh
          ? '已生成国风赛博漫剧一键成片工作流'
          : 'Scaffolded Motion Comic pipeline'
        : isZh
          ? '已生成 9:16 短剧一键成片工作流'
          : 'Scaffolded Short Drama pipeline',
      'success',
    );
    closeIfFloating();
  };

  const sections: ToolSection[] = [
    {
      id: 'editing-enhance',
      title: isZh ? '剪辑与视频增强' : 'Editing & Video Enhancement',
      items: [
        {
          id: 'multi-track-editor',
          title: isZh ? '多轨剪辑工作台' : 'Multi-Track NLE Studio',
          desc: isZh
            ? '自动汇总画布视频/音频并打开时间线多轨剪辑与字幕工作台'
            : 'Wire canvas clips/audio into an editor and open the NLE workbench',
          icon: <RiTimelineView size={16} aria-hidden="true" />,
          keywords: 'editor timeline nle subtitle 多轨 剪辑 工作台',
          onClick: wireAndOpenVideoEditor,
        },
        {
          id: 'upscale',
          title: isZh ? '高清放大' : 'HD Upscale',
          desc: isCloud()
            ? isZh
              ? '图片/视频画质超分重构'
              : 'Image & video upscaling'
            : isZh
              ? '图片/视频画质超分重构 ($0.01)'
              : 'Image & video upscaling ($0.01)',
          icon: <GenerationModeIcon mode="upscale" size={16} />,
          keywords: 'upscale hd 超分 放大',
          onClick: spawnUpscale,
        },
        {
          id: 'flf',
          title: isZh ? '首尾帧过渡' : 'First & Last Frame',
          desc: isZh ? '连接首尾帧图片生成丝滑转场 (FLUX 3)' : 'Interpolate start & end keyframes',
          icon: <GenerationModeIcon mode="first-last-frame" size={16} />,
          keywords: 'first last frame transition 首尾帧 过渡',
          onClick: spawnFirstLastVideo,
        },
        {
          id: 'extend',
          title: isZh ? '视频续写' : 'Video Extend',
          desc: isCloud()
            ? isZh
              ? '延续镜头动作与景别扩展时长'
              : 'Extend shot motion and duration seamlessly'
            : isZh
              ? '延续镜头动作与景别扩展时长 (HappyWan)'
              : 'Extend shot seamlessly ($0.045/s)',
          icon: <GenerationModeIcon mode="video-extend" size={16} />,
          keywords: 'extend video continue happywan 续写 延长 视频 原片',
          onClick: spawnVideoExtend,
        },
        {
          id: 'lipsync',
          title: isZh ? '口型同步 (Lip-Sync)' : 'Lip-Sync Dialogue',
          desc: isCloud()
            ? isZh
              ? '人物视频 + 配音音轨精准对口型'
              : 'Sync mouth motion to speech audio'
            : isZh
              ? '人物视频 + 配音音轨精准对口型 ($0.013)'
              : 'Sync mouth motion to speech ($0.013)',
          icon: <GenerationModeIcon mode="lipsync" size={16} />,
          keywords: 'lipsync veed 口型 对口型 配音',
          onClick: spawnLipSync,
        },
        {
          id: 'stitch',
          title: isZh ? '视频快速拼接' : 'Quick Video Stitch',
          desc: isZh ? '将画布中的视频和音轨合成为成片' : 'Combine canvas clips and audio into one video',
          icon: <VideoStitchIcon size={16} />,
          keywords: 'stitch ffmpeg concat 拼接 合成',
          onClick: wireStitcher,
        },
      ],
    },
    ...(cloudEnabled('Sculta3D')
      ? [
          {
            id: '3d-stage',
            title: isZh ? '3D 建模与虚拟片场' : '3D Modeling & Virtual Stage',
            items: [
              {
                id: 'director-3d-workbench',
                title: isZh ? '3D 导演台' : '3D Director Stage',
                desc: isZh
                  ? '新建 3D 片场节点并打开交互式搭景、角色走位与多机位工作台'
                  : 'Create a 3D Stage node and open the interactive 3D director workbench',
                icon: <DirectorChairIcon size={16} />,
                keywords: '3d director stage mannequin blocking 导演台 虚拟片场',
                onClick: openNewDirector3D,
              },
              {
                id: 'sculta-3d',
                title: isZh ? '3D 建模工作室' : '3D Modeling Studio',
                desc: isZh
                  ? '编辑建模代码，导出 GLB 模型和四视图'
                  : 'Edit modeling code and export a GLB model and four views',
                icon: <RiCodeSSlashLine size={16} aria-hidden="true" />,
                keywords: 'sculta 3d rust glb code 参数化 建模',
                onClick: () => {
                  openModal('sculta-3d');
                  closeIfFloating();
                },
              },
              {
                id: 'stage3d-v2v',
                title: isZh ? '3D 运镜白模重绘 (V2V)' : '3D Camera Blockout (V2V)',
                desc: isZh
                  ? '搭建 3D 导演台 → 视频重绘链路，以白模透视与机位直出电影镜头'
                  : 'Wire 3D stage camera blockout into AI video rendering',
                icon: <RiVidiconLine size={16} aria-hidden="true" />,
                keywords: '3d v2v blockout camera 白模 重绘 运镜',
                onClick: spawnStage3DV2VPipeline,
              },
            ],
          },
        ]
      : []),
    {
      id: 'ai-director',
      title: isZh ? 'AI 导演与一键成片' : 'AI Director & One-Click Pipelines',
      items: [
        ...(cloudEnabled('CanvasDirector')
          ? [
              {
                id: 'batch-sb',
                title: isZh ? '分镜批量生成' : 'Batch Storyboard',
                desc: isZh ? '故事输入 -> AI 导演台自动生成多镜工作流' : 'Premise -> AI Director auto-DAG',
                icon: <RiFilmAiLine size={16} aria-hidden="true" />,
                keywords: 'storyboard director batch 分镜 批量 导演',
                onClick: spawnBatchStoryboard,
              },
            ]
          : []),
        {
          id: 'short-drama',
          title: isZh ? '短剧一键成片' : 'One-Click Short Drama',
          desc: isCloud()
            ? isZh
              ? '剧本 -> 9:16 关键帧 -> 动态视频 -> 配音合成'
              : 'Script -> 9:16 keyframes -> motion clips -> voiceover stitch'
            : isZh
              ? '剧本 -> 9:16 关键帧 -> H3 $0.015/s -> 配音合成'
              : '9:16 drama pipeline with 1/10-cost models',
          icon: <RiMovieAiLine size={16} aria-hidden="true" />,
          keywords: 'short drama 9:16 短剧 成片',
          onClick: () => spawnDramaPipeline('short'),
        },
        {
          id: 'comic-drama',
          title: isZh ? '漫剧一键成片' : 'One-Click Motion Comic',
          desc: isZh ? '国风赛博漫剧画风 -> 动效视频 -> TTS 成片' : 'Motion comic panels -> I2V -> TTS -> MP4',
          icon: <ComicIcon size={16} />,
          keywords: 'comic donghua 漫剧 国风 赛博',
          onClick: () => spawnDramaPipeline('comic'),
        },
      ],
    },
  ];

  const trimmedQuery = query.trim().toLowerCase();

  const filteredSections = useMemo(() => {
    if (!trimmedQuery) return sections;
    return sections
      .map((sec) => ({
        ...sec,
        items: sec.items.filter(
          (item) =>
            item.title.toLowerCase().includes(trimmedQuery) ||
            item.desc.toLowerCase().includes(trimmedQuery) ||
            item.keywords.toLowerCase().includes(trimmedQuery),
        ),
      }))
      .filter((sec) => sec.items.length > 0);
  }, [sections, trimmedQuery]);

  const filteredTemplates = useMemo(() => {
    if (!trimmedQuery) return templates;
    return templates.filter(
      (tpl) =>
        tpl.name.toLowerCase().includes(trimmedQuery) ||
        tpl.description.toLowerCase().includes(trimmedQuery) ||
        tpl.tags.some((t) => t.toLowerCase().includes(trimmedQuery)),
    );
  }, [templates, trimmedQuery]);

  return (
    <FloatingDrawerShell
      ariaLabel={isZh ? '全部功能' : 'All Tools'}
      title={isZh ? '全部功能' : 'All Tools'}
      expandable
    >
      <Input
        type="text"
        prefix={<RiSearchLine size={14} className="otv-subtle" aria-hidden="true" />}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={
          cloudEnabled('Sculta3D')
            ? (isZh ? '搜索工具、3D 能力或工作流模板...' : 'Search tools, 3D ops, or templates...')
            : (isZh ? '搜索工具或工作流模板...' : 'Search tools or workflow templates...')
        }
        aria-label={isZh ? '搜索功能' : 'Search tools'}
      />

      {filteredSections.length === 0 && filteredTemplates.length === 0 ? (
        <div className="otv-muted otv-drawer-empty">
          {isZh ? '没有匹配的功能或模板。' : 'No matching tools or templates.'}
        </div>
      ) : (
        <>
          {filteredSections.map((section) => (
            <section key={section.id} className="otv-tool-section">
              <div className="otv-tool-section-head">
                <span className="otv-tool-section-title">{section.title}</span>
              </div>
              <div className="otv-tool-list">
                {section.items.map((tool) => (
                  <Button
                    key={tool.id}
                    type="button"
                    variant="plain"
                    className="otv-menu-node-item"
                    onClick={tool.onClick}
                  >
                    <div className="otv-menu-item-lead">
                      <span className="otv-menu-node-icon">{tool.icon}</span>
                      <div className="otv-menu-item-copy">
                        <span className="otv-menu-item-title">{tool.title}</span>
                        <span className="otv-muted otv-menu-item-desc">{tool.desc}</span>
                      </div>
                    </div>
                    <RiArrowRightSLine size={14} className="otv-tool-row-chevron" aria-hidden="true" />
                  </Button>
                ))}
              </div>
            </section>
          ))}

          {filteredTemplates.length > 0 && (
            <>
              <Divider hairline="subtle" />
              <section className="otv-tool-section">
                <div className="otv-tool-section-head">
                  <span className="otv-tool-section-title">
                    {isZh ? '工作流模板库' : 'Workflow Templates'}
                  </span>
                  <Badge count={filteredTemplates.length} variant="neutral" size="sm" />
                </div>

                <div className="otv-template-grid">
                  {filteredTemplates.map((tpl) => {
                    const coverSrc = resolveTemplateCover(tpl);
                    return (
                      <div key={tpl.id} className="otv-template-card">
                        <div className="otv-template-cover">
                          <img src={coverSrc} alt={tpl.name} loading="lazy" />
                          <div className="otv-template-cover-scrim" />
                          <div className="otv-template-cover-badges">
                            <span className="otv-badge">
                              {tpl.aspectRatio} · {tpl.nodeCount ?? tpl.nodes.length} {isZh ? '节点' : 'nodes'}
                            </span>
                            {!tpl.builtin && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                aria-label={isZh ? '删除自定义模板' : 'Delete template'}
                                title={isZh ? '删除自定义模板' : 'Delete template'}
                                icon={<RiDeleteBinLine size={12} aria-hidden="true" />}
                                onClick={() => void deleteTemplate(tpl.id)}
                              />
                            )}
                          </div>
                        </div>

                        <div className="otv-template-body">
                          <div className="otv-template-title">{tpl.name}</div>
                          <div className="otv-muted otv-template-desc">{tpl.description}</div>
                          <div className="otv-template-actions">
                            <Button
                              type="button"
                              variant="primary"
                              size="xs"
                              disabled={workspaceReadOnly}
                              onClick={async () => {
                                if (workspaceReadOnly) return;
                                const { applyTemplateMode } = resolveMultiCanvasUiState(cloudEnabled('MultiCanvas'), 1);
                                const closeDrawerIfNeeded = () => {
                                  if (
                                    !drawerPinned ||
                                    (tpl.id === 'tpl-comic-changan-16x9' && viewMode === 'canvas')
                                  ) {
                                    setActiveDrawer(null);
                                  }
                                };
                                if (applyTemplateMode === 'new-project') {
                                  if (hasUnsavedChanges() && !(await confirmCanvasLeave())) return;
                                  try {
                                    const createdProject = await createProjectFromTemplate(tpl.id, tpl.name);
                                    if (createdProject?.id) {
                                      const targetCanvasId =
                                        useAppStore.getState().activeCanvasId ??
                                        createdProject.activeCanvasId ??
                                        createdProject.canvases?.[0]?.id;
                                      if (targetCanvasId) {
                                        markCanvasPendingTemplateLayout(createdProject.id, targetCanvasId);
                                      }
                                      closeDrawerIfNeeded();
                                      void navigate(buildWorkspacePath(createdProject.id, viewMode, targetCanvasId), {
                                        state: { remixedTemplateId: tpl.id },
                                      });
                                    }
                                  } catch (err) {
                                    pushToast(
                                      err instanceof Error
                                        ? err.message
                                        : isZh
                                          ? '从模板创建项目失败，请重试'
                                          : 'Failed to instantiate template',
                                      'error',
                                    );
                                  }
                                  return;
                                }
                                const created = await createCanvasFromTemplate(tpl.id, tpl.name);
                                if (created && activeProjectId) {
                                  markCanvasPendingTemplateLayout(activeProjectId, created.id);
                                  closeDrawerIfNeeded();
                                  void navigate(buildWorkspacePath(activeProjectId, viewMode, created.id), {
                                    state: { remixedTemplateId: tpl.id },
                                  });
                                }
                              }}
                            >
                              {isZh ? '使用模板' : 'Use Template'}
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          )}
        </>
      )}
    </FloatingDrawerShell>
  );
};
