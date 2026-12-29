import { isPortraitRestricted } from './portrait-policy.ts';
import type { AdaptDraft, AdaptedCharacterSpec, AdaptedSceneSpec, AdaptedShotSpec } from './remake-types.ts';
import type { AdaptProductionSettings, CanvasEdge, CanvasNode, ModelDescriptor } from './types.ts';
import { canonicalizeImageMode, canonicalizeVideoMode, getActiveImageProfiles } from './model-capabilities.ts';
import { castVoices } from './speech-voices.ts';
import { sceneSound } from './scene-dialogue.ts';
import { preferredSceneModel, episodeLimitWarning, planShotTiming, shootingDurations, supportsTimedTakes } from './adapt-timing.ts';

export const LIVE_ACTION_STYLE = '真人实拍 · 自然光影、真实布景、连贯动作';

export function liveGenre(genre: string) {
  return genre.replace(/漫画|漫剧|动画|动漫/g, '真人剧');
}

export function supportsCastPortrait(model: ModelDescriptor, aspectRatio?: string) {
  if (model.available === false || (model.modality && model.modality !== 'image')) return false;
  if (model.supportedModes?.length && !model.supportedModes.some(mode => canonicalizeImageMode(mode) === 'text-to-image')) return false;
  const { profiles } = getActiveImageProfiles(model, 'text-to-image');
  return !aspectRatio || !profiles.length || profiles.some(p => p.aspectRatio === aspectRatio);
}

// Keep the studio and direct cast API consistent even when a workspace's
// model catalog is reordered or the preferred model is unavailable.
export function preferredAdaptImageModel(models: ModelDescriptor[], aspectRatio?: string) {
  const candidates = models.filter(m => supportsCastPortrait(m, aspectRatio));
  const preferred = ['opendesign:nano-banana-3', 'opendesign:gpt-image-2', 'opendesign:gpt-image-2.6-flare', 'opendesign:seedream-5.5'];
  return preferred.find(id => candidates.some(m => m.id === id)) ??
    candidates.find(m => m.id.startsWith('opendesign:'))?.id ?? candidates[0]?.id ?? '';
}

export function adaptationModels(models: ModelDescriptor[]) {
  const available = models.filter(m => m.available !== false);
  return {
    imageModel: available.filter(m => m.modality === 'image' && m.supportsReferenceImages !== false),
    // A reference-only generator cannot consume the first frame wired by adaptation.
    videoModel: available.filter(m => m.modality === 'video' && (m.supportedModes?.length
      ? m.supportedModes.some(mode => canonicalizeVideoMode(mode) === 'image-to-video')
      : m.supportsReferenceImages !== false)),
    audioModel: available.filter(m => m.modality === 'audio' &&
      (m.supportedModes?.includes('text-to-speech') ||
        (!m.supportedModes?.length && /tts|speech|voiceover/i.test(m.id)))),
  };
}

// Adaptation composes a new first frame from cast and scene assets. An
// eligible original portrait does not confer its trust on the edited frame.
export function hasLiveCast(draft?: Pick<AdaptDraft, 'visualStyle' | 'shots'> | null) {
  return draft?.visualStyle === LIVE_ACTION_STYLE && draft.shots.some(shot => shot.characterIds.length > 0);
}

export function editedPortraitRisk(model: ModelDescriptor | string, liveCast: boolean, direct?: boolean) {
  return liveCast && !direct && isPortraitRestricted(model);
}

// At script time the cast and take structure are unknown. Prefer models
// that can carry a recurring cast without losing dialogue or input support.
// A single continuous take may still use text-to-video, so recheck once
// the script and the actual frame path have been chosen.
export function recommendScriptVideo(models: ModelDescriptor[], liveAction: boolean, preferredId?: string) {
  if (liveAction) {
    const planned = { liveCast: true, requireFrames: true, preferredId };
    const anchored = recommendProductionVideo(models, { ...planned, requireAudio: true }) ??
      recommendProductionVideo(models, planned);
    if (anchored) return anchored;
  }
  return recommendProductionVideo(models, { preferredId });
}

