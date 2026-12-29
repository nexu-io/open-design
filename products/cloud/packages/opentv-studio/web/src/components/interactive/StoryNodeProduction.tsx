import { useId, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Divider } from 'open-design-ui/divider';
import { Input } from 'open-design-ui/input';
import { InputNumber } from 'open-design-ui/input-number';
import RiArrowGoBackLine from 'open-design-ui/icons/arrow-go-back-line';
import RiVideoAddLine from 'open-design-ui/icons/video-add-line';
import { getIncomingParentNodeIds, getStoryNodeProductionStage, resolveBranchInteraction } from '@shared/interactive-engine';
import type {
  BranchInteractionMode, InteractiveStoryDocument, StoryBranchInteraction, StoryCharacterActor,
  StoryChoiceZone, StoryNode, StoryNodeGenerateRequest,
} from '@shared/interactive-types';
import type { AssetItem } from '@shared/types';
import { api } from '@/api/client';
import { storyMediaUrl } from '@/api/interactive';
import { SelectDropdown, type SelectDropdownOption } from '@/components/common/SelectDropdown';
import { modelOption, useProductionModels } from '@/components/remake/ProductionSettings';
import type { InteractivePlayerCopy } from '@/i18n/interactive-player';
import type { StoryNodeInspectorProps } from './StoryNodeInspector';

export type Fields = { story: InteractiveStoryDocument; copy: InteractivePlayerCopy };
export type Editor = Fields & { node: StoryNode; update: (patch: Partial<StoryNode>) => void };

export function StoryText({ label, value, change, multiline, testId }: {
  label: string; value?: string; change: (text: string) => void; multiline?: boolean; testId?: string;
}) {
  return <label className="otv-ig-field">{label}
    {multiline ? <textarea data-testid={testId} rows={3} value={value ?? ''} onChange={event => change(event.target.value)} />
      : <Input size="small" data-testid={testId} value={value ?? ''} onChange={event => change(event.target.value)} />}
  </label>;
}

export function StoryNumber({ label, value, change, min, max, step = 'any', clear }: {
  label: string; value?: number; change: (next: number) => void; min?: number; max?: number;
  step?: number | 'any'; clear?: () => void;
}) {
  const id = useId();
  const numericStep = typeof step === 'number' ? step : undefined;
  const precision = step === 'any' ? 4 : step === 1 ? 0 : undefined;
  return <div className="otv-ig-field">
    <label htmlFor={id}>{label}</label>
    <InputNumber
      id={id}
      size="small"
      controls={false}
      min={min}
      max={max}
      step={numericStep}
      precision={precision}
      value={typeof value === 'number' && Number.isFinite(value) ? value : null}
      onValueChange={next => {
        if (next === null) {
          clear?.();
          return;
        }
        if (!Number.isFinite(next)) return;
        const number = step === 1 ? Math.round(next) : next;
        change(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, number)));
      }}
    />
  </div>;
}

export function Select<Value extends string>({ label, value, options, change, testId }: {
  label: string; value: Value; options: Partial<Record<Value, string>>; change: (next: Value) => void; testId?: string;
}) {
  const items: SelectDropdownOption[] = Object.keys(options).map(key => ({
    value: key,
    label: options[key as Value] ?? key,
  }));
  return <div className="otv-ig-field">
    <span>{label}</span>
    <SelectDropdown
      testId={testId}
      variant="outline"
      size="sm"
      ariaLabel={label}
      value={value}
      options={items}
      style={{ width: '100%' }}
      menuStyle={{ maxWidth: 280 }}
      onValueChange={next => change(next as Value)}
    />
  </div>;
}

type Point = Pick<StoryChoiceZone, 'xPct' | 'yPct'>;

export function Coordinates({ point, change, copy }: {
  copy: InteractivePlayerCopy; point: Point; change: (point: Point) => void;
}) {
  return <>
    <StoryNumber label={copy.xPercent} min={0} max={100} value={point.xPct} change={xPct => change({ ...point, xPct })} />
    <StoryNumber label={copy.yPercent} min={0} max={100} value={point.yPct} change={yPct => change({ ...point, yPct })} />
  </>;
}

