import type { NodeType } from './types.ts';
import {
  NODE_CONNECTION_WHITELIST,
  getNodeInputPorts,
  getNodeOutputPorts,
  type PortChannel,
  type PortSpec,
} from './canvas-port-specs.ts';

export interface QuickSpawnOption {
  id: string;
  nodeType: NodeType;
  mode?: string;
  labelZh: string;
  labelEn: string;
  descZh: string;
  descEn: string;
  channel: PortChannel;
  targetHandle?: string;
  sourceHandle?: string;
}

export interface UniversalQuickSpawnItem extends QuickSpawnOption {
  disabled?: boolean;
  disabledReasonZh?: string;
  disabledReasonEn?: string;
  badge?: string;
}

function buildUpstreamOptionsForPort(port: PortSpec): QuickSpawnOption[] {
  const targetHandle = port.id;
  switch (port.channel) {
    case 'image': {
      const isFirst = port.id === 'first_frame';
      const isLast = port.id === 'last_frame';
      return [
        {
          id: `up-image-${targetHandle}`,
          nodeType: 'image',
          mode: 'text-to-image',
          labelZh: isFirst
            ? '文生图（首帧）'
            : isLast
              ? '文生图（尾帧）'
              : '文生图（参考图）',
          labelEn: isFirst
            ? 'Generate First Frame'
            : isLast
              ? 'Generate Last Frame'
              : 'Generate Reference Image',
          descZh: isFirst
            ? '生成首帧画面并连入此端口'
            : isLast
              ? '生成尾帧画面并连入此端口'
              : '生成参考图或关键帧并连入此端口',
          descEn: isFirst
            ? 'Generate a first-frame image for this port'
            : isLast
              ? 'Generate a last-frame image for this port'
              : 'Generate a reference or keyframe image',
          channel: 'image',
          sourceHandle: 'out_image',
          targetHandle,
        },
      ];
    }
    case 'text':
      return [
        {
          id: `up-text-${targetHandle}`,
          nodeType: 'text',
          labelZh: '文本提示词',
          labelEn: 'Text Prompt',
          descZh: '编写或润色画面与剧情提示词',
          descEn: 'Write or refine prompt text',
          channel: 'text',
          sourceHandle: 'out_text',
          targetHandle,
        },
        {
          id: `up-script-${targetHandle}`,
          nodeType: 'script',
          mode: 'chat',
          labelZh: '剧本分镜',
          labelEn: 'Storyboard Script',
          descZh: '拆解结构化分镜与台词脚本',
          descEn: 'Break down structured shots and dialogue',
          channel: 'text',
          sourceHandle: 'out_text',
          targetHandle,
        },
        {
          id: `up-director-${targetHandle}`,
          nodeType: 'director',
          mode: 'director',
          labelZh: 'AI 导演台',
          labelEn: 'AI Director',
          descZh: '从创意自动策划分镜并输出指令',
          descEn: 'Plan storyboards and direct downstream nodes',
          channel: 'text',
          sourceHandle: 'out_text',
          targetHandle,
        },
      ];
    case 'video':
      return [
        {
          id: `up-video-${targetHandle}`,
          nodeType: 'video',
          mode: 'image-to-video',
          labelZh: '视频片段',
          labelEn: 'Video Clip',
          descZh: '生成新的视频片段作为上游输入',
          descEn: 'Generate a video clip as upstream input',
          channel: 'video',
          sourceHandle: 'out_video',
          targetHandle,
        },
        {
          id: `up-editor-${targetHandle}`,
          nodeType: 'editor',
          labelZh: '已合成片段',
          labelEn: 'Stitched Clip',
          descZh: '先通过剪辑器合成多段素材再输入',
          descEn: 'Combine clips in an editor before feeding here',
          channel: 'video',
          sourceHandle: 'out_video',
          targetHandle,
        },
      ];
    case 'audio':
      return [
        {
          id: `up-audio-tts-${targetHandle}`,
          nodeType: 'audio',
          mode: 'text-to-speech',
          labelZh: '语音配音 (TTS)',
          labelEn: 'Voiceover (TTS)',
          descZh: '生成角色台词或旁白配音',
          descEn: 'Synthesize speech or dialogue audio',
          channel: 'audio',
          sourceHandle: 'out_audio',
          targetHandle,
        },
        {
          id: `up-audio-bgm-${targetHandle}`,
          nodeType: 'audio',
          mode: 'text-to-music',
          labelZh: '背景音乐 (BGM)',
          labelEn: 'Background Music (BGM)',
          descZh: '生成情绪氛围配乐音轨',
          descEn: 'Generate atmospheric background music',
          channel: 'audio',
          sourceHandle: 'out_audio',
          targetHandle,
        },
        {
          id: `up-audio-sfx-${targetHandle}`,
          nodeType: 'audio',
          mode: 'text-to-sfx',
          labelZh: '音效 (SFX)',
          labelEn: 'Sound Effects (SFX)',
          descZh: '生成环境音与动作拟音',
          descEn: 'Generate ambient or action sound effects',
          channel: 'audio',
          sourceHandle: 'out_audio',
          targetHandle,
        },
      ];
  }
}

