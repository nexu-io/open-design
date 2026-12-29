import { getInteractiveStudioCopy } from '@/i18n/interactive-studio';
import { useState } from 'react';
import { Badge } from 'open-design-ui/badge';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Divider } from 'open-design-ui/divider';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiGitBranchLine from 'open-design-ui/icons/git-branch-line';
import { buildInitialVariables } from '@shared/interactive-engine';
import { STORY_STYLE_PRESETS } from '@shared/interactive-types';
import type {
  StoryCastMember, StoryProductionSettings,
  InteractiveStoryDocument, SimulationResult, StoryNode, StoryVariableDef, StoryVariableMap,
  ValidationReport,
} from '@shared/interactive-types';
import type { AssetItem } from '@shared/types';
import { storyMediaUrl } from '@/api/interactive';
import { SelectDropdown } from '@/components/common/SelectDropdown';
import { modelOption, useProductionModels } from '@/components/remake/ProductionSettings';
import { englishIssues, RemoveItem, StoryNumber, StoryText } from './StoryNodeInspector';

export interface StoryVariablesAndDiagnosticsProps {
  story: InteractiveStoryDocument;
  projectAssets?: AssetItem[];
  validation: ValidationReport | null;
  simulation: SimulationResult | null;
  simulating?: boolean;
  onChangeStory: (next: InteractiveStoryDocument) => void;
  onFocusNode: (nodeId: string) => void;
  onFixTiming: (nodeId: string) => Promise<void>;
  onRunFullSimulation: () => Promise<void>;
  onPlayPath?: (startNodeId: string, initialVars?: StoryVariableMap) => void;
  locale: 'zh-CN' | 'en-US';
}

function Cast({ story, projectAssets, onChangeStory, onFocusNode, locale }: StoryVariablesAndDiagnosticsProps) {
  const copy = getInteractiveStudioCopy(locale).diagnostics;
  const { production = {}, cast = [] } = story;
  const models = useProductionModels();
  const images = (projectAssets ?? []).filter(asset => asset.kind === 'image' && asset.projectId === story.projectId && asset.relativePath);
  const portraits = new Map(images.map(asset => [asset.relativePath, asset]));
  const settings = (patch: Partial<StoryProductionSettings>) => onChangeStory({ ...story, production: { ...production, ...patch } });
  const changeCast = (next: StoryCastMember[]) => onChangeStory({ ...story, cast: next });
  function remove(id: string) {
    onChangeStory({
      ...story, cast: cast.filter(member => member.id !== id),
      nodes: story.nodes.map(node => node.characterIds?.includes(id)
        ? { ...node, characterIds: node.characterIds.filter(key => key !== id) } : node),
    });
  }
  function modelField(key: 'imageModel' | 'videoModel', label: string) {
    const options = models[key].map(modelOption);
    return <div className="otv-ig-field">{label}
      <SelectDropdown variant="outline" ariaLabel={label} value={production[key] ?? ''} disabled={!options.length}
        placeholder={options.length ? copy.selectModel : copy.noModels}
        options={options.length ? [{ value: '', label: copy.automatic }, ...options] : []}
        menuStyle={{ maxWidth: 360 }} onValueChange={id => settings({ [key]: id || undefined })} />
    </div>;
  }
  const preset = copy.style;
  const portraitLabel = copy.portrait;
  const portraitOptions = [{ value: '', label: copy.none },
    ...Array.from(portraits, ([value, asset]) => ({ value, label: asset.name || value }))];
  return <>
    <section className="otv-ig-block">
      <strong>{copy.styleAndModels}</strong>
      <div className="otv-ig-field">{preset}
        <SelectDropdown variant="outline" ariaLabel={preset} value={production.stylePreset ?? ''}
          options={[{ value: '', label: copy.custom },
            ...STORY_STYLE_PRESETS.map(item => ({ value: item.id, label: copy.styleLabel(item) }))]}
          onValueChange={id => settings({ stylePreset: id || undefined })} />
      </div>
      <StoryText label={copy.styleNotes} multiline value={production.stylePrompt}
        change={stylePrompt => settings({ stylePrompt })} />
      {modelField('imageModel', copy.imageModel)}
      {modelField('videoModel', copy.videoModel)}
      <Checkbox
        className="otv-ig-checkbox"
        checked={!!production.generateAudio}
        onChange={event => settings({ generateAudio: event.target.checked })}
      >
        {copy.videoAudio}
      </Checkbox>
    </section>
    <header>
      <strong>{copy.cast} · {cast.length}</strong>
      <Button variant="outline" size="xs" icon={<RiAddLine />} onClick={() => changeCast([...cast, {
        id: crypto.randomUUID(), name: `${copy.character} ${cast.length + 1}`,
      }])}>{copy.addCharacter}</Button>
    </header>
    {cast.map((member, index) => {
      const edit = (patch: Partial<StoryCastMember>) => changeCast(cast.with(index, { ...member, ...patch }));
      const usedBy = story.nodes.filter(node => node.characterIds?.includes(member.id));
      const src = storyMediaUrl(story.projectId, member.referenceAssetPath, member.referenceUrl);
      return <section className="otv-ig-block" key={member.id}>
        <header>
          <strong>{copy.character} {index + 1}</strong>
          <RemoveItem label={copy.removeCharacter} remove={() => remove(member.id)} />
        </header>
        <StoryText label={copy.characterName} value={member.name} change={name => edit({ name })} />
        <StoryText label={copy.appearance} multiline value={member.description}
          change={description => edit({ description })} />
        <div className="otv-ig-field">{portraitLabel}
          <SelectDropdown variant="outline" ariaLabel={portraitLabel} options={portraitOptions}
            value={member.referenceAssetPath || member.referenceUrl || ''} menuStyle={{ maxWidth: 300 }}
            placeholder={copy.outsideLibrary} onValueChange={value => {
              const asset = portraits.get(value);
              edit({ referenceAssetPath: asset?.relativePath || undefined, referenceUrl: asset?.url });
            }} />
        </div>
        {src && <div className="otv-ig-media"><img loading="lazy" src={src} alt={member.name} /></div>}
        {!!usedBy.length && <div className="otv-ig-links">
          <small>{copy.scenes}</small>
          {usedBy.map(node => <Button key={node.id} size="xs" variant="secondary" title={node.title}
            onClick={() => onFocusNode(node.id)}>{node.code}</Button>)}
        </div>}
      </section>;
    })}
  </>;
}