export function BranchEditor({ story, node, copy, branch, change }: Fields & {
  node: StoryNode; branch: ReturnType<typeof resolveBranchInteraction>;
  change: (patch: Partial<StoryBranchInteraction>) => void;
}) {
  const [selected, select] = useState<string | null>(node.choices[0].id);
  const { mode, dropTarget, actor, zones } = branch;
  function distribute() {
    const defaults = resolveBranchInteraction(story, { ...node, branchInteraction: undefined });
    change({ zones: defaults.zones.map(({ xPct, yPct }, index) => ({ ...zones[index], xPct, yPct })) });
  }
  const walk = mode === 'character_walk';
  const extra = walk ? { xPct: actor.startX, yPct: actor.startY } : mode === 'prop_drag' ? dropTarget : null;
  const active = selected === null && extra ? null : zones.find(zone => zone.choiceId === selected)?.choiceId ?? zones[0].choiceId;
  const editActor = (patch: Partial<StoryCharacterActor>) => change({ actor: { ...actor, ...patch } });
  const moveExtra = ({ xPct, yPct }: Point) => walk ? editActor({ startX: xPct, startY: yPct })
    : change({ dropTarget: { ...dropTarget, xPct, yPct } });
  const { media } = node;
  const poster = storyMediaUrl(story.projectId, media.posterPath, media.posterUrl);
  const src = storyMediaUrl(story.projectId, media.assetPath, media.url);
  const backdrop = poster || (media.kind !== 'video' && src);
  const frame = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' } as const;
  function dot(id: string | null, point: Point, label: string, text: string) {
    return <Button key={id} size="xs" variant={id === active ? 'primary' : 'secondary'} aria-pressed={id === active}
      aria-label={label} title={label} onClick={event => { event.stopPropagation(); select(id); }}
      style={{ position: 'absolute', left: `${point.xPct}%`, top: `${point.yPct}%`, transform: 'translate(-50%, -50%)',
        width: 24, height: 24, padding: 0, borderRadius: 'var(--otv-radius-pill)',
        outline: id === active ? '2px solid var(--otv-focus)' : '1px solid var(--otv-border)' }}>{text}</Button>;
  }
  return <section className="otv-ig-block">
    <strong>{copy.interactionStyle}</strong>
    <Select<BranchInteractionMode> label={copy.mode} testId="inspector-branch-mode" value={mode}
      options={copy.branchModes}
      change={next => change({ mode: next,
        ...(next === 'character_walk' && { actor }), ...(next === 'prop_drag' && { dropTarget }) })} />
    {mode !== 'drama_buttons' && <>
      <StoryText label={copy.prompt} testId="inspector-branch-prompt" value={branch.promptText}
        change={promptText => change({ promptText })} />
      <small>{copy.placeMarker}</small>
      <div data-testid="inspector-branch-stage" style={{ position: 'relative', cursor: 'crosshair', margin: 'var(--od-space-12) auto',
        width: story.aspectRatio === '9:16' ? 'min(100%, 150px)' : '100%', aspectRatio: story.aspectRatio.replace(':', '/'),
        background: 'var(--otv-accent-soft)', borderRadius: 'var(--otv-radius-md)' }}
        onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return;
          const clampPct = (raw: number) => Math.min(100, Math.max(0, Math.round(raw)));
          const point = { xPct: clampPct((event.clientX - rect.left) * 100 / rect.width),
            yPct: clampPct((event.clientY - rect.top) * 100 / rect.height) };
          if (active === null) moveExtra(point);
          else change({ zones: zones.map(zone => zone.choiceId === active ? { ...zone, ...point } : zone) });
        }}>
        {backdrop ? <img src={backdrop} alt="" draggable={false} style={frame} />
          : src && <video src={src} muted playsInline preload="metadata" style={frame} />}
        {zones.map((zone, index) => dot(zone.choiceId, zone, node.choices[index].label, String(index + 1)))}
        {extra && dot(null, extra, walk ? copy.actorStart : copy.dropTarget, walk ? 'A' : '◎')}
      </div>
      <Button size="xs" variant="outline" onClick={distribute}>
        {copy.autoArrange}
      </Button>
      {walk && <>
        <div className="otv-ig-pair">
          <StoryText label={copy.actorName} value={actor.name} change={name => editActor({ name })} />
          <Select label={copy.avatar} value={actor.avatarStyle ?? 'umbrella_traveler'}
            options={copy.avatars}
            change={avatarStyle => editActor({ avatarStyle })} />
        </div>
        <StoryNumber label={copy.dwellMs} min={150} max={3000} step={1}
          value={branch.confirmDwellMs} change={confirmDwellMs => change({ confirmDwellMs })} />
        <strong>{copy.actorStart}</strong>
      </>}
      {mode === 'prop_drag' && <StoryText label={copy.dropTarget} value={dropTarget.label}
        change={label => change({ dropTarget: { ...dropTarget, label } })} />}
      {extra && <div className="otv-ig-pair"><Coordinates copy={copy} point={extra} change={moveExtra} /></div>}
      <Checkbox
        className="otv-ig-checkbox"
        checked={branch.allowButtonFallback !== false}
        onChange={event => change({ allowButtonFallback: event.target.checked })}
      >
        {copy.showChoiceButtons}
      </Checkbox>
    </>}
  </section>;
}