// Resolve once for the whole script. Never switch an accepted plan at dispatch.
export function recommendProductionVideo(models: ModelDescriptor[], constraints: {
  durations?: number[]; direct?: boolean; requireFrames?: boolean; requireAudio?: boolean;
  excluded?: string[]; preferredId?: string; liveCast?: boolean;
} = {}) {
  const candidates = models.filter(m => {
    if (m.modality !== 'video' || m.available === false || constraints.excluded?.includes(m.id)) return false;
    if (editedPortraitRisk(m, !!constraints.liveCast, constraints.direct)) return false;
    if (constraints.direct && !supportsDirectVideo(m)) return false;
    if (constraints.requireFrames && !adaptationModels([m]).videoModel.length) return false;
    if (constraints.requireAudio && !m.supportsAudioOutput) return false;
    if (!constraints.durations) return true;
    const times = shootingDurations(m);
    return supportsTimedTakes(m) && constraints.durations.every(t => times.includes(t));
  });
  // Preserve an eligible previous choice before applying the anchored preference.
  const preferred = constraints.preferredId
    ? candidates.find(m => m.id === constraints.preferredId)
    : undefined;
  if (preferred) return preferred;
  // Prefer models that can reuse the same cast across separate takes.
  const anchored = adaptationModels(candidates).videoModel;
  const pool = !constraints.direct && anchored.length ? anchored : candidates;
  return preferredSceneModel(pool) ?? pool.find(m => supportsTimedTakes(m)) ?? pool[0];
}

export function readProduction(nodes: CanvasNode[]): AdaptProductionSettings {
  const saved = nodes.find(n => n.id === 'adapt-editor')?.data.adaptProduction;
  if (saved) return saved;
  const model = (type: string) => nodes.find(n => n.type === type && n.id.startsWith('adapt-'))?.data.model || '';
  // Projects created before native dialogue used separate voices and soft subtitles.
  return { imageModel: model('image'), videoModel: model('video'), audioModel: model('audio'),
    audioSyncMode: 'tts', burnSubtitles: false };
}

export function audioModeLocked(nodes: CanvasNode[]) {
  return nodes.some(n => /^adapt-shot-\d+-(vid|tts)$/.test(n.id) && Boolean(n.data.outputAssets?.length));
}

export function supportsDirectVideo(model?: ModelDescriptor): boolean {
  return model?.modality === 'video' && model.available !== false &&
    Boolean(model.supportedModes?.some(mode => mode.toLowerCase().replaceAll('_', '-') === 'text-to-video'));
}

// The same performer in separate renders needs a reusable portrait. A single
// uninterrupted performance can start directly without generating stills.
export function preferDirectScene(
  shots: Pick<AdaptedShotSpec, 'characterIds' | 'lines'>[], video?: ModelDescriptor, hasImageModel = true,
): boolean {
  if (!shots.some(s => s.lines !== undefined) || !supportsDirectVideo(video)) return false;
  if (!hasImageModel || !video?.supportedModes?.some(mode => canonicalizeVideoMode(mode) === 'image-to-video')) return true;
  const seen = new Set<string>();
  for (const shot of shots) {
    if (shot.characterIds.some(id => seen.has(id))) return false;
    for (const id of shot.characterIds) seen.add(id);
  }
  return true;
}

export function directVideoLocked(nodes: CanvasNode[]): boolean {
  return nodes.some(n => n.id.startsWith('adapt-') && ['image', 'video', 'editor'].includes(n.type) &&
    Boolean(n.data.inputAssets?.length || n.data.outputAssets?.length ||
      n.data.takeHistory?.some(t => t.outputAssets?.length) || n.data.status === 'completed'));
}

type Story = { characters: AdaptedCharacterSpec[]; shots: AdaptedShotSpec[]; scenes?: AdaptedSceneSpec[] };

function directPrompt(story: Story, shot: AdaptedShotSpec, motion: string, sceneName: string) {
  const scene = story.scenes?.find(s => s.id === shot.sceneId);
  const cast = story.characters.filter(c => shot.characterIds.includes(c.id));
  return [
    '连续实拍，保持角色各自的面貌、服装和场景方位。人物资料只取外貌衣着，忽略定妆姿势和摄影棚背景。',
    ...cast.map(c => c.name + '：' + (c.visualPrompt || c.description)),
    '场景资料（只取环境光线和空间细节，忽略空镜要求）：' + (scene?.visualPrompt || scene?.description || sceneName),
    '按以下开场和表演拍摄，从第一帧就开始动作，不展示设定图、拼图、字幕或文字。',
    '开场与构图：' + [shot.camera, shot.visualPrompt].filter(Boolean).join(' '),
    '表演：' + motion,
  ].join('\n');
}

