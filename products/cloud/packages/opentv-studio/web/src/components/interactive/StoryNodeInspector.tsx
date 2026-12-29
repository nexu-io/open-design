import { useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Divider } from 'open-design-ui/divider';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiFileCopyLine from 'open-design-ui/icons/file-copy-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import { getInteractivePlayerCopy, type InteractivePlayerCopy } from '@/i18n/interactive-player';
import { resolveBranchInteraction } from '@shared/interactive-engine';
import type {
  InteractiveStoryDocument, MediaSwapReport, StoryBranchInteraction,
  StoryChoice, StoryChoiceZone, StoryConditionGroup, StoryEffect,
  StoryMediaSnapshot, StoryNode, StoryNodeGenerateRequest, StoryTimedEvent, StoryVariableDef, ValidationReport,
} from '@shared/interactive-types';
import type { AssetItem } from '@shared/types';
import { SelectDropdown, type SelectDropdownOption } from '@/components/common/SelectDropdown';
import {
  BranchEditor, Coordinates, Media, Select, StoryNumber, StoryText, type Editor, type Fields,
} from './StoryNodeProduction';

export interface StoryNodeInspectorProps {
  story: InteractiveStoryDocument;
  node: StoryNode | null;
  validation: ValidationReport | null;
  projectAssets: AssetItem[];
  lastSwapReport?: MediaSwapReport | null;
  onChangeStory: (next: InteractiveStoryDocument) => void;
  onSwapMedia: (nodeId: string, media: StoryMediaSnapshot) => Promise<void>;
  onRevertMedia: (nodeId: string) => Promise<void>;
  onFixTiming: (nodeId: string) => Promise<void>;
  initialTab?: 'basic' | 'media' | 'choices' | 'events';
  generating?: boolean;
  onGenerateNodeMedia?: (req: StoryNodeGenerateRequest) => Promise<void>;
  onLinkNodeToCanvas?: (nodeId: string, nodeType?: 'image' | 'video') => Promise<void>;
  onSyncNodeFromCanvas?: (nodeId: string) => Promise<void>;
  onRenderNodeVideo?: (nodeId: string) => Promise<void>;
  onPlayFromNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onDuplicateNode: (nodeId: string) => void;
  locale: 'zh-CN' | 'en-US';
}

export { StoryNumber, StoryText };
export { englishIssues } from '@/i18n/interactive-player';

function Target({ story, copy, value, change, label }: Fields & {
  value?: string | null; change: (id: string | null) => void; label?: string;
}) {
  const text = label ?? copy.target;
  const options: SelectDropdownOption[] = [
    { value: '', label: copy.none },
    ...(value && !story.nodes.some(node => node.id === value)
      ? [{ value, label: copy.missingTarget, disabled: true }]
      : []),
    ...story.nodes.map(node => ({ value: node.id, label: `${node.code} · ${node.title}` })),
  ];
  return <div className="otv-ig-field">
    <span>{text}</span>
    <SelectDropdown
      variant="outline"
      size="sm"
      ariaLabel={text}
      value={value ?? ''}
      options={options}
      style={{ width: '100%' }}
      menuStyle={{ maxWidth: 300 }}
      onValueChange={next => change(next || null)}
    />
  </div>;
}

export function RemoveItem({ label, remove, disabled }: { label: string; remove: () => void; disabled?: boolean }) {
  return <Button variant="ghost" size="xs" aria-label={label} title={label} icon={<RiDeleteBinLine />}
    disabled={disabled} onClick={remove} />;
}

function VariableInput({ story, copy, id, change }: Fields & { id: string; change: (variable: StoryVariableDef) => void }) {
  const text = copy.stat;
  const options: SelectDropdownOption[] = [
    ...(!story.variables.some(item => item.id === id)
      ? [{ value: id, label: copy.missingStat, disabled: true }]
      : []),
    ...story.variables.map(item => ({ value: item.id, label: item.name })),
  ];
  return <div className="otv-ig-field">
    <span>{text}</span>
    <SelectDropdown
      variant="outline"
      size="sm"
      ariaLabel={text}
      value={id}
      options={options}
      style={{ width: '100%' }}
      menuStyle={{ maxWidth: 260 }}
      onValueChange={nextId => {
        const found = story.variables.find(item => item.id === nextId);
        if (found) change(found);
      }}
    />
  </div>;
}