function variableReferences(node: StoryNode) {
  const ids = new Set<string>();
  function include(items?: { variableId: string }[]) {
    items?.forEach(item => ids.add(item.variableId));
  }
  for (const choice of node.choices) {
    include(choice.condition?.clauses);
    include(choice.effects);
  }
  for (const event of node.events) {
    include(event.effects);
    include(event.hotspot?.effects);
    include(event.qte?.successEffects);
    include(event.qte?.failEffects);
    for (const branch of event.branches ?? []) {
      include(branch.condition?.clauses);
      include(branch.effects);
    }
  }
  return ids;
}

function Variables({ story, onChangeStory, onFocusNode, locale }: StoryVariablesAndDiagnosticsProps) {
  const copy = getInteractiveStudioCopy(locale).diagnostics;
  const references = story.nodes.map(node => ({ node, ids: variableReferences(node) }));
  const change = (variables: StoryVariableDef[]) => onChangeStory({ ...story, variables });
  const types = copy.types;
  return <>
    <div className="otv-ig-pair">
      {(['number', 'boolean'] as const).map(type => <Button size="xs" variant="outline" key={type} icon={<RiAddLine />}
        onClick={() => change([...story.variables, {
          id: crypto.randomUUID(), type, name: `${types[type]} ${story.variables.length + 1}`, initialValue: type === 'number' ? 0 : false,
        }])}>{types[type]}</Button>)}
    </div>
    {story.variables.map((variable, index) => {
      const edit = (patch: Partial<StoryVariableDef>) => change(story.variables.with(index, { ...variable, ...patch }));
      const usedBy = references.filter(item => item.ids.has(variable.id));
      const used = usedBy.length > 0;
      return <section className="otv-ig-block" key={variable.id}>
        <header>
          <strong>{types[variable.type]} · {index + 1}</strong>
          <RemoveItem label={copy.removeStat} disabled={used}
            remove={() => change(story.variables.toSpliced(index, 1))} />
        </header>
        <StoryText label={copy.name} value={variable.name} change={name => edit({ name })} />
        {variable.type === 'number' ? <>
          <StoryNumber label={copy.initial} value={Number(variable.initialValue)}
            change={initialValue => edit({ initialValue })} />
          <div className="otv-ig-pair">
            <StoryNumber label={copy.min} value={variable.min} max={variable.max}
              change={min => edit({ min })} clear={() => edit({ min: undefined })} />
            <StoryNumber label={copy.max} value={variable.max} min={variable.min}
              change={max => edit({ max })} clear={() => edit({ max: undefined })} />
          </div>
        </> : (
          <Checkbox
            className="otv-ig-checkbox"
            checked={!!variable.initialValue}
            onChange={input => edit({ initialValue: input.target.checked })}
          >
            {copy.collected}
          </Checkbox>
        )}
        <Checkbox
          className="otv-ig-checkbox"
          checked={!!variable.showInHud}
          onChange={input => edit({ showInHud: input.target.checked })}
        >
          {copy.showViewer}
        </Checkbox>
        {variable.showInHud && <StoryText label={copy.displayName} value={variable.hudLabel}
          change={hudLabel => edit({ hudLabel })} />}
        {used && <div className="otv-ig-links">
          <small>{copy.usedIn}</small>
          {usedBy.map(({ node }) => <Button key={node.id} size="xs" variant="ghost"
            onClick={() => onFocusNode(node.id)}>{node.code}</Button>)}
        </div>}
      </section>;
    })}
  </>;
}