function dialoguePrompt(shot: AdaptedShotSpec, speaker: string, voice?: string) {
  const line = shot.dialogue.trim();
  if (!line) return shot.motionPrompt + '\n只保留环境声，不要对白、旁白、字幕或文字。';
  const offscreen = /旁白|画外音/.test(speaker);
  return [shot.motionPrompt,
    `由${speaker}用普通话${offscreen ? '作画外旁白，画中人物不要开口' : '说出以下台词，只有说话者开口，口型与语音同步'}。`,
    `声音和语气：${voice?.trim() || '自然清晰'}，情绪随动作和场景变化。`,
    `逐字说一次：“${line}”。不要添加其他对白、字幕或文字。`,
  ].join('\n');
}

// Apply to a fresh graph or to the latest revision of an existing one. Completed
// takes keep their source model. The production preferences govern future retakes.
export function configureProduction(
  graph: { nodes: CanvasNode[]; edges: CanvasEdge[] },
  story: Story,
  settings: AdaptProductionSettings,
  videoModel?: ModelDescriptor,
) {
  const { nodes, edges } = graph;
  const editor = nodes.find(n => n.id === 'adapt-editor');
  const script = nodes.find(n => n.id === 'adapt-script')?.data.scriptShots;
  if (!editor || !script) throw new Error('缺少改编剧本或剪辑器，请重新打开项目。');
  if (nodes.some(n => n.data.status === 'running' || n.data.status === 'queued')) throw new Error('请等当前任务结束后再切换模型。');
  const prev = readProduction(nodes);
  if (story.shots.some(shot => shot.lines) && (settings.audioSyncMode !== 'native' ||
      (prev.videoModel !== settings.videoModel && (!supportsTimedTakes(videoModel) ||
       story.shots.some(s => !shootingDurations(videoModel).includes(s.durationSec)))))) {
    throw new Error('请选支持连续表演原声和剧本时长的视频模型。');
  }
  if (videoModel?.id === settings.videoModel && prev.videoModel !== settings.videoModel) {
    const projected = story.shots.reduce((sum, shot, i) => {
      const video = nodes.find(n => n.id === 'adapt-shot-' + (i + 1) + '-vid');
      const locked = video?.data.status === 'completed' || video?.data.outputAssets?.length;
      return sum + (locked ? video?.data.outputAssets?.[0]?.durationSec ?? video?.data.durationSec ?? shot.durationSec
        : planShotTiming(shot, videoModel).durationSec);
    }, 0);
    const warning = episodeLimitWarning(projected);
    if (warning) throw new Error(warning);
  }
  const switching = prev.audioSyncMode !== settings.audioSyncMode;
  if (switching && audioModeLocked(nodes)) throw new Error('已有视频或配音，请从选角与剧本重新开拍以切换声音模式。');
  const direct = Boolean(settings.directVideo);
  const changePath = Boolean(prev.directVideo) !== direct;
  if (direct && (changePath || prev.videoModel !== settings.videoModel) &&
      (videoModel?.id !== settings.videoModel || !supportsDirectVideo(videoModel))) {
    throw new Error('请选择明确支持文生视频的可用模型。');
  }
  if (changePath) {
    if (directVideoLocked(nodes) || (direct && story.characters.some(c => c.photoUrl || c.libraryItemId))) {
      throw new Error('已使用人物参考或已有画面，请保留当前拍摄方式。');
    }
    // Check the entire route before mutating anything. Do not discard custom canvas wiring.
    story.shots.forEach((_, i) => {
      const key = 'adapt-shot-' + (i + 1);
      const video = nodes.find(n => n.id === key + '-vid');
      const inputs = edges.filter(e => e.target === key + '-vid');
      const saved = video?.data.adaptImageInput;
      if (!video || !script.some(s => s.videoNodeId === video.id) || !nodes.some(n => n.id === key + '-img') ||
          (direct ? inputs.length !== 1 || inputs[0].source !== key + '-img' :
            inputs.length || !saved || saved.edge.source !== key + '-img' || saved.edge.target !== video.id ||
            edges.some(e => e.id === saved.edge.id))) {
        throw new Error('首帧连线已变更，请在画布中检查后再切换。');
      }
    });
  }
  if (prev.burnSubtitles !== settings.burnSubtitles && editor.data.outputAssets?.length) {
    editor.data.stale = true;
  }
  editor.data.adaptProduction = settings;
  const native = settings.audioSyncMode === 'native';
  editor.data.keepClipAudio = native;
  editor.data.burnSubtitles = settings.burnSubtitles;
  const speakers = story.shots.map(s => s.speakerName?.trim() ||
    story.characters.find(c => c.id === s.characterIds[0])?.name.trim() || '旁白');
  const voices = castVoices(settings.audioModel, [...story.characters, ...speakers.map(name => ({ name }))]);
  for (const n of nodes) {
    if (!n.id.startsWith('adapt-') || n.data.status === 'completed' || (direct && n.type === 'image')) continue;
    const model = n.type === 'image' ? settings.imageModel : n.type === 'video' ? settings.videoModel :
      n.type === 'audio' ? settings.audioModel : undefined;
    if (model && n.data.model !== model) {
      n.data.model = model;
      if (n.data.errorCode === 'tier_limit_exceeded') {
        delete n.data.errorCode;
        delete n.data.errorMessage;
        if (n.data.status === 'error') n.data.status = 'idle';
      }
      delete n.data.providerId;
      if (n.type === 'audio') n.data.voiceId = voices.get(n.data.speakerName || '');
    }
  }
  story.shots.forEach((shot, i) => {
    const key = 'adapt-shot-' + (i + 1);
    const video = nodes.find(n => n.id === key + '-vid');
    const spec = script.find(s => s.videoNodeId === video?.id);
    if (!video || !spec) return;
    if (videoModel?.id === settings.videoModel && prev.videoModel !== settings.videoModel &&
        video.data.status !== 'completed' && !video.data.outputAssets?.length) {
      const { durationSec } = planShotTiming(shot, videoModel);
      video.data.durationSec = durationSec;
      spec.durationSec = durationSec;
    }
    const name = speakers[i];
    const ttsId = key + '-tts';
    if (changePath || switching || video.data.generateAudio === undefined) {
      const motion = shot.lines ? [
        '真人实拍，按同一现场的连续表演拍摄，换机位保持人物、声线和空间一致。' + shot.durationSec + '秒。',
        ...story.characters.filter(c => shot.characterIds.includes(c.id)).map(c =>
          c.name + '：' + (c.visualPrompt || c.description) + '。声线：' + c.voiceStyle),
        '地点：' + (story.scenes?.find(s => s.id === shot.sceneId)?.visualPrompt || spec.scene),
        '起幅：' + shot.visualPrompt, shot.camera, shot.motionPrompt, sceneSound(shot.lines),
      ].join('\n') : native ? dialoguePrompt(shot, name, story.characters.find(c => c.name.trim() === name)?.voiceStyle)
        : shot.motionPrompt;
      const saved = video.data.adaptImageInput;
      if (changePath) {
        if (direct) {
          const [edge] = edges.splice(edges.findIndex(e => e.target === video.id), 1);
          video.data.adaptImageInput = { edge, mode: video.data.mode, prompt: video.data.prompt,
            native: prev.audioSyncMode === 'native' };
          video.data.mode = 'text-to-video';
        } else if (saved) {
          edges.push(saved.edge);
          video.data.mode = saved.mode;
          delete video.data.adaptImageInput;
        }
        video.data.status = 'idle';
        delete video.data.errorMessage;
        delete video.data.errorCode;
      }
      video.data.generateAudio = native;
      video.data.prompt = shot.lines ? motion : direct ? directPrompt(story, shot, motion, spec.scene)
        : saved?.native === native ? saved.prompt ?? motion : motion;
    }
    if (native) {
      delete spec.audioNodeId;
      const at = nodes.findIndex(n => n.id === ttsId);
      if (at >= 0) nodes.splice(at, 1);
      for (let j = edges.length - 1; j >= 0; j--) {
        if (edges[j].source === ttsId || edges[j].target === ttsId) edges.splice(j, 1);
      }
    } else if (shot.dialogue.trim() && !nodes.some(n => n.id === ttsId)) {
      spec.audioNodeId = ttsId;
      nodes.push({
        id: ttsId, type: 'audio', position: { x: video.position.x, y: video.position.y + 150 },
        data: { label: 'S' + String(i + 1).padStart(2, '0') + ' 配音 · ' + name,
          speakerName: name, voiceId: voices.get(name), nodeType: 'audio', status: 'idle',
          model: settings.audioModel, audioTrackKind: 'voiceover', prompt: shot.dialogue, dialogueText: shot.dialogue },
      });
      edges.push({ id: 'edge-' + ttsId + '-' + editor.id, source: ttsId, target: editor.id });
    }
  });
}
