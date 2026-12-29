import { use, useMemo } from 'react';
import { PortalContainer } from '../../productRoot';
import SlidersHorizontal from 'open-design-ui/icons/equalizer-line';
import { Button } from 'open-design-ui/button';
import { Popover, PopoverContent, PopoverTrigger } from 'open-design-ui/popover';
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import type { AdaptProductionSettings, ModelDescriptor } from '@shared/types';
import { adaptationModels, preferredAdaptImageModel, recommendProductionVideo, supportsDirectVideo } from '@shared/adapt-production';
import { durationLabel, shootingDurations, supportsTimedTakes } from '@shared/adapt-timing';
import { useAppStore } from '../../store/useAppStore';
import { SelectDropdown } from '../common/SelectDropdown';
import { reviewNotice, reviewOptions } from './film-review';

export function useProductionModels() {
  const models = useAppStore(s => s.models);
  const providers = useAppStore(s => s.providers);
  const signedIn = useAppStore(s => s.accountStatus?.signedIn);
  return useMemo(() => {
    const enabled = models.filter(m => {
      if (m.providerKind === 'opendesign-account') return signedIn !== false;
      const p = providers.find(p => p.id === m.providerId);
      return p?.enabled && (!['atlascloud', 'wavespeed', 'fal'].includes(p.kind) || p.hasApiKey);
    });
    const catalog = adaptationModels(enabled);
    // The legacy catalog only contains models that can take reference frames.
    catalog.videoModel.push(...enabled.filter(requiresDirect));
    return catalog;
  }, [models, providers, signedIn]);
}

export function requiresDirect(model?: ModelDescriptor) {
  return !!model && supportsDirectVideo(model) && !adaptationModels([model]).videoModel.length;
}

type Catalog = ReturnType<typeof useProductionModels>;
export function productionDefaults(list: Catalog, recommendation?: string): AdaptProductionSettings {
  const pick = (models: ModelDescriptor[], id: string) => models.find(m => m.id === id) ?? models[0];
  const video = pick(list.videoModel, recommendation || 'opendesign:happywan');
  return {
    videoModel: video?.id || recommendation || '',
    imageModel: preferredAdaptImageModel(list.imageModel, '3:4') || preferredAdaptImageModel(list.imageModel),
    audioModel: pick(list.audioModel, 'opendesign:byteplus-tts-2')?.id || '',
    audioSyncMode: video?.supportsAudioOutput ? 'native' : 'tts',
    directVideo: requiresDirect(video) || undefined,
    burnSubtitles: true,
    ...reviewOptions('review'),
  };
}

export function modelOption(m: ModelDescriptor) {
  const price = m.priceLabel && !['OpenDesign Cloud', 'TBD'].includes(m.priceLabel) ? m.priceLabel : '价格未知';
  const duration = m.modality === 'video' && durationLabel(shootingDurations(m));
  const label = [m.displayName, requiresDirect(m) && '仅文生视频', duration, m.modality === 'video' && m.supportsAudioOutput && '支持原声', price]
    .filter(Boolean).join(' · ');
  return { value: m.id, shortLabel: m.displayName, label };
}

const AUTO = '__adapt_auto__';
function autoOption(model?: ModelDescriptor) {
  return { value: AUTO, label: model ? '智能推荐 · ' + model.displayName : '暂无匹配的推荐模型',
    shortLabel: '智能推荐', disabled: !model };
}

export function ScriptVideoModel({ models, defaultId, value, busy, onChange }: {
  models: ModelDescriptor[];
  defaultId: string;
  value?: string;
  busy: boolean;
  onChange: (id?: string) => void;
}) {
  return (
    <SelectDropdown size="sm" placement="top-start" searchableModel={{ defaultId: AUTO, historyKey: 'adapt-videoModel' }}
      ariaLabel="视频模型" testId="adapt-source-video-model" value={value ?? AUTO}
      disabled={busy || !models.length} placeholder={models.length ? '请重新选择模型' : '暂无可用模型'}
      options={[autoOption(models.find(m => m.id === defaultId)), ...models.map(modelOption)]}
      onValueChange={id => onChange(id === AUTO ? undefined : id)} />
  );
}