function Diagnostics({ story, validation, onFocusNode, onFixTiming, locale }: StoryVariablesAndDiagnosticsProps) {
  const copy = getInteractiveStudioCopy(locale).diagnostics;
  const [fixing, setFixing] = useState('');
  const [error, setError] = useState('');
  if (!validation) return <div className="otv-ig-empty">{copy.noChecks}</div>;
  const { budgetExceeded, issues, publishable } = validation;
  const errors = issues.filter(issue => issue.severity === 'error').length;
  const shared = validation.stats.sharedMediaAssets;
  const byId = new Map(story.nodes.map(node => [node.id, node]));
  const status = budgetExceeded ? copy.partial
    : publishable ? copy.ready : copy.issues(errors);
  const severityNames = copy.severityNames;
  return <>
    <div className="otv-ig-note" role="status" data-severity={budgetExceeded ? 'warning' : publishable ? 'success' : 'error'}>
      <strong>{status}</strong>
    </div>
    {error && <div role="alert">{error}</div>}
    {(['error', 'warning', 'info'] as const).map(severity => {
      const group = issues.filter(issue => issue.severity === severity);
      if (!group.length) return null;
      return <section className="otv-ig-stack" key={severity}>
        <strong>{severityNames[severity]} · {group.length}</strong>
        {group.map(issue => {
          const node = issue.nodeId ? byId.get(issue.nodeId) : story.nodes[0];
          return <div className="otv-ig-note" key={issue.id} data-severity={severity}>
            <Button size="xs" variant="plain" className="otv-ig-item" disabled={!node} onClick={() => node && onFocusNode(node.id)}>
              <strong>{node && `${node.code} · `}{copy.issueMessage(issue.message, englishIssues[issue.code])}</strong>
              {copy.showFixHint && <span>{issue.fixHint}</span>}
            </Button>
            {issue.code === 'timing_out_of_bounds' && node && <Button variant="secondary" size="xs" loading={fixing === node.id}
              disabled={!!fixing} onClick={async () => {
                setFixing(node.id);
                setError('');
                try {
                  await onFixTiming(node.id);
                } catch (failure) {
                  setError(String(failure));
                } finally {
                  setFixing('');
                }
              }}>{copy.fixTiming}</Button>}
          </div>;
        })}
      </section>;
    })}
    <Divider />
    <strong>{copy.sharedMedia} · {shared.length}</strong>
    {shared.map(item => {
      const label = item.assetPath.startsWith('data:image/svg+xml')
        ? copy.defaultStoryboard
        : item.assetPath.startsWith('data:')
          ? copy.builtInMedia
          : (item.assetPath.split('/').at(-1) || item.assetPath);
      return <div key={item.assetPath} className="otv-ig-block">
        <strong>{label} × {item.nodeIds.length}</strong>
        <div className="otv-ig-links">{item.nodeIds.map(id => <Button key={id} size="xs" variant="secondary"
          onClick={() => onFocusNode(id)}>{byId.get(id)?.code ?? id}</Button>)}</div>
      </div>;
    })}
  </>;
}