const STORY_DEFAULT = '__story_default__';

function Production({ editor, disabled, onGenerate }: {
  editor: Editor;
  disabled: boolean;
  onGenerate: (request: StoryNodeGenerateRequest) => Promise<void>;
}) {
  const { story, node, update, copy } = editor;
  const { characterIds = [] } = node;
  const models = useProductionModels();
  const [image, setImage] = useState(STORY_DEFAULT);
  const [video, setVideo] = useState(STORY_DEFAULT);
  const [duration, setDuration] = useState<number>();
  const [parentId, setParentId] = useState<string>();
  const [inherit, setInherit] = useState<boolean>();
  const [useReferences, setUseReferences] = useState(true);
  const [target, setTarget] = useState<StoryNodeGenerateRequest['target']>();
  const promptSource = node.dialogue?.trim() || node.summary?.trim();
  const hasReferences = story.cast?.some(member =>
    characterIds.includes(member.id) && (member.referenceAssetPath || member.referenceUrl)) ?? false;
  const incoming = new Set(getIncomingParentNodeIds(story, node.id));
  const parents = story.nodes.filter(item => incoming.has(item.id));
  const hasMedia = (item: StoryNode) => getStoryNodeProductionStage(item) !== 'draft';
  const parent = parents.find(item => item.id === parentId) ?? parents.find(hasMedia) ?? parents[0];
  const continuing = !!parent && hasMedia(parent) && (inherit ?? true);
  const durationSec = duration ?? story.production?.defaultDurationSec ?? 5;
  const modelField = (kind: 'image' | 'video', label: string) => (
    <div className="otv-ig-field">
      <span>{label}</span>
      <SelectDropdown variant="outline" ariaLabel={label} testId={`inspector-${kind}-model`}
        value={kind === 'image' ? image : video} onValueChange={kind === 'image' ? setImage : setVideo}
        menuStyle={{ maxWidth: 'min(420px, 90vw)' }}
        options={[{ value: STORY_DEFAULT, label: copy.defaultModel },
          ...models[kind === 'image' ? 'imageModel' : 'videoModel'].map(modelOption)]} />
    </div>
  );
  async function generate(kind: StoryNodeGenerateRequest['target']) {
    const model = kind === 'image' ? image : video;
    setTarget(kind);
    try {
      await onGenerate({
        nodeId: node.id, target: kind,
        ...(model !== STORY_DEFAULT && { model }),
        ...(kind === 'video' && { durationSec }),
        inheritParentLastFrame: continuing,
        ...(continuing && { parentNodeId: parent.id }),
        useCastReferences: hasReferences && useReferences,
      });
    } finally {
      setTarget(undefined);
    }
  }
  return <section className="otv-ig-block">
    <header>
      <strong>{copy.generate}</strong>
      {promptSource && <Button size="xs" variant="ghost" onClick={() => update({ visualPrompt: promptSource })}>
        {copy.useDialogue}
      </Button>}
    </header>
    <StoryText label={copy.visualPrompt} multiline testId="inspector-visual-prompt"
      value={node.visualPrompt} change={visualPrompt => update({ visualPrompt })} />
    {!!story.cast?.length && <div className="otv-ig-field">
      <span>{copy.cast}</span>
      <div className="otv-ig-cast-chips">
        {story.cast.map(member => {
          const checked = characterIds.includes(member.id);
          const src = storyMediaUrl(story.projectId, member.referenceAssetPath, member.referenceUrl);
          return <Button key={member.id} size="xs" variant="outline" aria-pressed={checked}
            onClick={() => update({ characterIds: checked
              ? characterIds.filter(id => id !== member.id) : [...characterIds, member.id] })}>
            {src && <img className="otv-ig-cast-thumb" src={src} alt="" />}
            <span className="otv-ig-ellipsis">{member.name}</span>
          </Button>;
        })}
      </div>
    </div>}
    {modelField('image', copy.imageModel)}
    <div className="otv-ig-video-settings">
      {modelField('video', copy.videoModel)}
      <Select label={copy.length} value={String(durationSec)}
        options={{ ...copy.durations, [durationSec]: copy.seconds(durationSec) }}
        change={value => setDuration(Number(value))} />
    </div>
    {(parent && hasMedia(parent) || hasReferences) && <div className="otv-ig-continuity">
      {parent && hasMedia(parent) && <>
        <Checkbox
          className="otv-ig-checkbox"
          checked={continuing}
          onChange={event => setInherit(event.target.checked)}
        >
          {copy.continueScene}
        </Checkbox>
        {parents.filter(hasMedia).length > 1 && <SelectDropdown variant="outline" ariaLabel={copy.previousScene}
          value={parent.id} onValueChange={setParentId} menuStyle={{ maxWidth: 300 }}
          options={parents.filter(hasMedia).map(item => ({ value: item.id, label: `${item.code} · ${item.title}` }))} />}
        {continuing && <span className="otv-ig-chip">{copy.from} {parent.code} · {parent.title}</span>}
      </>}
      {hasReferences && (
        <Checkbox
          className="otv-ig-checkbox"
          checked={useReferences}
          onChange={event => setUseReferences(event.target.checked)}
        >
          {copy.usePortraits}
        </Checkbox>
      )}
    </div>}
    <div className="otv-ig-production-actions">
      <Button size="sm" variant="secondary" data-testid="inspector-gen-image" disabled={disabled}
        loading={target === 'image'} onClick={() => generate('image')}>{copy.generateImage}</Button>
      <Button size="sm" variant="primary" data-testid="inspector-gen-video" disabled={disabled}
        loading={target === 'video'} onClick={() => generate('video')}>{copy.generateVideo}</Button>
    </div>
  </section>;
}