export function fitsScene(model: ModelDescriptor | undefined, durations: number[]) {
  const available = shootingDurations(model);
  return supportsTimedTakes(model) && durations.every(d => available.includes(d));
}

export function ProductionSettings({ list, value, onChange, locked, sourceLocked, busy, stage, sceneDurations, onOpenDraft, excluded, liveCast }: {
  list: Catalog;
  value: AdaptProductionSettings;
  onChange: (next: AdaptProductionSettings) => void;
  locked?: boolean;
  sourceLocked?: boolean;
  busy?: boolean;
  stage: 'draft' | 'prod';
  sceneDurations?: number[];
  onOpenDraft?: () => void;
  excluded?: string[];
  liveCast?: boolean;
}) {
  const portal = use(PortalContainer);
  const direct = Boolean(value.directVideo);
  const native = value.audioSyncMode === 'native';
  const video = list.videoModel.find(m => m.id === value.videoModel);
  const needsReplan = (m: ModelDescriptor) => !!sceneDurations && supportsTimedTakes(m) && !fitsScene(m, sceneDurations);
  const recommended = recommendProductionVideo(list.videoModel, {
    durations: sceneDurations, direct, liveCast, requireFrames: !direct, requireAudio: native,
    preferredId: value.videoModelMode === 'auto' ? video?.id : undefined, excluded,
  });
  const isExcluded = (id: string) => Boolean(excluded?.includes(id));
  const isModelIneligible = (m: ModelDescriptor) =>
    isExcluded(m.id) || (locked && native && !m.supportsAudioOutput) || (direct && !supportsDirectVideo(m)) ||
    (sourceLocked && !direct && requiresDirect(m)) || (!!sceneDurations && !supportsTimedTakes(m)) ||
    (needsReplan(m) && stage === 'prod');
  const currentExcluded = Boolean(video && isExcluded(video.id));
  const currentIneligible = Boolean(video && isModelIneligible(video));
  const defaults = productionDefaults(list);
  const showAuto = value.videoModelMode === 'auto' && video && !currentIneligible;
  // A paused auto plan may have a different recommendation. Leave both the
  // new recommendation and the current model available for explicit selection.
  const autoValue = recommended && recommended.id !== video?.id ? '' : AUTO;
  const field = (key: keyof Catalog, title: string) => (
    <div className="adp-setting-line">
      <span>{title}</span>
      <SelectDropdown size="sm" searchableModel={{ defaultId: key === 'videoModel' ? AUTO : defaults[key], historyKey: 'adapt-' + key }} ariaLabel={title}
        testId={`adapt-${stage}-${key.replace('Model', '')}-model`}
        value={key === 'videoModel' && showAuto ? autoValue : value[key]} disabled={busy || !list[key].length}
        placeholder={key === 'videoModel' && showAuto ? video.displayName : '暂无可用模型'}
        options={[...(key === 'videoModel' ? [autoOption(recommended)] : []), ...list[key].map(m => {
          const option = modelOption(m);
          if (key !== 'videoModel') return option;
          const replan = needsReplan(m);
          const excludedModel = isExcluded(m.id);
          return {
            ...option,
            label: excludedModel ? '套餐不含 · ' + option.label : replan ? '需重排 · ' + option.label : option.label,
            disabled: isModelIneligible(m),
          };
        })]}
        onValueChange={id => {
          const next = { ...value, [key]: id };
          if (key === 'videoModel') {
            const model = id === AUTO ? recommended : list.videoModel.find(m => m.id === id);
            if (!model) return;
            next.videoModel = model.id;
            next.videoModelMode = id === AUTO ? 'auto' : 'fixed';
            if (!model?.supportsAudioOutput) next.audioSyncMode = 'tts';
            if (requiresDirect(model)) next.directVideo = true;
          }
          onChange(next);
        }}
      />
    </div>
  );
  return (
    <Popover>
      <PopoverTrigger render={
        <Button type="button" size="md" variant="ghost" disabled={busy} icon={<SlidersHorizontal size={14} />}
          data-testid={`adapt-${stage}-settings-btn`} aria-label="模型与声音设置">
          {showAuto && '智能推荐 · '}{video?.displayName || '模型设置'}{currentIneligible && '（需更换）'}{direct && ' · 文生视频'} · {native ? '原声' : '配音'}{value.burnSubtitles ? ' · 硬字幕' : ''}
        </Button>
      } />
      <PopoverContent container={portal} placement={stage === 'draft' ? 'top-start' : 'bottom-end'} arrow={false}
        sideOffset={8} positionerClassName="otv-od-positioner" className="otv-popover adp-production-settings">
        {(direct || (!sourceLocked && supportsDirectVideo(video))) && (
          <div className="adp-setting-line">
            <span>画面</span>
            <Tabs variant="pill" size="sm" value={direct ? 'direct' : 'frames'}
              onValueChange={v => onChange({ ...value, directVideo: v === 'direct' })}>
              <TabsList aria-label="画面来源"><TabsIndicator />
                <TabsTrigger value="frames" disabled={busy || sourceLocked || requiresDirect(video)}>首帧生视频</TabsTrigger>
                <TabsTrigger value="direct" disabled={busy || sourceLocked || !supportsDirectVideo(video)}>文生视频</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        )}
        {!direct && field('imageModel', '生图模型')}
        {field('videoModel', '视频模型')}
        <p className="adp-note">{!video ? '原模型不可用，请重新选择。' :
          currentIneligible
            ? (currentExcluded ? `当前套餐不含 ${video.displayName}` : `${video.displayName} 不适用于当前拍摄设置`) +
              (recommended ? `，可切换至「智能推荐 · ${recommended.displayName}」或其他可用模型。已完成镜头保留。` : '，请重新选择可用模型。已完成镜头保留。')
            : (showAuto ? '智能推荐 · ' : '指定模型 · ') + video.displayName + '。已完成镜头保留，后续拍摄不自动换模型。'}</p>
        <div className="adp-setting-line">
          <span>声音</span>
          <Tabs variant="pill" size="sm" value={value.audioSyncMode}
            onValueChange={v => onChange({ ...value, audioSyncMode: v === 'native' ? 'native' : 'tts' })}>
            <TabsList aria-label="声音模式"><TabsIndicator />
              <TabsTrigger value="native" disabled={busy || locked || !video?.supportsAudioOutput}>原生音画</TabsTrigger>
              <TabsTrigger value="tts" disabled={busy || locked || !!sceneDurations}>独立配音</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        {!native && field('audioModel', '配音模型')}
        <div className="adp-setting-line">
          <span>画面字幕</span>
          <Tabs variant="pill" size="sm" value={value.burnSubtitles ? 'on' : 'off'}
            onValueChange={v => onChange({ ...value, burnSubtitles: v === 'on' })}>
            <TabsList aria-label="画面字幕"><TabsIndicator />
              <TabsTrigger value="on" disabled={busy}>烧录硬字幕</TabsTrigger>
              <TabsTrigger value="off" disabled={busy}>关闭</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <div className="adp-setting-line">
          <span>成片审片</span>
          <Tabs variant="pill" size="sm" value={!value.autoFilmReview ? 'off' : value.autoRetake ? 'retake' : 'review'}
            onValueChange={v => onChange({ ...value, ...reviewOptions(v) })}>
            <TabsList aria-label="自动审片"><TabsIndicator />
              <TabsTrigger value="off" disabled={busy}>关闭</TabsTrigger>
              <TabsTrigger value="review" disabled={busy}>仅审片</TabsTrigger>
              <TabsTrigger value="retake" disabled={busy}>审片并补拍</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <p className="adp-note">
          {reviewNotice(value)}
          {sceneDurations ? `最长一段 ${Math.max(...sceneDurations)} 秒。连续表演需使用原声，时长不匹配可另存重排。` :
            locked ? '已有视频或配音，切换声音模式需回到上一步重新开拍。' :
            !video?.supportsAudioOutput ? '该模型没有原声能力标记，将使用独立配音。' :
            native ? '视频模型直接说出台词，实际口型和音色以试拍为准。' : '独立生成配音，合成时关闭视频原声。'}
          {stage === 'prod' ? '模型用于待拍和重拍，字幕在下次合成时生效。' : ''}
        </p>
        {onOpenDraft && list.videoModel.some(needsReplan) && (
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onOpenDraft}
            data-testid="adapt-back-to-replan">回到剧本换模型重排</Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