export function getQuickSpawnOptions(
  anchorType: NodeType,
  direction: 'downstream' | 'upstream',
  handleId?: string | null,
  anchorMode?: string,
): QuickSpawnOption[] {
  if (direction === 'upstream') {
    const inputPorts = getNodeInputPorts(anchorType, anchorMode);
    const trimmed = handleId?.trim();

    if (trimmed && trimmed !== 'in') {
      const targetPort = inputPorts.find((p) => p.id === trimmed);
      if (targetPort) {
        return buildUpstreamOptionsForPort(targetPort);
      }
    }

    const seenChannels = new Set<PortChannel>();
    const options: QuickSpawnOption[] = [];
    for (const port of inputPorts) {
      if (seenChannels.has(port.channel)) continue;
      seenChannels.add(port.channel);
      options.push(...buildUpstreamOptionsForPort(port));
    }
    return options;
  }

  const outputPorts = getNodeOutputPorts(anchorType);
  const trimmedOut = handleId?.trim();
  const srcPort =
    !trimmedOut || trimmedOut === 'out'
      ? outputPorts[0]
      : outputPorts.find((p) => p.id === trimmedOut) ?? outputPorts[0];
  const sourceHandle = srcPort?.id ?? 'out_text';

  switch (anchorType) {
    case 'text':
    case 'script':
    case 'director': {
      const options: QuickSpawnOption[] = [
        {
          id: 'down-image-t2i',
          nodeType: 'image',
          mode: 'text-to-image',
          labelZh: '文生图',
          labelEn: 'Text to Image',
          descZh: '根据提示词生成关键帧或角色画面',
          descEn: 'Generate keyframe or character still from prompt',
          channel: 'text',
          sourceHandle,
          targetHandle: 'prompt',
        },
        {
          id: 'down-video-t2v',
          nodeType: 'video',
          mode: 'text-to-video',
          labelZh: '文生视频',
          labelEn: 'Text to Video',
          descZh: '直接根据提示词生成动态视频片段',
          descEn: 'Generate video clip directly from prompt',
          channel: 'text',
          sourceHandle,
          targetHandle: 'prompt',
        },
        {
          id: 'down-script-chat',
          nodeType: 'script',
          mode: 'chat',
          labelZh: '剧本分镜',
          labelEn: 'Storyboard Script',
          descZh: '扩写或拆解多镜头分镜脚本',
          descEn: 'Expand or break down multi-shot script',
          channel: 'text',
          sourceHandle,
          targetHandle: 'prompt',
        },
      ];
      if (anchorType !== 'director') {
        options.push({
          id: 'down-director',
          nodeType: 'director',
          mode: 'director',
          labelZh: 'AI 导演台',
          labelEn: 'AI Director',
          descZh: '自动策划分镜并串联后续制作流',
          descEn: 'Plan shots and auto-wire production pipeline',
          channel: 'text',
          sourceHandle,
          targetHandle: 'prompt',
        });
      }
      options.push(
        {
          id: 'down-audio-tts',
          nodeType: 'audio',
          mode: 'text-to-speech',
          labelZh: '语音配音',
          labelEn: 'Voiceover TTS',
          descZh: '将文本台词合成为配音音轨',
          descEn: 'Synthesize script or dialogue into voiceover',
          channel: 'text',
          sourceHandle,
          targetHandle: 'prompt',
        },
        {
          id: 'down-text',
          nodeType: 'text',
          labelZh: '文本节点',
          labelEn: 'Text Node',
          descZh: '基于上游内容续写、润色或拆解提示词',
          descEn: 'Refine, expand, or rewrite prompt text',
          channel: 'text',
          sourceHandle,
          targetHandle: 'prompt',
        },
        {
          id: 'down-stage3d-brief',
          nodeType: 'stage3d',
          labelZh: '3D 虚拟片场',
          labelEn: '3D Director Stage',
          descZh: '根据场景指令搭建 3D 白模与机位构图',
          descEn: 'Build 3D set blocking & camera framing from brief',
          channel: 'text',
          sourceHandle,
          targetHandle: 'prompt',
        },
      );
      return options;
    }
    case 'image':
      return [
        {
          id: 'down-video-i2v',
          nodeType: 'video',
          mode: 'image-to-video',
          labelZh: '首帧生视频',
          labelEn: 'Image to Video',
          descZh: '以此图作为首帧驱动视频运动',
          descEn: 'Animate this image as the first frame',
          channel: 'image',
          sourceHandle,
          targetHandle: 'first_frame',
        },
        {
          id: 'down-video-flf',
          nodeType: 'video',
          mode: 'first-last-frame',
          labelZh: '首尾帧生视频',
          labelEn: 'First-Last Frame',
          descZh: '指定首尾两帧生成平滑过渡镜头',
          descEn: 'Generate transition clip from first & last frames',
          channel: 'image',
          sourceHandle,
          targetHandle: 'first_frame',
        },
        {
          id: 'down-video-ref2v',
          nodeType: 'video',
          mode: 'reference-to-video',
          labelZh: '参考图生视频',
          labelEn: 'Reference to Video',
          descZh: '保持角色外观与画风一致生成视频',
          descEn: 'Generate video preserving subject consistency',
          channel: 'image',
          sourceHandle,
          targetHandle: 'ref_image',
        },
        {
          id: 'down-image-i2i',
          nodeType: 'image',
          mode: 'image-to-image',
          labelZh: '图生图 / 编辑',
          labelEn: 'Image Edit / I2I',
          descZh: '基于当前参考图重绘、换装或调整视角',
          descEn: 'Restyle or edit from this reference image',
          channel: 'image',
          sourceHandle,
          targetHandle: 'ref_image',
        },
        {
          id: 'down-image-upscale',
          nodeType: 'image',
          mode: 'upscale',
          labelZh: '图片高清放大',
          labelEn: 'Upscale Image',
          descZh: '超分放大并增强画面细节清晰度',
          descEn: 'Upscale image clarity and resolution',
          channel: 'image',
          sourceHandle,
          targetHandle: 'ref_image',
        },
        {
          id: 'down-editor-still',
          nodeType: 'editor',
          labelZh: '画面进剪辑器',
          labelEn: 'Send Still to Editor',
          descZh: '作为画面素材送入剪辑器合成成片',
          descEn: 'Add still image into the editor timeline',
          channel: 'image',
          sourceHandle,
          targetHandle: 'ref_image',
        },
        {
          id: 'down-director-ref',
          nodeType: 'director',
          mode: 'director',
          labelZh: 'AI 导演台',
          labelEn: 'AI Director',
          descZh: '结合此参考图自动拆解多镜头分镜流',
          descEn: 'Plan multi-shot storyboard referencing this image',
          channel: 'image',
          sourceHandle,
          targetHandle: 'ref_image',
        },
        {
          id: 'down-text-from-image',
          nodeType: 'text',
          labelZh: '文本节点',
          labelEn: 'Text Node',
          descZh: '基于此图片反推提示词或延续剧情描述',
          descEn: 'Analyze image into prompt or continue story text',
          channel: 'image',
          sourceHandle,
          targetHandle: 'ref_image',
        },
        {
          id: 'down-script-from-image',
          nodeType: 'script',
          mode: 'chat',
          labelZh: '剧本分镜',
          labelEn: 'Storyboard Script',
          descZh: '基于此参考图拆解分镜脚本',
          descEn: 'Generate storyboard script referencing this image',
          channel: 'image',
          sourceHandle,
          targetHandle: 'ref_image',
        },
        {
          id: 'down-stage3d-ref',
          nodeType: 'stage3d',
          labelZh: '3D 虚拟片场',
          labelEn: '3D Director Stage',
          descZh: '参考此图构图搭建 3D 场景白模与机位',
          descEn: 'Stage 3D blocking & cameras from this reference',
          channel: 'image',
          sourceHandle,
          targetHandle: 'ref_image',
        },
      ];
    case 'video':
      return [
        {
          id: 'down-editor-video',
          nodeType: 'editor',
          labelZh: '送入剪辑器合成',
          labelEn: 'Send to Editor',
          descZh: '将视频片段加入时间线并混音导出成片',
          descEn: 'Stitch clip with audio and subtitles in editor',
          channel: 'video',
          sourceHandle,
          targetHandle: 'video',
        },
        {
          id: 'down-video-extend',
          nodeType: 'video',
          mode: 'video-extend',
          labelZh: '视频续写',
          labelEn: 'Extend Video',
          descZh: '延续当前画面动作继续生成后续镜头',
          descEn: 'Extend motion beyond the end of this clip',
          channel: 'video',
          sourceHandle,
          targetHandle: 'video',
        },
        {
          id: 'down-video-v2v',
          nodeType: 'video',
          mode: 'video-to-video',
          labelZh: '视频重绘 / V2V',
          labelEn: 'Video to Video',
          descZh: '保留原视频动作与运镜进行风格重绘',
          descEn: 'Restyle video while preserving motion and framing',
          channel: 'video',
          sourceHandle,
          targetHandle: 'video',
        },
        {
          id: 'down-video-lipsync',
          nodeType: 'video',
          mode: 'lipsync',
          labelZh: '唇形同步',
          labelEn: 'Lip-Sync',
          descZh: '结合配音音轨驱动视频人物对口型',
          descEn: 'Sync character mouth movement with audio',
          channel: 'video',
          sourceHandle,
          targetHandle: 'video',
        },
        {
          id: 'down-video-upscale',
          nodeType: 'video',
          mode: 'upscale',
          labelZh: '视频超分放大',
          labelEn: 'Upscale Video',
          descZh: '提升视频分辨率与细节锐度',
          descEn: 'Enhance video resolution and sharpness',
          channel: 'video',
          sourceHandle,
          targetHandle: 'video',
        },
        {
          id: 'down-text-from-video',
          nodeType: 'text',
          labelZh: '文本节点',
          labelEn: 'Text Node',
          descZh: '引用此视频编写旁白、提示词或文字说明',
          descEn: 'Write prompt or narration referencing this video',
          channel: 'video',
          sourceHandle,
          targetHandle: 'video',
        },
        {
          id: 'down-script-from-video',
          nodeType: 'script',
          mode: 'chat',
          labelZh: '剧本分镜',
          labelEn: 'Storyboard Script',
          descZh: '引用此视频生成后续分镜脚本',
          descEn: 'Generate follow-up script referencing this video',
          channel: 'video',
          sourceHandle,
          targetHandle: 'video',
        },
        {
          id: 'down-audio-from-video',
          nodeType: 'audio',
          mode: 'text-to-sfx',
          labelZh: '音频 / 配乐',
          labelEn: 'Audio / SFX',
          descZh: '为当前视频配音、配乐或添加音效',
          descEn: 'Add voiceover, BGM, or SFX for this video',
          channel: 'video',
          sourceHandle,
          targetHandle: 'video',
        },
      ];
    case 'audio':
      return [
        {
          id: 'down-video-lipsync-audio',
          nodeType: 'video',
          mode: 'lipsync',
          labelZh: '驱动唇形同步',
          labelEn: 'Drive Lip-Sync',
          descZh: '使用此配音驱动视频人物口型同步',
          descEn: 'Drive lip-sync on a talking video clip',
          channel: 'audio',
          sourceHandle,
          targetHandle: 'audio',
        },
        {
          id: 'down-editor-audio',
          nodeType: 'editor',
          labelZh: '音轨送入剪辑器',
          labelEn: 'Send Audio to Editor',
          descZh: '作为配音、BGM 或音效混入成片时间线',
          descEn: 'Mix voiceover, BGM or SFX into editor timeline',
          channel: 'audio',
          sourceHandle,
          targetHandle: 'audio',
        },
        {
          id: 'down-audio-ref',
          nodeType: 'audio',
          mode: 'text-to-speech',
          labelZh: '音频节点',
          labelEn: 'Audio Node',
          descZh: '参考当前音频继续生成配音或混音',
          descEn: 'Generate follow-up audio referencing this track',
          channel: 'audio',
          sourceHandle,
          targetHandle: 'audio',
        },
      ];
    case 'editor':
      return [
        {
          id: 'down-editor-upscale',
          nodeType: 'video',
          mode: 'upscale',
          labelZh: '成片超分',
          labelEn: 'Upscale Final',
          descZh: '对剪辑成片进行超分辨率画质增强',
          descEn: 'Upscale stitched final video resolution',
          channel: 'video',
          sourceHandle,
          targetHandle: 'video',
        },
        {
          id: 'down-editor-extend',
          nodeType: 'video',
          mode: 'video-extend',
          labelZh: '成片续写',
          labelEn: 'Extend Final',
          descZh: '在成片末尾继续延展后续镜头',
          descEn: 'Continue motion beyond the stitched video',
          channel: 'video',
          sourceHandle,
          targetHandle: 'video',
        },
      ];
    case 'stage3d':
      return [
        {
          id: 'down-stage3d-image',
          nodeType: 'image',
          mode: 'image-to-image',
          labelZh: '机位精绘（图生图）',
          labelEn: 'Render Camera Frame',
          descZh: '基于 3D 机位构图与站位精绘电影级关键帧',
          descEn: 'Render cinematic keyframe from 3D camera framing',
          channel: 'image',
          sourceHandle,
          targetHandle: 'ref_image',
        },
        {
          id: 'down-stage3d-i2v',
          nodeType: 'video',
          mode: 'image-to-video',
          labelZh: '机位生视频',
          labelEn: 'Animate Camera View',
          descZh: '直接以 3D 片场机位图作为首帧生成视频',
          descEn: 'Animate 3D stage camera view as first frame',
          channel: 'image',
          sourceHandle,
          targetHandle: 'first_frame',
        },
        {
          id: 'down-stage3d-flf',
          nodeType: 'video',
          mode: 'first-last-frame',
          labelZh: '首尾帧运镜视频',
          labelEn: 'First-Last Camera Move',
          descZh: '接入起幅与落幅机位生成平滑运镜过渡',
          descEn: 'Generate smooth camera transition between pins',
          channel: 'image',
          sourceHandle,
          targetHandle: 'first_frame',
        },
      ];
  }
}