export function Media({ editor, props }: { editor: Editor; props: StoryNodeInspectorProps }) {
  const { node, story, copy, update } = editor;
  const { onRenderNodeVideo, onGenerateNodeMedia, onLinkNodeToCanvas, onSyncNodeFromCanvas } = props;
  const stage = getStoryNodeProductionStage(node);
  const stages = copy.stages;
  const { media } = node;
  const [working, setWorking] = useState(false);
  const pending = working || !!props.generating;
  const [error, setError] = useState('');
  const kinds = copy.mediaKinds;
  const assets = props.projectAssets.filter(asset => (asset.kind === 'image' || asset.kind === 'video') && asset.projectId === story.projectId);
  const src = storyMediaUrl(story.projectId, media.assetPath, media.url);
  const poster = storyMediaUrl(story.projectId, media.posterPath, media.posterUrl);
  const usage = media.assetPath ? story.nodes.filter(item => item.media.assetPath === media.assetPath).length : 0;
  const setDuration = (durationMs: number) => update({ media: { ...media, durationMs: Math.max(1, Math.round(durationMs)) } });
  const out = (time?: number) => time != null && (time > media.durationMs || time < 0);
  const issues = props.validation?.issues.filter(issue => issue.nodeId === node.id && issue.code === 'timing_out_of_bounds') ?? [];
  // Generation can repair timing after the swap report is captured.
  const bounds: string[] = [];
  for (const item of node.events) {
    const times = [item.triggerAtMs, item.endAtMs].filter((t): t is number => out(t));
    if (times.length) bounds.push(`${item.label || copy.eventNames[item.kind]} · ${times.map(copy.timestamp).join(' / ')}`);
  }
  const choiceTime = node.choiceTrigger?.triggerAtMs;
  if (out(choiceTime) && choiceTime != null) bounds.push(`${copy.choices} · ${copy.timestamp(choiceTime)}`);
  async function run(action: () => Promise<void>) {
    setWorking(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : copy.operationFailed);
    } finally {
      setWorking(false);
    }
  }
  async function swap(asset: AssetItem) {
    const { kind, relativePath: assetPath } = asset;
    if (kind !== 'video' && kind !== 'image') return;
    let durationMs = media.durationMs;
    if (kind === 'video') {
      const seconds = asset.durationSec || (await api.probeMedia(story.projectId, assetPath)).durationSec;
      if (!(seconds > 0 && Number.isFinite(seconds))) throw new Error(copy.noDuration);
      durationMs = Math.max(1, Math.round(seconds * 1000));
    }
    await props.onSwapMedia(node.id, {
      kind, assetPath, durationMs, url: storyMediaUrl(story.projectId, assetPath, asset.url),
      audioPath: media.audioPath, audioUrl: media.audioUrl, sourceCanvasId: media.sourceCanvasId,
      sourceCanvasNodeId: media.sourceCanvasNodeId, sourceShotId: media.sourceShotId,
    });
  }
  return <>
    <header>
      <span className="otv-ig-chip" data-stage={stage}>{stages[stage]}</span>
      <strong>{copy.media} · {kinds[media.kind]}</strong>
      {usage > 1 && <span className="otv-ig-chip" data-severity="warning">{copy.usedBy(usage)}</span>}
    </header>
    <div className="otv-ig-media">
      {media.kind === 'video' && src ? <video controls playsInline muted preload="metadata" src={src} poster={poster || undefined} />
        : src || poster ? <img src={src || poster} alt={node.title} /> : <span>{node.title}</span>}
    </div>
    {onGenerateNodeMedia && <Production editor={editor} disabled={pending}
      onGenerate={request => run(() => onGenerateNodeMedia(request))} />}
    {(onLinkNodeToCanvas || (media.sourceCanvasNodeId && onSyncNodeFromCanvas)) && <section className="otv-ig-block">
      <header>
        <strong>{copy.canvasEditing}</strong>
        {media.sourceCanvasNodeId && <span className="otv-ig-chip" data-severity="success">
          {copy.linked}
        </span>}
      </header>
      {onLinkNodeToCanvas && <Button size="sm" variant="outline" disabled={pending} data-testid="inspector-link-canvas"
        onClick={() => run(() => onLinkNodeToCanvas(node.id, 'video'))}>{copy.editOnCanvas}</Button>}
      {media.sourceCanvasNodeId && onSyncNodeFromCanvas && <Button size="sm" variant="secondary" disabled={pending}
        data-testid="inspector-sync-canvas" onClick={() => run(() => onSyncNodeFromCanvas(node.id))}>
        {copy.syncCanvas}
      </Button>}
    </section>}
    <Divider />
    <strong>{copy.mediaDuration}</strong>
    {media.kind !== 'video' && onRenderNodeVideo && <Button size="sm" variant="secondary" icon={<RiVideoAddLine />}
      data-testid="inspector-render-video" disabled={pending} onClick={() => run(() => onRenderNodeVideo(node.id))}>
      {copy.renderPreview}
    </Button>}
    <StoryNumber label={copy.durationSeconds} min={0.1} value={Number((media.durationMs / 1000).toFixed(2))}
      change={seconds => setDuration(seconds * 1000)} />
    <div className="otv-ig-field">
      <span>{copy.replaceMedia}</span>
      <SelectDropdown
        variant="outline"
        size="sm"
        ariaLabel={copy.replaceMedia}
        value=""
        disabled={pending || !assets.length}
        placeholder={assets.length ? copy.chooseAsset : copy.noAssets}
        style={{ width: '100%' }}
        menuStyle={{ maxWidth: 300 }}
        options={assets.map(asset => ({
          value: asset.id,
          label: asset.durationSec ? `${asset.name} · ${copy.seconds(asset.durationSec)}` : asset.name,
        }))}
        onValueChange={assetId => {
          const asset = assets.find(item => item.id === assetId);
          if (asset) void run(() => swap(asset));
        }}
      />
    </div>
    {media.previousMedia && <Button size="xs" variant="outline" icon={<RiArrowGoBackLine />} disabled={pending}
      onClick={() => run(() => props.onRevertMedia(node.id))}>{copy.undoReplace}</Button>}
    {(media.kind === 'placeholder' || media.kind === 'storyboard') && (
      <Checkbox
        className="otv-ig-checkbox"
        checked={!!media.placeholderConfirmed}
        onChange={input => update({ media: { ...media, placeholderConfirmed: input.target.checked } })}
      >
        {copy.allowStoryboard}
      </Checkbox>
    )}
    {(bounds.length > 0 || issues.length > 0) && <div className="otv-ig-block" role="alert" data-severity="error">
      <strong>{copy.timingOutOfBounds}</strong>
      {(bounds.length ? bounds : issues.map(issue => issue.message)).map((text, index) => <div key={index}>{text}</div>)}
      <Button size="xs" variant="secondary" disabled={pending} onClick={() => run(() => props.onFixTiming(node.id))}>
        {copy.fixTiming}
      </Button>
    </div>}
    {error && <div role="alert">{error}</div>}
  </>;
}