function ValueInput({ copy, flag, value, change }: {
  copy: InteractivePlayerCopy; flag: boolean; value?: number | boolean; change: (value: number | boolean) => void;
}) {
  const label = copy.value;
  return flag ? <Select label={label} value={value ? 'yes' : 'no'} options={{ yes: copy.yes, no: copy.no }}
    change={next => change(next === 'yes')} /> : <StoryNumber label={label} value={Number(value ?? 0)} change={change} />;
}

function Conditions({ story, copy, group, change }: Fields & {
  group?: StoryConditionGroup; change: (next?: StoryConditionGroup) => void;
}) {
  const clauses = group?.clauses ?? [];
  const mode = group?.mode ?? 'all';
  const first = story.variables[0];
  return <div className="otv-ig-stack">
    {clauses.length > 1 && <Select label={copy.match} value={mode}
      options={{ all: copy.all, any: copy.any }} change={next => change({ mode: next, clauses })} />}
    {clauses.map((clause, index) => {
      const flag = story.variables.find(item => item.id === clause.variableId)?.type === 'boolean';
      const update = (patch: Partial<typeof clause>) => change({ mode, clauses: clauses.with(index, { ...clause, ...patch }) });
      const comparisons = { eq: '=', neq: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤' };
      return <div className="otv-ig-rule" key={index}>
        <VariableInput story={story} copy={copy} id={clause.variableId}
          change={variable => update({ variableId: variable.id, op: 'eq', value: variable.initialValue })} />
        <Select label={copy.compare} value={clause.op}
          options={flag ? { eq: '=', neq: '≠' } : comparisons} change={op => update({ op })} />
        <ValueInput copy={copy} flag={flag} value={clause.value} change={value => update({ value })} />
        <RemoveItem label={copy.removeCondition}
          remove={() => change(clauses.length > 1 ? { mode, clauses: clauses.toSpliced(index, 1) } : undefined)} />
      </div>;
    })}
    <Button size="xs" variant="secondary" icon={<RiAddLine />} disabled={!first} onClick={() => change({
      mode, clauses: [...clauses, { variableId: first.id, op: 'eq', value: first.initialValue }],
    })}>{copy.addCondition}</Button>
  </div>;
}

function Effects({ story, copy, effects = [], change }: Fields & {
  effects?: StoryEffect[]; change: (effects: StoryEffect[]) => void;
}) {
  const first = story.variables[0];
  return <div className="otv-ig-stack">
    {effects.map((effect, index) => {
      const flag = story.variables.find(item => item.id === effect.variableId)?.type === 'boolean';
      const update = (patch: Partial<StoryEffect>) => change(effects.with(index, { ...effect, ...patch }));
      const set = copy.set;
      return <div className="otv-ig-rule" key={index}>
        <VariableInput story={story} copy={copy} id={effect.variableId}
          change={variable => update({ variableId: variable.id, op: 'set', value: variable.initialValue })} />
        <Select label={copy.action} value={effect.op}
          options={flag ? { set, toggle: copy.toggle } : { set, add: '+', sub: '−' }}
          change={op => update({ op, value: op === 'toggle' ? undefined : effect.value ?? (flag ? true : 1) })} />
        {effect.op !== 'toggle' && <ValueInput copy={copy} flag={flag} value={effect.value} change={value => update({ value })} />}
        <RemoveItem label={copy.removeEffect} remove={() => change(effects.toSpliced(index, 1))} />
      </div>;
    })}
    <Button size="xs" variant="secondary" icon={<RiAddLine />} disabled={!first}
      onClick={() => change([...effects, { variableId: first.id, op: 'set', value: first.initialValue }])}>
      {copy.addEffect}
    </Button>
  </div>;
}

function Choices({ story, node, update, copy }: Editor) {
  const trigger = node.choiceTrigger ?? { mode: 'at_end' };
  const setTimer = (patch: Partial<typeof trigger>) => update({ choiceTrigger: { ...trigger, ...patch } });
  const setCountdown = (countdownMs?: number) => setTimer(countdownMs ? { countdownMs }
    : { countdownMs: undefined, timeoutChoiceId: undefined, timeoutTargetNodeId: undefined });
  const { choices } = node;
  const branch = resolveBranchInteraction(story, node);
  const { zones } = branch;
  const spatial = branch.mode !== 'drama_buttons';
  const change = (patch: Partial<StoryBranchInteraction>) => update({
    branchInteraction: { ...node.branchInteraction, mode: branch.mode, zones, ...patch },
  });
  return <>
    <Target story={story} copy={copy} value={node.nextNodeId} change={nextNodeId => update({ nextNodeId })}
      label={copy.nextScene} />
    <Select label={copy.showChoices} value={trigger.mode}
      options={{ at_end: copy.atEnd, at_time: copy.atTime }}
      change={mode => setTimer({ mode, triggerAtMs: mode === 'at_time' ? trigger.triggerAtMs ?? 0 : undefined })} />
    <div className="otv-ig-pair">
      {trigger.mode === 'at_time' && <StoryNumber label={copy.choiceAtSeconds} min={0}
        value={trigger.triggerAtMs != null ? Number((trigger.triggerAtMs / 1000).toFixed(2)) : undefined}
        change={seconds => setTimer({ triggerAtMs: Math.max(0, Math.round(seconds * 1000)) })} />}
      <StoryNumber label={copy.timerSeconds} min={0}
        value={trigger.countdownMs != null ? Number((trigger.countdownMs / 1000).toFixed(2)) : undefined}
        change={seconds => setCountdown(Math.max(0, Math.round(seconds * 1000)))} clear={() => setCountdown()} />
    </div>
    {!!trigger.countdownMs && <>
      <Select label={copy.timeoutChoice} value={trigger.timeoutChoiceId ?? ''}
        options={{ '': copy.goToScene, ...Object.fromEntries(choices.map(choice => [choice.id, choice.label])) }}
        change={id => setTimer({ timeoutChoiceId: id || undefined, timeoutTargetNodeId: undefined })} />
      {!trigger.timeoutChoiceId && <Target story={story} copy={copy} value={trigger.timeoutTargetNodeId}
        label={copy.timeoutTarget} change={timeoutTargetNodeId => setTimer({ timeoutTargetNodeId })} />}
    </>}
    {!!choices.length && <BranchEditor story={story} node={node} copy={copy} branch={branch} change={change} />}
    {choices.map((choice, index) => {
      const edit = (patch: Partial<StoryChoice>) => update({ choices: choices.with(index, { ...choice, ...patch }) });
      const zone = zones[index];
      const editZone = (patch: Partial<StoryChoiceZone>) => change({ zones: zones.with(index, { ...zone, ...patch }) });
      return <section key={choice.id} className="otv-ig-block">
        <header><strong>{copy.choice} {index + 1}</strong>
          <RemoveItem label={copy.removeChoice} remove={() => update({
            choices: choices.toSpliced(index, 1),
            branchInteraction: choices.length > 1 && node.branchInteraction ? { ...node.branchInteraction, zones: zones.toSpliced(index, 1) } : undefined,
            choiceTrigger: trigger.timeoutChoiceId === choice.id ? { ...trigger, timeoutChoiceId: undefined } : node.choiceTrigger,
          })} />
        </header>
        <StoryText label={copy.choiceLabel} value={choice.label} change={label => edit({ label })} />
        {spatial && <div className="otv-ig-pair">
          <Coordinates copy={copy} point={zone} change={editZone} />
          <Select label={copy.icon} value={zone.icon ?? 'flag'}
            options={copy.icons}
            change={icon => editZone({ icon })} />
          <StoryText label={copy.hint} value={zone.hint} change={hint => editZone({ hint })} />
        </div>}
        <Target story={story} copy={copy} value={choice.targetNodeId} change={targetNodeId => edit({ targetNodeId })} />
        <StoryText label={copy.choiceFeedback} value={choice.feedbackText} change={feedbackText => edit({ feedbackText })} />
        <Conditions story={story} copy={copy} group={choice.condition} change={condition => edit({ condition })} />
        {!!choice.condition?.clauses.length && <>
          <Select label={copy.whenLocked} value={choice.lockedMode ?? 'disabled'}
            options={{ hidden: copy.hide, disabled: copy.disableWithHint }}
            change={lockedMode => edit({ lockedMode })} />
          {choice.lockedMode !== 'hidden' && <StoryText label={copy.lockedHint}
            value={choice.lockedHint} change={lockedHint => edit({ lockedHint })} />}
        </>}
        <Effects story={story} copy={copy} effects={choice.effects} change={effects => edit({ effects })} />
      </section>;
    })}
    <Button size="sm" variant="outline" icon={<RiAddLine />} onClick={() => {
      const next = [...choices, { id: crypto.randomUUID(), label: `${copy.choice} ${choices.length + 1}`, targetNodeId: null }];
      update({ choices: next });
    }}>{copy.addChoice}</Button>
  </>;
}

function newEvent(kind: StoryTimedEvent['kind'], copy: InteractivePlayerCopy): StoryTimedEvent {
  const event = { id: crypto.randomUUID(), kind, triggerAtMs: 0 };
  switch (kind) {
    case 'condition_route':
      return { ...event, branches: [{ id: crypto.randomUUID(), targetNodeId: null }] };
    case 'hotspot':
      return { ...event, hotspot: { xPct: 35, yPct: 40, widthPct: 30, heightPct: 20, label: copy.inspect } };
    case 'qte':
      return { ...event, qte: {
        prompt: copy.pressSpace, key: 'Space', requiredTaps: 1, windowMs: 2000,
        successTargetNodeId: null, failTargetNodeId: null,
      } };
    case 'variable_adjust':
      return { ...event, effects: [] };
  }
}

function EventFields({ story, copy, event, edit }: Fields & {
  event: StoryTimedEvent; edit: (patch: Partial<StoryTimedEvent>) => void;
}) {
  const { hotspot, qte, branches = [] } = event;
  if (event.kind === 'variable_adjust') {
    return <Effects story={story} copy={copy} effects={event.effects} change={effects => edit({ effects })} />;
  }
  if (event.kind === 'condition_route') {
    return <>
      {branches.map((branch, index) => {
        const update = (patch: Partial<typeof branch>) => edit({ branches: branches.with(index, { ...branch, ...patch }) });
        return <div key={branch.id} className="otv-ig-stack">
          <Divider />
          <header><strong>{copy.branch} {index + 1}</strong>
            <RemoveItem label={copy.removeBranch} remove={() => edit({ branches: branches.toSpliced(index, 1) })} />
          </header>
          <StoryText label={copy.branchLabel} value={branch.label} change={label => update({ label })} />
          <Target story={story} copy={copy} value={branch.targetNodeId} change={targetNodeId => update({ targetNodeId })} />
          <Checkbox
            className="otv-ig-checkbox"
            checked={!!branch.isFallback}
            onChange={input => edit({
              branches: branches.map(item => ({ ...item, isFallback: item === branch && input.target.checked })),
            })}
          >
            {copy.defaultBranch}
          </Checkbox>
          {!branch.isFallback && <Conditions story={story} copy={copy} group={branch.condition} change={condition => update({ condition })} />}
          <Effects story={story} copy={copy} effects={branch.effects} change={effects => update({ effects })} />
        </div>;
      })}
      <Button variant="outline" size="xs" icon={<RiAddLine />} onClick={() => edit({
        branches: [...branches, { id: crypto.randomUUID(), targetNodeId: null }],
      })}>{copy.addBranch}</Button>
    </>;
  }
  if (hotspot) {
    const update = (patch: Partial<typeof hotspot>) => edit({ hotspot: { ...hotspot, ...patch } });
    return <>
      <StoryText label={copy.hotspotLabel} value={hotspot.label} change={label => update({ label })} />
      <div className="otv-ig-pair">
        <StoryNumber label={copy.xPercent} min={0} max={100 - hotspot.widthPct} value={hotspot.xPct} change={xPct => update({ xPct })} />
        <StoryNumber label={copy.yPercent} min={0} max={100 - hotspot.heightPct} value={hotspot.yPct} change={yPct => update({ yPct })} />
        <StoryNumber label={copy.widthPercent} min={1} max={100 - hotspot.xPct}
          value={hotspot.widthPct} change={widthPct => update({ widthPct })} />
        <StoryNumber label={copy.heightPercent} min={1} max={100 - hotspot.yPct}
          value={hotspot.heightPct} change={heightPct => update({ heightPct })} />
      </div>
      <Checkbox
        className="otv-ig-checkbox"
        checked={!!event.pauseClip}
        onChange={input => edit({ pauseClip: input.target.checked })}
      >
        {copy.pauseUntilClicked}
      </Checkbox>
      <Target story={story} copy={copy} value={hotspot.targetNodeId} change={targetNodeId => update({ targetNodeId })} />
      <StoryText label={copy.hotspotFeedback} value={hotspot.feedbackText} change={feedbackText => update({ feedbackText })} />
      <Effects story={story} copy={copy} effects={hotspot.effects} change={effects => update({ effects })} />
    </>;
  }
  if (qte) {
    const update = (patch: Partial<typeof qte>) => edit({ qte: { ...qte, ...patch } });
    return <>
      <StoryText label={copy.prompt} value={qte.prompt} change={prompt => update({ prompt })} />
      <div className="otv-ig-pair">
        <StoryText label={copy.key} value={qte.key} change={key => update({ key })} />
        <StoryNumber label={copy.taps} min={1} step={1} value={qte.requiredTaps}
          change={requiredTaps => update({ requiredTaps })} />
        <StoryNumber label={copy.windowSeconds} min={0.1} value={Number((qte.windowMs / 1000).toFixed(2))}
          change={seconds => update({ windowMs: Math.max(100, Math.round(seconds * 1000)) })} />
        <StoryNumber label={copy.retries} min={0} step={1} value={qte.maxRetries ?? 0}
          change={maxRetries => update({ maxRetries })} />
      </div>
      <Target story={story} copy={copy} label={copy.success} value={qte.successTargetNodeId}
        change={successTargetNodeId => update({ successTargetNodeId })} />
      <Effects story={story} copy={copy} effects={qte.successEffects} change={successEffects => update({ successEffects })} />
      <Target story={story} copy={copy} label={copy.failure} value={qte.failTargetNodeId}
        change={failTargetNodeId => update({ failTargetNodeId })} />
      <Effects story={story} copy={copy} effects={qte.failEffects} change={failEffects => update({ failEffects })} />
    </>;
  }
  return null;
}

function Events({ story, copy, node, update }: Editor) {
  const [kind, setKind] = useState<StoryTimedEvent['kind']>('variable_adjust');
  const names = copy.eventNames;
  return <>
    <Select label={copy.interactionType} options={names} value={kind} change={setKind} />
    <Button size="sm" variant="outline" icon={<RiAddLine />} onClick={() => update({ events: [...node.events, newEvent(kind, copy)] })}>
      {copy.addInteraction}
    </Button>
    {node.events.map((event, index) => {
      const edit = (patch: Partial<StoryTimedEvent>) => update({ events: node.events.with(index, { ...event, ...patch }) });
      return <section key={event.id} className="otv-ig-block">
        <header><strong>{names[event.kind]} · {index + 1}</strong>
          <RemoveItem label={copy.removeInteraction} remove={() => update({ events: node.events.toSpliced(index, 1) })} />
        </header>
        <StoryText label={copy.name} value={event.label} change={label => edit({ label })} />
        <div className="otv-ig-pair">
          <StoryNumber label={copy.startSeconds} min={0} value={Number((event.triggerAtMs / 1000).toFixed(2))}
            change={seconds => edit({ triggerAtMs: Math.max(0, Math.round(seconds * 1000)) })} />
          {(event.kind === 'hotspot' || event.endAtMs !== undefined) && <StoryNumber label={copy.endSeconds}
            min={Number((event.triggerAtMs / 1000).toFixed(2))}
            value={event.endAtMs != null ? Number((event.endAtMs / 1000).toFixed(2)) : undefined}
            change={seconds => edit({ endAtMs: Math.max(event.triggerAtMs, Math.round(seconds * 1000)) })}
            clear={() => edit({ endAtMs: undefined })} />}
        </div>
        <EventFields story={story} copy={copy} event={event} edit={edit} />
      </section>;
    })}
  </>;
}

function Basics({ editor, onChangeStory }: { editor: Editor; onChangeStory: StoryNodeInspectorProps['onChangeStory'] }) {
  const { node, update, story, copy } = editor;
  const ending = node.ending ?? { id: node.id, kind: 'neutral', title: node.title };
  const entry = node.id === story.startNodeId;
  return <>
    <div className="otv-ig-pair">
      <StoryText label={copy.code} value={node.code} change={code => update({ code })} />
      <Select label={copy.sceneType} value={node.role}
        options={copy.roles}
        change={role => update({ role, ending: role === 'ending' ? ending : undefined })} />
    </div>
    <StoryText label={copy.title} value={node.title} change={title => update({ title })} />
    <Button size="xs" variant="outline" disabled={entry} onClick={() => onChangeStory({ ...story, startNodeId: node.id })}>
      {entry ? copy.openingScene : copy.setOpening}
    </Button>
    <StoryText label={copy.speaker} value={node.speaker} change={speaker => update({ speaker })} />
    <StoryText label={copy.dialogue} multiline value={node.dialogue} change={dialogue => update({ dialogue })} />
    {node.role === 'ending' && <section className="otv-ig-block">
      <StoryText label={copy.endingTitle} value={ending.title} change={title => update({ ending: { ...ending, title } })} />
      <Select label={copy.endingType} value={ending.kind}
        options={copy.endingOptions}
        change={kind => update({ ending: { ...ending, kind } })} />
      <StoryText label={copy.endingDescription} multiline value={ending.summary}
        change={summary => update({ ending: { ...ending, summary } })} />
    </section>}
  </>;
}

export function StoryNodeInspector(props: StoryNodeInspectorProps) {
  const { story, node, onChangeStory, locale } = props;
  const copy = getInteractivePlayerCopy(locale);
  const [tab, setTab] = useState<string>(props.initialTab ?? 'basic');
  if (!node) return <div className="otv-ig-empty">{copy.selectScene}</div>;
  const editor: Editor = {
    story, node, copy, update: patch => onChangeStory({
      ...story, nodes: story.nodes.map(item => item.id === node.id ? { ...item, ...patch } : item),
    }),
  };
  const issues = props.validation?.issues.filter(issue => issue.nodeId === node.id) ?? [];
  const tabs = copy.tabs;
  const disabled = (key: string) => node.role === 'ending' && (
    (key === 'choices' && !node.choices.length && !node.nextNodeId && !node.choiceTrigger)
    || (key === 'events' && !node.events.length)
  );
  const current = disabled(tab) ? 'basic' : tab;
  return <aside className="otv-ig-side" data-testid="story-inspector">
    <header className="otv-ig-actions">
      <Button size="sm" icon={<RiPlayLine />} onClick={() => props.onPlayFromNode(node.id)}>{copy.playHere}</Button>
      <Button variant="ghost" size="xs" icon={<RiFileCopyLine />} aria-label={copy.duplicateScene}
        onClick={() => props.onDuplicateNode(node.id)} />
      <RemoveItem label={copy.deleteScene} remove={() => props.onDeleteNode(node.id)} />
    </header>
    <nav className="otv-ig-tabs">
      {Object.entries(tabs).map(([key, label]) => <Button key={key} size="xs" variant="ghost" aria-pressed={key === current}
        disabled={disabled(key)} onClick={() => setTab(key)}>
        {label}{key === 'media' && issues.some(issue => issue.code === 'timing_out_of_bounds') && ' !'}
      </Button>)}
    </nav>
    <div key={`${node.id}:${current}`} className="otv-ig-scroll">
      {current !== 'media' && issues.map(issue => <div key={issue.id} className="otv-ig-note" data-severity={issue.severity}>
        {copy.issue(issue)}
        {issue.code === 'timing_out_of_bounds' && <Button size="xs" variant="ghost" onClick={() => setTab('media')}>
          {copy.reviewTiming}
        </Button>}
      </div>)}
      {current === 'basic' && <Basics editor={editor} onChangeStory={onChangeStory} />}
      {current === 'media' && <Media editor={editor} props={props} />}
      {current === 'choices' && <Choices {...editor} />}
      {current === 'events' && <Events {...editor} />}
    </div>
  </aside>;
}
