import type { NodeType } from './types.ts';

export type PortChannel = 'text' | 'image' | 'video' | 'audio';

export const NODE_CONNECTION_WHITELIST: Record<NodeType, readonly NodeType[]> = {
  text: ['text', 'image', 'video', 'stage3d', 'audio', 'script', 'director'],
  script: ['text', 'image', 'video', 'stage3d', 'audio', 'script', 'director'],
  director: ['text', 'image', 'video', 'stage3d', 'audio', 'script'],
  image: ['text', 'image', 'video', 'editor', 'stage3d', 'script', 'director'],
  stage3d: ['text', 'image', 'video', 'editor', 'stage3d', 'script', 'director'],
  video: ['text', 'video', 'editor', 'audio', 'script'],
  editor: ['text', 'video', 'editor', 'audio', 'script'],
  audio: ['video', 'editor', 'audio'],
};

export interface PortSpec {
  id: string;
  channel: PortChannel;
  labelZh: string;
  labelEn: string;
  multiple?: boolean;
}

export function getNodeInputPorts(nodeType: NodeType, mode?: string): PortSpec[] {
  const normalizedMode = (mode ?? '').trim().toLowerCase();

  switch (nodeType) {
    case 'text':
      return [
        { id: 'prompt', channel: 'text', labelZh: '提示词', labelEn: 'Prompt', multiple: true },
        { id: 'ref_image', channel: 'image', labelZh: '参考图', labelEn: 'Ref Image', multiple: true },
        { id: 'video', channel: 'video', labelZh: '参考视频', labelEn: 'Ref Video', multiple: true },
      ];
    case 'script':
      return [
        { id: 'prompt', channel: 'text', labelZh: '创意/文本', labelEn: 'Brief', multiple: true },
        { id: 'ref_image', channel: 'image', labelZh: '参考图', labelEn: 'Ref Image', multiple: true },
        { id: 'video', channel: 'video', labelZh: '参考视频', labelEn: 'Ref Video', multiple: true },
      ];
    case 'director':
      return [
        { id: 'prompt', channel: 'text', labelZh: '故事/指令', labelEn: 'Brief', multiple: true },
        { id: 'ref_image', channel: 'image', labelZh: '参考图', labelEn: 'Reference Image', multiple: true },
      ];
    case 'image':
      if (
        normalizedMode === 'image-to-image' ||
        normalizedMode === 'image_to_image' ||
        normalizedMode === 'edit' ||
        normalizedMode === 'upscale' ||
        normalizedMode === 'multi_ref_i2i'
      ) {
        return [
          { id: 'ref_image', channel: 'image', labelZh: '参考图', labelEn: 'Reference Image', multiple: true },
          { id: 'prompt', channel: 'text', labelZh: '提示词', labelEn: 'Prompt', multiple: true },
        ];
      }
      return [
        { id: 'prompt', channel: 'text', labelZh: '提示词', labelEn: 'Prompt', multiple: true },
        { id: 'ref_image', channel: 'image', labelZh: '参考图', labelEn: 'Reference Image', multiple: true },
      ];
    case 'video':
      if (normalizedMode === 'first-last-frame' || normalizedMode === 'first_last_frame') {
        return [
          { id: 'first_frame', channel: 'image', labelZh: '首帧', labelEn: 'First Frame' },
          { id: 'last_frame', channel: 'image', labelZh: '尾帧', labelEn: 'Last Frame' },
          { id: 'prompt', channel: 'text', labelZh: '提示词', labelEn: 'Prompt', multiple: true },
        ];
      }
      if (
        normalizedMode === 'lipsync' ||
        normalizedMode === 'lip-sync' ||
        normalizedMode === 'lip_sync'
      ) {
        return [
          { id: 'video', channel: 'video', labelZh: '视频', labelEn: 'Video' },
          { id: 'audio', channel: 'audio', labelZh: '配音', labelEn: 'Audio' },
          { id: 'prompt', channel: 'text', labelZh: '提示词', labelEn: 'Prompt', multiple: true },
        ];
      }
      if (
        normalizedMode === 'video-to-video' ||
        normalizedMode === 'video_to_video' ||
        normalizedMode === 'v2v'
      ) {
        return [
          { id: 'video', channel: 'video', labelZh: '参考视频', labelEn: 'Reference Video' },
          { id: 'ref_image', channel: 'image', labelZh: '风格参考图', labelEn: 'Style Reference', multiple: true },
          { id: 'prompt', channel: 'text', labelZh: '提示词', labelEn: 'Prompt', multiple: true },
        ];
      }
      if (
        normalizedMode === 'upscale' ||
        normalizedMode === 'video-extend' ||
        normalizedMode === 'extend' ||
        normalizedMode === 'video_extend'
      ) {
        return [
          { id: 'video', channel: 'video', labelZh: '源视频', labelEn: 'Source Video' },
          { id: 'prompt', channel: 'text', labelZh: '提示词', labelEn: 'Prompt', multiple: true },
        ];
      }
      if (
        normalizedMode === 'reference-to-video' ||
        normalizedMode === 'reference_to_video' ||
        normalizedMode === 'ref2v'
      ) {
        return [
          { id: 'ref_image', channel: 'image', labelZh: '参考图', labelEn: 'Reference Image', multiple: true },
          { id: 'prompt', channel: 'text', labelZh: '提示词', labelEn: 'Prompt', multiple: true },
        ];
      }
      return [
        { id: 'first_frame', channel: 'image', labelZh: '首帧', labelEn: 'First Frame' },
        { id: 'ref_image', channel: 'image', labelZh: '参考图', labelEn: 'Reference Image', multiple: true },
        { id: 'prompt', channel: 'text', labelZh: '提示词', labelEn: 'Prompt', multiple: true },
      ];
    case 'audio':
      return [
        { id: 'prompt', channel: 'text', labelZh: '台词/文本', labelEn: 'Script/Text', multiple: true },
        { id: 'audio', channel: 'audio', labelZh: '参考音频', labelEn: 'Ref Audio', multiple: true },
        { id: 'video', channel: 'video', labelZh: '参考视频', labelEn: 'Ref Video', multiple: true },
      ];
    case 'editor':
      return [
        { id: 'video', channel: 'video', labelZh: '视频轨', labelEn: 'Video Clips', multiple: true },
        { id: 'audio', channel: 'audio', labelZh: '音轨', labelEn: 'Audio Tracks', multiple: true },
        { id: 'ref_image', channel: 'image', labelZh: '画面图', labelEn: 'Stills', multiple: true },
      ];
    case 'stage3d':
      return [
        { id: 'prompt', channel: 'text', labelZh: '场景指令', labelEn: 'Stage Brief', multiple: true },
        { id: 'ref_image', channel: 'image', labelZh: '参考图', labelEn: 'Reference Image', multiple: true },
      ];
    default:
      return [];
  }
}

export function getNodeOutputPorts(nodeType: NodeType): PortSpec[] {
  switch (nodeType) {
    case 'text':
    case 'script':
    case 'director':
      return [
        { id: 'out_text', channel: 'text', labelZh: '文本输出', labelEn: 'Text Output', multiple: true },
      ];
    case 'image':
      return [
        { id: 'out_image', channel: 'image', labelZh: '图片输出', labelEn: 'Image Output', multiple: true },
      ];
    case 'stage3d':
      return [
        { id: 'out_image', channel: 'image', labelZh: '机位画面', labelEn: 'Camera View', multiple: true },
      ];
    case 'video':
    case 'editor':
      return [
        { id: 'out_video', channel: 'video', labelZh: '视频输出', labelEn: 'Video Output', multiple: true },
      ];
    case 'audio':
      return [
        { id: 'out_audio', channel: 'audio', labelZh: '音频输出', labelEn: 'Audio Output', multiple: true },
      ];
    default:
      return [];
  }
}