const UNIVERSAL_DOWNSTREAM_ORDER: Array<{
  nodeType: NodeType;
  labelZh: string;
  labelEn: string;
  badge?: string;
}> = [
  { nodeType: 'text', labelZh: '文本', labelEn: 'Text' },
  { nodeType: 'image', labelZh: '图片', labelEn: 'Image' },
  { nodeType: 'video', labelZh: '视频', labelEn: 'Video' },
  { nodeType: 'editor', labelZh: '剪辑器', labelEn: 'Editor' },
  { nodeType: 'stage3d', labelZh: '3D 导演台', labelEn: '3D Director Stage', badge: 'NEW' },
  { nodeType: 'audio', labelZh: '音频', labelEn: 'Audio' },
  { nodeType: 'script', labelZh: '脚本', labelEn: 'Script' },
  { nodeType: 'director', labelZh: 'AI 分镜导演', labelEn: 'AI Director' },
];

function defaultModeForSpawn(
  anchorType: NodeType,
  targetType: NodeType,
  channel: PortChannel,
): string | undefined {
  if (targetType === 'video') {
    if (channel === 'video') return 'video-to-video';
    if (channel === 'audio') return 'lipsync';
    if (channel === 'image') return 'image-to-video';
    return 'text-to-video';
  }
  if (targetType === 'image') {
    return channel === 'image' ? 'image-to-image' : 'text-to-image';
  }
  if (targetType === 'audio') {
    return anchorType === 'video' || anchorType === 'editor' ? 'text-to-sfx' : 'text-to-speech';
  }
  if (targetType === 'script') return 'chat';
  if (targetType === 'director') return 'director';
  return undefined;
}