function Endings({ story, validation, simulation, simulating, onRunFullSimulation, onPlayPath, onFocusNode, locale }: StoryVariablesAndDiagnosticsProps) {
  const copy = getInteractiveStudioCopy(locale).diagnostics;
  const [error, setError] = useState('');
  const ranges = validation?.endingRanges ?? [];
  const paths = simulation?.enumeratedPaths ?? (simulation?.run ? [simulation.run] : []);
  const codes = new Map(story.nodes.map(node => [node.id, node.code]));
  const display = (value: boolean | number) => typeof value === 'number' ? value : value ? copy.yes : copy.no;
  return <>
    <strong>{copy.endings}</strong>
    {(validation?.budgetExceeded || simulation?.budgetExceeded) &&
      <div className="otv-ig-note" data-severity="warning">{copy.primaryPaths}</div>}
    <div className="otv-ig-table-wrap">
      <table>
        <thead><tr><th>{copy.ending}</th><th>{copy.reachable}</th><th>{copy.paths}</th>
          {story.variables.map(variable => <th key={variable.id}>{variable.name}</th>)}</tr></thead>
        <tbody>{ranges.map(range => <tr key={range.nodeId}>
          <td><Button variant="ghost" size="xs" onClick={() => onFocusNode(range.nodeId)}>{range.endingTitle}</Button></td>
          <td>{!range.reachable && validation?.budgetExceeded ? '?' : display(range.reachable)}</td><td>{range.pathCount}</td>
          {story.variables.map(variable => {
            const values = range.variableRanges[variable.id];
            return <td key={variable.id}>{values ? `[${display(values.min)}, ${display(values.max)}]` : '—'}</td>;
          })}
        </tr>)}</tbody>
      </table>
    </div>
    <Button size="sm" loading={simulating} icon={<RiGitBranchLine />} onClick={async () => {
      setError('');
      try {
        await onRunFullSimulation();
      } catch (failure) {
        setError(String(failure));
      }
    }}>{copy.simulate}</Button>
    {error && <div role="alert">{error}</div>}
    {simulation && <>
      <strong>{copy.reached} {simulation.reachableEndingIds.length}/{simulation.totalEndings}
        {' · '}{paths.length} {copy.pathCount}</strong>
      {paths.map((path, index) => {
        const start = path.nodeSequence[0];
        const initial = path.trace[0]?.beforeVars ?? buildInitialVariables(story.variables);
        const decisions = path.trace.filter(trace => trace.trigger !== 'start' && trace.label).map(trace => trace.label);
        return <Button key={index} className="otv-ig-item otv-ig-path" size="xs" variant="outline"
          disabled={!start || !onPlayPath} onClick={() => onPlayPath?.(start, { ...initial })}>
          <strong><RiPlayLine size={15} /> {index + 1} · {path.ending?.title || path.status}</strong>
          <span>{path.nodeSequence.map(id => codes.get(id) ?? id).join(' → ')}</span>
          {!!decisions.length && <small>{decisions.join(' · ')}</small>}
        </Button>;
      })}
    </>}
  </>;
}

export function StoryVariablesAndDiagnostics(props: StoryVariablesAndDiagnosticsProps) {
  const copy = getInteractiveStudioCopy(props.locale).diagnostics;
  const [tab, setTab] = useState('cast');
  const errors = props.validation?.issues.filter(issue => issue.severity === 'error').length ?? 0;
  const tabs = copy.tabs;
  return <section className="otv-ig-side" data-testid="story-diagnostics">
    <nav className="otv-ig-tabs otv-ig-pair" style={{ display: 'grid' }}>
      {Object.entries(tabs).map(([key, text]) => <Button key={key} variant="ghost" size="xs"
        aria-pressed={tab === key} onClick={() => setTab(key)}>
        {text}{key === 'diagnostics' && errors > 0 && <Badge variant="danger" size="sm" count={errors} />}
      </Button>)}
    </nav>
    <div className="otv-ig-scroll" key={tab}>
      {tab === 'cast' && <Cast {...props} />}
      {tab === 'variables' && <Variables {...props} />}
      {tab === 'diagnostics' && <Diagnostics {...props} />}
      {tab === 'endings' && <Endings {...props} />}
    </div>
  </section>;
}