function defaultTargetHandleForChannel(channel: PortChannel): string {
  switch (channel) {
    case 'text':
      return 'prompt';
    case 'image':
      return 'ref_image';
    case 'video':
      return 'video';
    case 'audio':
      return 'audio';
  }
}

export function getUniversalQuickSpawnCatalog(
  anchorType: NodeType,
  direction: 'downstream' | 'upstream',
  handleId?: string | null,
  anchorMode?: string,
): UniversalQuickSpawnItem[] {
  const compatible = getQuickSpawnOptions(anchorType, direction, handleId, anchorMode);
  if (direction === 'upstream') {
    return compatible.map((opt) => ({ ...opt, disabled: false }));
  }

  const outPort = getNodeOutputPorts(anchorType)[0];
  const outChannel: PortChannel = outPort?.channel ?? 'text';
  const sourceHandle = outPort?.id ?? 'out_text';
  const whitelist = new Set(NODE_CONNECTION_WHITELIST[anchorType]);

  const primaryByType = new Map<NodeType, QuickSpawnOption>();
  for (const opt of compatible) {
    if (!primaryByType.has(opt.nodeType)) {
      primaryByType.set(opt.nodeType, opt);
    }
  }

  return UNIVERSAL_DOWNSTREAM_ORDER.map((entry) => {
    if (whitelist.has(entry.nodeType)) {
      const matched = primaryByType.get(entry.nodeType);
      if (matched) {
        return {
          ...matched,
          labelZh: entry.labelZh,
          labelEn: entry.labelEn,
          badge: entry.badge,
          disabled: false,
        };
      }
      return {
        id: `universal-${anchorType}-${entry.nodeType}`,
        nodeType: entry.nodeType,
        mode: defaultModeForSpawn(anchorType, entry.nodeType, outChannel),
        labelZh: entry.labelZh,
        labelEn: entry.labelEn,
        descZh: `引用当前节点生成${entry.labelZh}`,
        descEn: `Generate ${entry.labelEn} referencing this node`,
        channel: outChannel,
        sourceHandle,
        targetHandle: defaultTargetHandleForChannel(outChannel),
        badge: entry.badge,
        disabled: false,
      };
    }
    return {
      id: `universal-disabled-${anchorType}-${entry.nodeType}`,
      nodeType: entry.nodeType,
      labelZh: entry.labelZh,
      labelEn: entry.labelEn,
      descZh: '当前节点不支持连接到此类型',
      descEn: 'This node cannot connect directly to this target',
      channel: outChannel,
      badge: entry.badge,
      disabled: true,
      disabledReasonZh: `暂不支持从当前节点连接到「${entry.labelZh}」`,
      disabledReasonEn: `Cannot connect directly to ${entry.labelEn}`,
    };
  });
}
