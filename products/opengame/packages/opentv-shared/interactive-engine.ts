import interactiveCopy from "./interactive-copy.json" with { type: "json" };
import { INTERACTIVE_SCHEMA_VERSION } from './interactive-types.ts';
import type {
  InteractiveSaveSnapshot, InteractiveStoryDocument, InteractiveTemplateTopology, MediaSwapReport, PlayAction,
  PlayerSpoilerSafeTree, PlaySessionState, PlayStepResult, PlayTransitionTrace,
  PlayTriggerKind, SaveRestoreResult, StoryAspectRatio, StoryBranchInteraction, StoryCharacterActor,
  StoryChoice, StoryChoiceZone, StoryConditionGroup,
  StoryEdgeKind, StoryEffect, StoryMediaSnapshot, StoryNode, StoryProductionStage, StoryVariableDef, StoryVariableMap,
} from './interactive-types.ts';

const engineCopy = interactiveCopy.engine;

export function evaluateCondition(group: StoryConditionGroup | undefined, vars: StoryVariableMap): boolean {
  if (!group) return true;
  return group.clauses[group.mode === 'any' ? 'some' : 'every'](({ variableId, op, value }) => {
    const current = vars[variableId];
    if (typeof current !== typeof value) return false;
    if (op === 'eq') return current === value;
    if (op === 'neq') return current !== value;
    if (typeof current !== 'number' || typeof value !== 'number') return false;
    switch (op) {
      case 'gt': return current > value;
      case 'gte': return current >= value;
      case 'lt': return current < value;
      case 'lte': return current <= value;
    }
  });
}

export function clamp(def: StoryVariableDef, value: number) {
  return Math.min(def.max ?? Infinity, Math.max(def.min ?? -Infinity, value));
}

export function buildInitialVariables(defs: StoryVariableDef[], overrides?: StoryVariableMap): StoryVariableMap {
  return Object.fromEntries(defs.map(def => {
    const override = overrides?.[def.id];
    const value = typeof override === def.type && (def.type === 'boolean' || Number.isFinite(override))
      ? override : def.initialValue;
    return [def.id, def.type === 'boolean' ? value === true : clamp(def, typeof value === 'number' && Number.isFinite(value) ? value : 0)];
  }));
}

export function applyEffects(effects: StoryEffect[] | undefined, vars: StoryVariableMap, defs: StoryVariableDef[]): StoryVariableMap {
  const result = { ...vars };
  for (const { variableId, op, value } of effects ?? []) {
    const def = defs.find(item => item.id === variableId);
    if (!def) continue;
    const current = result[variableId] ?? def.initialValue;
    if (def.type === 'boolean') {
      if (op === 'toggle') result[variableId] = !current;
      if (op === 'set' && typeof value === 'boolean') result[variableId] = value;
    } else if (typeof value === 'number' && Number.isFinite(value) && typeof current === 'number' && op !== 'toggle') {
      const next = op === 'set' ? value : op === 'add' ? current + value : current - value;
      const bounded = clamp(def, next);
      if (Number.isFinite(bounded)) result[variableId] = bounded;
    }
  }
  return result;
}

export function getVisibleChoices(node: StoryNode, vars: StoryVariableMap): Array<{ choice: StoryChoice; enabled: boolean; lockedHint?: string }> {
  return node.choices.flatMap(choice => {
    const enabled = evaluateCondition(choice.condition, vars);
    if (!enabled && choice.lockedMode === 'hidden') return [];
    return [{ choice, enabled, lockedHint: enabled ? undefined : choice.lockedHint }];
  });
}

export function resolveBranchInteraction(story: InteractiveStoryDocument, node: StoryNode):
  Required<Pick<StoryBranchInteraction, 'mode' | 'allowButtonFallback' | 'confirmDwellMs'>>
  & Omit<StoryBranchInteraction, 'mode' | 'allowButtonFallback' | 'confirmDwellMs'>
  & { actor: StoryCharacterActor; zones: StoryChoiceZone[]; dropTarget: { xPct: number; yPct: number; label: string } } {
  const config = node.branchInteraction;
  const actor = config?.actor;
  const target = config?.dropTarget;
  const count = node.choices.length;
  const positions = [
    [], [[50, 44]], [[24, 52], [76, 52]], [[20, 56], [50, 38], [80, 56]],
    [[24, 32], [76, 32], [24, 66], [76, 66]],
  ][count];
  const icons = ['person', 'door', 'key', 'signal'] as const;
  const configured = new Map(config?.zones?.map(zone => [zone.choiceId, zone]));
  const columns = Math.ceil(Math.sqrt(count));
  const zones = node.choices.map(({ id }, index) => {
    const zone = configured.get(id);
    const [xPct, yPct] = positions?.[index] ?? [
      15 + (index % columns) * 70 / (columns - 1),
      24 + Math.floor(index / columns) * 40 / (Math.ceil(count / columns) - 1),
    ];
    return {
      ...zone, choiceId: id, xPct: zone?.xPct ?? xPct, yPct: zone?.yPct ?? yPct,
      radiusPct: zone?.radiusPct ?? 11, icon: zone?.icon ?? icons[index % icons.length],
    };
  });
  const dwell = config?.confirmDwellMs ?? 650;
  return {
    ...config, mode: config?.mode ?? story.defaultBranchMode ?? 'drama_buttons',
    allowButtonFallback: config?.allowButtonFallback ?? true,
    confirmDwellMs: Number.isNaN(dwell) ? 650 : Math.max(150, Math.min(3000, dwell)),
    actor: {
      ...actor, name: actor?.name ?? engineCopy.actor, avatarStyle: actor?.avatarStyle ?? (story.aspectRatio === '9:16' ? 'palace_empress' : 'umbrella_traveler'),
      startX: actor?.startX ?? 50, startY: actor?.startY ?? 78, speedPctPerSec: actor?.speedPctPerSec ?? 38,
    },
    zones, dropTarget: { xPct: target?.xPct ?? 50, yPct: target?.yPct ?? 44, label: target?.label ?? engineCopy.dropTarget },
  };
}

type StoryEdge = {
  kind: StoryEdgeKind;
  targetNodeId: string;
  label?: string;
  choiceId?: string;
  eventId?: string;
  branchId?: string;
  condition?: StoryConditionGroup;
};

export function getStoryEdges(node: StoryNode): StoryEdge[] {
  if (node.role === 'ending') return [];
  const edges: StoryEdge[] = [];
  if (node.nextNodeId) edges.push({ kind: 'sequential', targetNodeId: node.nextNodeId });
  for (const choice of node.choices) {
    edges.push({ kind: 'choice', targetNodeId: choice.targetNodeId ?? '', label: choice.label, choiceId: choice.id, condition: choice.condition });
  }
  const timer = node.choiceTrigger;
  if (timer?.timeoutChoiceId || timer?.timeoutTargetNodeId) {
    const choice = node.choices.find(item => item.id === timer.timeoutChoiceId);
    edges.push({ kind: 'timeout', targetNodeId: (timer.timeoutChoiceId ? choice?.targetNodeId : timer.timeoutTargetNodeId) ?? '', label: engineCopy.timeout });
  }
  for (const event of node.events) {
    const eventId = event.id;
    if (event.kind === 'condition_route') {
      for (const branch of event.branches ?? []) {
        edges.push({ kind: 'hidden_route', eventId, branchId: branch.id, targetNodeId: branch.targetNodeId ?? '',
          label: branch.label, condition: branch.isFallback ? undefined : branch.condition });
      }
    }
    if (event.kind === 'hotspot' && event.hotspot?.targetNodeId) {
      edges.push({ kind: 'hotspot', eventId, targetNodeId: event.hotspot.targetNodeId, label: event.hotspot.label });
    }
    if (event.kind === 'qte' && event.qte) {
      edges.push({ kind: 'qte_success', eventId, targetNodeId: event.qte.successTargetNodeId ?? '', label: engineCopy.success });
      edges.push({ kind: 'qte_fail', eventId, targetNodeId: event.qte.failTargetNodeId ?? '', label: engineCopy.failure });
    }
  }
  return edges;
}

export function unlock(ids: string[], id: string) {
  return ids.includes(id) ? ids : [...ids, id];
}

export function createPlaySession(story: InteractiveStoryDocument, opts?: {
  startNodeId?: string; initialVariables?: StoryVariableMap; autoStart?: boolean;
}): PlaySessionState {
  const state: PlaySessionState = {
    storyId: story.id, storyVersion: story.storyVersion, currentNodeId: opts?.startNodeId ?? story.startNodeId,
    currentTimeMs: 0, status: 'title', variables: buildInitialVariables(story.variables, opts?.initialVariables),
    currentPath: [], unlockedNodeIds: [], unlockedEndingIds: [], lastChoiceNodeId: null, nodeSnapshots: {},
    processedEventKeys: [], activePromptEventId: null, lastFeedback: null, trace: [], nextSeq: 1, completedEnding: null,
  };
  return opts?.autoStart ? stepPlaySession(story, state, { type: 'start' }).state : state;
}

// Keep recent debugging history independently of permanent unlocks and visit IDs.
// Offline simulation has its own state budget and needs the entire route for cycle detection.
export const PLAY_HISTORY_LIMIT = 64;

export function recentPlayKeys(keys: string[]) {
  if (keys.length <= PLAY_HISTORY_LIMIT) return keys;
  // Only action keys survive a transition. Never evict an event in the current visit.
  let skip = keys.filter(key => key.startsWith('action:')).length - PLAY_HISTORY_LIMIT;
  return skip > 0 ? keys.filter(key => !key.startsWith('action:') || skip-- <= 0) : keys;
}

export function stepPlaySession(story: InteractiveStoryDocument, state: PlaySessionState, action: PlayAction,
  mode: 'playback' | 'simulation' = 'playback'): PlayStepResult {
  const unchanged = { state, changed: false, transitioned: false, newTraces: [] };
  const actionKey = 'actionKey' in action && action.actionKey ? `action:${action.actionKey}` : undefined;
  if (actionKey && state.processedEventKeys.includes(actionKey)) return unchanged;
  const node = story.nodes.find(item => item.id === state.currentNodeId);
  if (!node) return unchanged;
  const next = { ...state };
  const newTraces: PlayTransitionTrace[] = [];
  const visit = `${node.id}@${state.nodeSnapshots[node.id]?.enteredAtSeq}:`;
  const processed = (key: string) => next.processedEventKeys.includes(key);
  const mark = (key: string) => { next.processedEventKeys = [...next.processedEventKeys, key]; };
  function finish(transitioned = false): PlayStepResult {
    if (actionKey) {
      mark(actionKey);
      next.processedEventKeys = recentPlayKeys(next.processedEventKeys);
    }
    if (newTraces.length) {
      next.trace = state.trace.concat(newTraces);
      if (mode === 'playback' && next.trace.length > PLAY_HISTORY_LIMIT) next.trace = next.trace.slice(-PLAY_HISTORY_LIMIT);
    }
    return { state: next, changed: true, transitioned, newTraces };
  }
  function record(trigger: PlayTriggerKind, toNodeId: string | null, beforeVars: StoryVariableMap,
    reason: string, triggerId?: string, label?: string) {
    newTraces.push({ seq: next.nextSeq++, fromNodeId: state.currentNodeId, toNodeId, trigger, triggerId,
      label, atMs: next.currentTimeMs, beforeVars: { ...beforeVars }, afterVars: { ...next.variables }, reason });
  }
  function enter(targetId: string | null | undefined, trigger: PlayTriggerKind, reason: string,
    triggerId?: string, label?: string, effects?: StoryEffect[]): PlayStepResult {
    const target = story.nodes.find(item => item.id === targetId);
    if (!target) return unchanged;
    const before = trigger === 'rewind' ? state.variables : next.variables;
    next.variables = applyEffects(effects, next.variables, story.variables);
    next.nodeSnapshots = { ...next.nodeSnapshots, [target.id]: {
      nodeId: target.id, entryVars: { ...next.variables }, pathBeforeEntry: next.currentPath, enteredAtSeq: next.nextSeq,
      ...(next.pathOffset && { pathOffset: next.pathOffset, previousChoiceNodeId: next.lastChoiceNodeId }),
    } };
    record(trigger, target.id, before, reason, triggerId, label);
    // Published paths are immutable. Snapshots share the prior array.
    if (mode === 'playback' && next.currentPath.length >= PLAY_HISTORY_LIMIT) {
      next.pathOffset = (next.pathOffset ?? 0) + 1;
      next.currentPath = next.currentPath.slice(1);
      next.currentPath.push(target.id);
    } else next.currentPath = [...next.currentPath, target.id];
    next.currentNodeId = target.id;
    next.currentTimeMs = 0;
    next.activePromptEventId = null;
    next.qteRetriesUsed = 0;
    next.processedEventKeys = next.processedEventKeys.filter(key => key.startsWith('action:'));
    next.unlockedNodeIds = unlock(next.unlockedNodeIds, target.id);
    next.status = target.role === 'ending' ? 'ended' : 'playing';
    next.completedEnding = target.role === 'ending' ? target.ending ?? null : null;
    if (next.completedEnding) next.unlockedEndingIds = unlock(next.unlockedEndingIds, next.completedEnding.id);
    return finish(true);
  }

  if (action.type === 'start' || action.type === 'restart') {
    if (action.type === 'start' && state.status !== 'title') return unchanged;
    const start = action.type === 'start';
    next.variables = buildInitialVariables(story.variables, start ? action.initialVariables ?? state.variables : undefined);
    next.currentPath = [];
    delete next.pathOffset;
    next.lastChoiceNodeId = null;
    next.lastFeedback = null;
    next.processedEventKeys = [];
    return enter(start ? action.startNodeId ?? state.currentNodeId : story.startNodeId, 'start', engineCopy.start);
  }
  if (action.type === 'rewind' || action.type === 'rewind_last_choice') {
    const id = action.type === 'rewind' ? action.targetNodeId : state.lastChoiceNodeId;
    if (!id || !state.unlockedNodeIds.includes(id)) return unchanged;
    const snapshot = state.nodeSnapshots[id];
    if (!snapshot) return unchanged;
    next.variables = { ...snapshot.entryVars };
    next.currentPath = snapshot.pathBeforeEntry;
    next.pathOffset = snapshot.pathOffset;
    next.lastChoiceNodeId = snapshot.previousChoiceNodeId !== undefined
      ? snapshot.previousChoiceNodeId
      : next.currentPath.findLast(item => story.nodes.some(scene => scene.id === item && scene.choices.length)) ?? null;
    next.lastFeedback = null;
    next.processedEventKeys = [];
    return enter(id, 'rewind', engineCopy.rewind);
  }
  if (state.status === 'title' || state.status === 'ended') return unchanged;
  if (action.type === 'choose') {
    if (state.status !== 'awaiting_choice' || !action.choiceId) return unchanged;
    const choice = node.choices.find(item => item.id === action.choiceId);
    if (!choice || !evaluateCondition(choice.condition, state.variables)) return unchanged;
    next.lastChoiceNodeId = node.id;
    next.lastFeedback = choice.feedbackText ?? null;
    return enter(choice.targetNodeId, 'choice', engineCopy.choice, choice.id, choice.label, choice.effects);
  }
  if (action.type === 'timeout') {
    if (state.status !== 'awaiting_choice') return unchanged;
    const timer = node.choiceTrigger;
    if (!(timer?.countdownMs && timer.countdownMs > 0)) return unchanged;
    const timeoutChoice = timer.timeoutChoiceId ? node.choices.find(item => item.id === timer.timeoutChoiceId) : undefined;
    const choiceUsable = Boolean(timeoutChoice && evaluateCondition(timeoutChoice.condition, state.variables));
    const targetId = choiceUsable ? timeoutChoice!.targetNodeId : timer.timeoutTargetNodeId;
    if (!targetId) return unchanged;
    next.lastChoiceNodeId = node.id;
    next.lastFeedback = choiceUsable ? (timeoutChoice?.feedbackText ?? null) : null;
    return enter(
      targetId,
      'timeout',
      engineCopy.countdownEnd,
      choiceUsable ? timeoutChoice!.id : undefined,
      choiceUsable ? timeoutChoice!.label : undefined,
      choiceUsable ? timeoutChoice!.effects : undefined,
    );
  }
  if (action.type === 'qte_result') {
    const qte = node.events.find(event => event.id === action.eventId)?.qte;
    if (state.status !== 'awaiting_qte' || state.activePromptEventId !== action.eventId || !qte) return unchanged;
    if (!action.success && (state.qteRetriesUsed ?? 0) < (qte.maxRetries ?? 0)) {
      next.qteRetriesUsed = (state.qteRetriesUsed ?? 0) + 1;
      return finish();
    }
    return enter(action.success ? qte.successTargetNodeId : qte.failTargetNodeId,
      action.success ? 'qte_success' : 'qte_fail', action.success ? engineCopy.qteSuccess : engineCopy.qteFail,
      action.eventId, qte.prompt, action.success ? qte.successEffects : qte.failEffects);
  }
  if (state.status !== 'playing') return unchanged;
  if (action.type === 'hotspot_click') {
    const event = node.events.find(item => item.id === action.eventId && item.kind === 'hotspot');
    const hotspot = event?.hotspot;
    const clickKey = `${visit}click:${action.eventId}`;
    if (!event || !hotspot || processed(clickKey) || !processed(visit + event.id)
      || state.currentTimeMs < event.triggerAtMs || state.currentTimeMs > (event.endAtMs ?? node.media.durationMs)) return unchanged;
    next.lastFeedback = hotspot.feedbackText ?? null;
    next.activePromptEventId = null;
    if (hotspot.targetNodeId) return enter(hotspot.targetNodeId, 'hotspot', engineCopy.hotspot, event.id, hotspot.label, hotspot.effects);
    mark(clickKey);
    next.variables = applyEffects(hotspot.effects, state.variables, story.variables);
    record('hotspot', null, state.variables, engineCopy.hotspot, event.id, hotspot.label);
    return finish();
  }
  const ended = action.type === 'clip_end';
  const time = ended ? node.media.durationMs : action.timeMs;
  if (!Number.isFinite(time)) return unchanged;
  next.currentTimeMs = Math.max(0, Math.min(time, node.media.durationMs));
  if (!ended && action.isScrubbing) return next.currentTimeMs === state.currentTimeMs ? unchanged : finish();
  if (node.role === 'ending' && ended) {
    next.status = 'ended';
    next.completedEnding = node.ending ?? null;
    if (node.ending) next.unlockedEndingIds = unlock(next.unlockedEndingIds, node.ending.id);
    return finish();
  }
  const trigger = node.choiceTrigger;
  const promptAt = trigger?.mode === 'at_time' ? trigger.triggerAtMs ?? 0 : Infinity;
  const promptReady = () => getVisibleChoices(node, next.variables).length > 0;
  const events = node.events.filter(event => event.triggerAtMs <= next.currentTimeMs && !processed(visit + event.id))
    .sort((left, right) => left.triggerAtMs - right.triggerAtMs);
  for (const event of events) {
    if (event.triggerAtMs > promptAt && promptReady()) break;
    const key = visit + event.id;
    if (processed(key)) continue;
    mark(key);
    if (event.kind === 'variable_adjust') {
      const before = next.variables;
      next.variables = applyEffects(event.effects, before, story.variables);
      record('variable_adjust', null, before, engineCopy.adjustVariable, event.id, event.label);
    } else if (event.kind === 'condition_route') {
      const branch = event.branches?.find(item => !item.isFallback && evaluateCondition(item.condition, next.variables))
        ?? event.branches?.find(item => item.isFallback);
      if (branch) {
        const hasValidTarget = Boolean(branch.targetNodeId && story.nodes.some(item => item.id === branch.targetNodeId));
        if (hasValidTarget) {
          return enter(branch.targetNodeId, 'condition_route', branch.isFallback ? engineCopy.fallback : engineCopy.condition,
            `${event.id}:${branch.id}`, branch.label, branch.effects);
        }
        const before = next.variables;
        next.variables = applyEffects(branch.effects, before, story.variables);
        record('condition_route', null, before, branch.isFallback ? engineCopy.fallbackUnlinked : engineCopy.conditionUnlinked, `${event.id}:${branch.id}`, branch.label);
      }
    } else if (event.kind === 'qte' && event.qte) {
      next.activePromptEventId = event.id;
      next.status = 'awaiting_qte';
      next.currentTimeMs = event.triggerAtMs;
      return finish();
    } else if (event.kind === 'hotspot' && event.hotspot) {
      next.activePromptEventId = event.id;
      if (event.pauseClip) {
        next.currentTimeMs = event.triggerAtMs;
        return finish();
      }
    }
  }
  const active = node.events.find(event => event.id === next.activePromptEventId);
  if (active?.endAtMs !== undefined && next.currentTimeMs > active.endAtMs) next.activePromptEventId = null;
  if ((ended || next.currentTimeMs >= promptAt) && promptReady()) {
    next.status = 'awaiting_choice';
    next.activePromptEventId = null;
    return finish();
  }
  if (ended && node.nextNodeId) return enter(node.nextNodeId, 'clip_end', engineCopy.sequential);
  return state.currentTimeMs === next.currentTimeMs && state.processedEventKeys === next.processedEventKeys
    && state.activePromptEventId === next.activePromptEventId ? unchanged : finish();
}

export function getSpoilerSafeTree(story: InteractiveStoryDocument, state: PlaySessionState): PlayerSpoilerSafeTree {
  const unlocked = new Set(state.unlockedNodeIds);
  const frontier = new Set<string>();
  const edges: PlayerSpoilerSafeTree['edges'] = [];
  for (const node of story.nodes) {
    if (!unlocked.has(node.id)) continue;
    for (const edge of getStoryEdges(node)) {
      if (!story.nodes.some(target => target.id === edge.targetNodeId)) continue;
      const locked = !unlocked.has(edge.targetNodeId);
      if (locked) frontier.add(edge.targetNodeId);
      edges.push({ source: node.id, target: edge.targetNodeId, locked, hiddenRoute: !['sequential', 'choice'].includes(edge.kind) });
    }
  }
  const nodes: PlayerSpoilerSafeTree['nodes'] = story.nodes.filter(node => unlocked.has(node.id) || frontier.has(node.id)).map(node => {
    const visible = unlocked.has(node.id);
    return {
      nodeId: node.id, code: node.code, title: visible ? node.title : engineCopy.lockedTitle, role: node.role,
      visibility: visible ? 'unlocked' : 'locked_frontier', isCurrent: node.id === state.currentNodeId,
      isEnding: node.role === 'ending', endingKind: visible ? node.ending?.kind : undefined,
      posterUrl: visible ? node.media.posterUrl ?? (node.media.kind !== 'video' ? node.media.url : undefined) : undefined,
      summary: visible ? node.summary : undefined, position: { ...node.position },
    };
  });
  const totalNodes = story.nodes.length;
  const unlockedCount = nodes.length - frontier.size;
  return { nodes, edges, totalNodes, unlockedCount, unlockPercent: totalNodes ? Math.round(unlockedCount / totalNodes * 100) : 0,
    unlockedEndings: state.unlockedEndingIds.length, totalEndings: story.nodes.filter(node => node.role === 'ending').length };
}

export function compactPlaySession(state: PlaySessionState, story?: InteractiveStoryDocument): PlaySessionState {
  const nodeSnapshots = Object.fromEntries(state.unlockedNodeIds.map(id => {
    const snapshot = state.nodeSnapshots[id];
    const path = snapshot.pathBeforeEntry;
    if (path.length <= PLAY_HISTORY_LIMIT) return [id, snapshot];
    // Old saves predate the window. Recover a choice even if it falls outside the retained suffix.
    const pathBeforeEntry = path.slice(-PLAY_HISTORY_LIMIT);
    let previousChoiceNodeId = snapshot.previousChoiceNodeId;
    if (previousChoiceNodeId === undefined) {
      if (story) {
        previousChoiceNodeId = path.findLast(nodeId => story.nodes.some(node => node.id === nodeId && node.choices.length));
      } else if (state.lastChoiceNodeId && !pathBeforeEntry.includes(state.lastChoiceNodeId)
        && path.includes(state.lastChoiceNodeId)) {
        previousChoiceNodeId = state.lastChoiceNodeId;
      }
    }
    return [id, { ...snapshot, pathBeforeEntry,
      ...(previousChoiceNodeId && { previousChoiceNodeId }),
      pathOffset: (snapshot.pathOffset ?? 0) + path.length - PLAY_HISTORY_LIMIT }];
  }));
  return structuredClone({
    ...state, nodeSnapshots, trace: state.trace.slice(-PLAY_HISTORY_LIMIT),
    processedEventKeys: recentPlayKeys(state.processedEventKeys),
    ...(state.currentPath.length > PLAY_HISTORY_LIMIT && {
      currentPath: state.currentPath.slice(-PLAY_HISTORY_LIMIT),
      pathOffset: (state.pathOffset ?? 0) + state.currentPath.length - PLAY_HISTORY_LIMIT,
    }),
  });
}

export function serializeSave(state: PlaySessionState, story?: InteractiveStoryDocument): InteractiveSaveSnapshot {
  return { schemaVersion: INTERACTIVE_SCHEMA_VERSION, storyId: state.storyId, storyVersion: state.storyVersion,
    savedAt: new Date().toISOString(), session: compactPlaySession(state, story) };
}

export function restoreSave(story: InteractiveStoryDocument, raw: unknown): SaveRestoreResult {
  const invalid = { ok: false, reason: 'invalid_format', message: engineCopy.invalidSave } as const;
  const save = raw as Partial<InteractiveSaveSnapshot> | null;
  if (!save || save.schemaVersion !== INTERACTIVE_SCHEMA_VERSION || !save.session || typeof save.storyId !== 'string'
    || typeof save.storyVersion !== 'number') return invalid;
  const session = save.session;
  if (save.storyId !== story.id || session.storyId !== story.id) return { ok: false, reason: 'story_mismatch', message: engineCopy.storyMismatch };
  if (save.storyVersion !== story.storyVersion || session.storyVersion !== story.storyVersion) {
    return { ok: false, reason: 'version_mismatch', message: engineCopy.versionMismatch };
  }
  if (!story.nodes.some(node => node.id === session.currentNodeId)) return { ok: false, reason: 'missing_node', message: engineCopy.missingNode };
  const validVariables = (vars: StoryVariableMap) => vars && typeof vars === 'object' && !Array.isArray(vars)
    && story.variables.every(def => typeof vars[def.id] === def.type && (def.type === 'boolean' || Number.isFinite(vars[def.id])));
  const validIds = (ids: string[]) => Array.isArray(ids) && ids.every(id => typeof id === 'string');
  const nodeIds = new Set(story.nodes.map(node => node.id));
  const validOffset = (offset?: number) => offset === undefined || (Number.isSafeInteger(offset) && offset >= 0);
  const validSnapshots = typeof session.nodeSnapshots === 'object' && session.nodeSnapshots !== null && !Array.isArray(session.nodeSnapshots);
  const validTraces = Array.isArray(session.trace) && session.trace.every(item =>
    Boolean(item && typeof item === 'object' && !Array.isArray(item)
      && typeof item.seq === 'number' && Number.isSafeInteger(item.seq)
      && typeof item.fromNodeId === 'string' && typeof item.trigger === 'string'
      && typeof item.reason === 'string' && typeof item.atMs === 'number' && Number.isFinite(item.atMs)
      && item.beforeVars && typeof item.beforeVars === 'object' && !Array.isArray(item.beforeVars)
      && item.afterVars && typeof item.afterVars === 'object' && !Array.isArray(item.afterVars)),
  );
  if (!['title', 'playing', 'awaiting_choice', 'awaiting_qte', 'ended'].includes(session.status)
    || !Number.isFinite(session.currentTimeMs) || session.currentTimeMs < 0
    || !Number.isSafeInteger(session.nextSeq) || session.nextSeq < 1
    || !validOffset(session.pathOffset) || !validVariables(session.variables) || !validSnapshots || !validTraces
    || ![session.currentPath, session.unlockedNodeIds, session.unlockedEndingIds, session.processedEventKeys].every(validIds)
    || (session.status !== 'title' && (session.currentPath.at(-1) !== session.currentNodeId || !session.unlockedNodeIds.includes(session.currentNodeId)))
    || session.unlockedNodeIds.some(id => !nodeIds.has(id))
    || session.unlockedNodeIds.some(id => {
      const snapshot = session.nodeSnapshots[id];
      return snapshot?.nodeId !== id || !validVariables(snapshot.entryVars) || !validIds(snapshot.pathBeforeEntry)
        || !validOffset(snapshot.pathOffset)
        || (snapshot.previousChoiceNodeId != null && !nodeIds.has(snapshot.previousChoiceNodeId))
        || !Number.isSafeInteger(snapshot.enteredAtSeq);
    })) return invalid;
  try {
    return { ok: true, session: compactPlaySession(session, story) };
  } catch {
    return invalid;
  }
}

function replaceNode(story: InteractiveStoryDocument, updated: StoryNode) {
  return { ...story, nodes: story.nodes.map(node => node.id === updated.id ? updated : node) };
}

export function applyMediaSwap(story: InteractiveStoryDocument, nodeId: string, nextMedia: StoryMediaSnapshot): {
  story: InteractiveStoryDocument; report: MediaSwapReport;
} {
  const node = story.nodes.find(item => item.id === nodeId);
  if (!node) throw new Error(`${engineCopy.nodeNotFound} ${nodeId}`);
  const { previousMedia: _previous, ...previousMedia } = node.media;
  const maxAllowedMs = nextMedia.durationMs;
  const affectedNodeIds = story.nodes.filter(item => item.id === nodeId
    || (previousMedia.assetPath && item.media.assetPath === previousMedia.assetPath)).map(item => item.id);
  const outOfBoundsEvents = node.events.filter(event => event.triggerAtMs > maxAllowedMs || (event.endAtMs ?? 0) > maxAllowedMs)
    .map(event => ({ eventId: event.id, label: event.label ?? event.kind, triggerAtMs: event.triggerAtMs, maxAllowedMs }));
  const triggerAtMs = node.choiceTrigger?.triggerAtMs;
  return {
    story: replaceNode(story, { ...node, media: { ...nextMedia, previousMedia } }),
    report: { nodeId, affectedNodeIds, previousDurationMs: previousMedia.durationMs, nextDurationMs: maxAllowedMs,
      outOfBoundsEvents, choiceTriggerOutOfBounds: triggerAtMs !== undefined && triggerAtMs > maxAllowedMs ? { triggerAtMs, maxAllowedMs } : undefined },
  };
}

export function revertMediaSwap(story: InteractiveStoryDocument, nodeId: string): { story: InteractiveStoryDocument; reverted: boolean } {
  const node = story.nodes.find(item => item.id === nodeId);
  if (!node?.media.previousMedia) return { story, reverted: false };
  return { story: replaceNode(story, { ...node, media: { ...node.media.previousMedia } }), reverted: true };
}

export function fixOutOfBoundsEvents(story: InteractiveStoryDocument, nodeId: string): { story: InteractiveStoryDocument; fixedCount: number } {
  const node = story.nodes.find(item => item.id === nodeId);
  if (!node) return { story, fixedCount: 0 };
  const duration = Math.max(0, node.media.durationMs);
  const align = (time: number) => time > duration ? Math.max(0, duration - 500) : Math.max(0, time);
  let fixedCount = 0;
  const events = node.events.map(event => {
    const triggerAtMs = align(event.triggerAtMs);
    const endAtMs = event.endAtMs === undefined ? undefined : Math.max(triggerAtMs, Math.min(event.endAtMs, duration));
    if (triggerAtMs === event.triggerAtMs && endAtMs === event.endAtMs) return event;
    fixedCount++;
    return { ...event, triggerAtMs, endAtMs };
  });
  let choiceTrigger = node.choiceTrigger;
  if (choiceTrigger?.triggerAtMs !== undefined && align(choiceTrigger.triggerAtMs) !== choiceTrigger.triggerAtMs) {
    fixedCount++;
    choiceTrigger = { ...choiceTrigger, triggerAtMs: align(choiceTrigger.triggerAtMs) };
  }
  return { story: fixedCount ? replaceNode(story, { ...node, events, choiceTrigger }) : story, fixedCount };
}

export function autoLayoutStoryNodes(nodes: StoryNode[], startNodeId: string): StoryNode[] {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const levels = new Map<string, number>();
  const rows: number[] = [];
  for (const root of [startNodeId, ...byId.keys()]) {
    if (!byId.has(root) || levels.has(root)) continue;
    const queue = [root];
    levels.set(root, 0);
    for (const id of queue) {
      const depth = levels.get(id)!;
      rows[depth] = (rows[depth] ?? 0) + 1;
      for (const { targetNodeId } of getStoryEdges(byId.get(id)!)) {
        if (!byId.has(targetNodeId) || levels.has(targetNodeId)) continue;
        levels.set(targetNodeId, depth + 1);
        queue.push(targetNodeId);
      }
    }
  }
  const height = Math.max(0, ...rows);
  const occupied = rows.map(() => 0);
  return nodes.map(node => {
    const depth = levels.get(node.id)!;
    const row = occupied[depth]++ + (height - rows[depth]) / 2;
    return { ...node, position: { x: 64 + depth * 360, y: 64 + row * 320 } };
  });
}

export function buildInteractiveStoryTopology(
  story: Pick<InteractiveStoryDocument, 'nodes' | 'startNodeId'>,
): InteractiveTemplateTopology {
  if (!story.nodes.length) return { nodes: [], edges: [] };
  const laid = autoLayoutStoryNodes(story.nodes, story.startNodeId);
  const xs = laid.map(node => node.position.x);
  const ys = laid.map(node => node.position.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const round1 = (value: number) => Math.round(value * 10) / 10;

  const edges: InteractiveTemplateTopology['edges'] = [];
  for (const node of laid) {
    const seen = new Set<string>();
    for (const edge of getStoryEdges(node)) {
      if (!edge.targetNodeId || seen.has(edge.targetNodeId)) continue;
      seen.add(edge.targetNodeId);
      const dashed = edge.kind === 'hidden_route' || Boolean(edge.condition);
      edges.push({ from: node.id, to: edge.targetNodeId, ...(dashed ? { dashed: true } : {}) });
    }
  }

  return {
    nodes: laid.map(node => ({
      id: node.id,
      x: spanX > 0 ? round1(8 + ((node.position.x - minX) / spanX) * 84) : 50,
      y: spanY > 0 ? round1(12 + ((node.position.y - minY) / spanY) * 76) : 50,
      role: node.role,
      ...(node.choices.length > 0 ? { hasChoice: true } : {}),
    })),
    edges,
  };
}

export function getStoryNodeProductionStage(node: StoryNode): StoryProductionStage {
  const { media } = node;
  if (media.kind === 'video' && Boolean(media.assetPath || media.url)) return 'video';
  if (media.kind === 'image' && Boolean(media.assetPath || media.url)) return 'storyboard';
  if (media.kind === 'storyboard' && Boolean(media.assetPath && !media.assetPath.startsWith('data:'))) return 'storyboard';
  return 'draft';
}

export function getIncomingParentNodeIds(story: InteractiveStoryDocument, nodeId: string): string[] {
  const parents: string[] = [];
  const seen = new Set<string>();
  for (const candidate of story.nodes) {
    if (candidate.id === nodeId) continue;
    if (getStoryEdges(candidate).some(edge => edge.targetNodeId === nodeId) && !seen.has(candidate.id)) {
      seen.add(candidate.id);
      parents.push(candidate.id);
    }
  }
  return parents;
}

export function getTopologicalStoryNodeOrder(story: InteractiveStoryDocument): string[] {
  const byId = new Map(story.nodes.map(node => [node.id, node]));
  const visited = new Set<string>();
  const order: string[] = [];
  const roots = [story.startNodeId, ...story.nodes.map(node => node.id)];
  for (const root of roots) {
    if (!byId.has(root) || visited.has(root)) continue;
    const queue = [root];
    visited.add(root);
    while (queue.length > 0) {
      const current = queue.shift()!;
      order.push(current);
      const node = byId.get(current);
      if (!node) continue;
      for (const edge of getStoryEdges(node)) {
        if (byId.has(edge.targetNodeId) && !visited.has(edge.targetNodeId)) {
          visited.add(edge.targetNodeId);
          queue.push(edge.targetNodeId);
        }
      }
    }
  }
  return order;
}

export function parseScriptToStory(input: {
  projectId: string; title: string; scriptText: string; aspectRatio?: StoryAspectRatio;
}): InteractiveStoryDocument {
  const { projectId, title, scriptText, aspectRatio = '16:9' } = input;
  const scenes: { title: string; lines: string[]; choices: { label: string; target: string }[] }[] = [];
  function addScene(name: string) {
    const scene = { title: name || `${engineCopy.scene} ${scenes.length + 1}`, lines: [], choices: [] };
    scenes.push(scene);
    return scene;
  }
  let inChoices = false;
  let paragraph = false;
  const heading = /^(?:#{2,3}\s*(.+)|((?:第[一二三四五六七八九十百零〇\d]+[幕场章]|场景|scene\b|act\b).*))$/i;
  const lines = scriptText.split(/\r?\n/).map(line => line.trim());
  const structured = lines.some(line => heading.test(line));
  for (const line of lines) {
    if (!line) { paragraph = true; continue; }
    if (/^#\s/.test(line)) continue;
    const header = line.match(heading);
    if (header) {
      addScene(header[1] ?? header[2]);
      paragraph = inChoices = false;
      continue;
    }
    const marker = /^\s*[[【](?:选项|选择|choices?|options?)[\]】]\s*[:：]?\s*/i;
    if (marker.test(line)) inChoices = true;
    const content = line.replace(marker, '');
    if (!content) continue;
    const option = content.match(/^(?:[-*+]\s*)?(.+?)\s*(?:->|→|=>)\s*(.+)$/);
    if (option || (inChoices && /^[-*+]/.test(content))) {
      const label = option?.[1] ?? content.slice(1).trim();
      const scene = scenes.at(-1) ?? addScene(title);
      scene.choices.push({ label, target: option?.[2] ?? label });
    } else {
      if (!scenes.length || (paragraph && !structured)) addScene(scenes.length ? '' : title);
      scenes.at(-1)!.lines.push(content);
      inChoices = false;
    }
    paragraph = false;
  }
  if (!scenes.length) addScene(title);
  const aliases = new Map<string, number>();
  function indexScene(name: string, index: number) {
    aliases.set(name.toLowerCase(), index);
    const prefix = name.match(/^(?:第[一二三四五六七八九十百零〇\d]+[幕场章]|(?:场景|(?:scene|act)\b)\s*[\d一二三四五六七八九十]*)/i)?.[0];
    if (!prefix) return;
    aliases.set(prefix.trim().toLowerCase(), index);
    const short = name.slice(prefix.length).replace(/^\s*[：:.-]?\s*/, '');
    if (short) aliases.set(short.toLowerCase(), index);
  }
  if (!scenes.some(scene => scene.choices.length)) {
    if (scenes.length === 1) addScene(engineCopy.continueForward);
    const fork = scenes.at(-2)!;
    fork.choices.push({ label: engineCopy.continueForward, target: scenes.at(-1)!.title }, { label: engineCopy.stay, target: engineCopy.alternateEnding });
  }
  scenes.forEach((scene, index) => indexScene(scene.title, index));
  const idAt = (index: number) => `scene-${index + 1}`;
  const targets = new Set<number>();
  const choices = scenes.map((scene, index) => scene.choices.map(({ label, target }, choiceIndex) => {
    const name = target.replace(/^#+\s*/, '').trim();
    let destination = aliases.get(name.toLowerCase());
    if (destination === undefined) {
      destination = scenes.length;
      addScene(name);
      indexScene(name, destination);
    }
    targets.add(destination);
    return { id: `option-${index + 1}-${choiceIndex + 1}`, label, targetNodeId: idAt(destination) };
  }));
  const nodes = scenes.map((scene, index): StoryNode => {
    const id = idAt(index);
    const options = choices[index] ?? [];
    const ending = !options.length && (index === scenes.length - 1 || targets.has(index) && (targets.has(index + 1) || /结局|ending/i.test(scene.title)));
    const dialogue = scene.lines.join('\n');
    return {
      id, title: scene.title, code: `S${String(index + 1).padStart(2, '0')}`, dialogue, summary: dialogue.slice(0, 100),
      role: ending ? 'ending' : targets.has(index) ? 'branch' : 'main', position: { x: 0, y: 0 },
      media: { kind: 'placeholder', durationMs: Math.max(4000, dialogue.length * 150) }, events: [], choices: options,
      nextNodeId: ending || options.length ? undefined : idAt(index + 1),
      choiceTrigger: options.length ? { mode: 'at_end' } : undefined,
      ending: ending ? { id: `ending-${id}`, title: scene.title, kind: 'neutral' } : undefined,
    };
  });
  const now = new Date().toISOString();
  return { schemaVersion: INTERACTIVE_SCHEMA_VERSION, storyVersion: 1, id: crypto.randomUUID(), title, projectId,
    aspectRatio, startNodeId: idAt(0), variables: [], nodes: autoLayoutStoryNodes(nodes, idAt(0)),
    sourceKind: 'script', createdAt: now, updatedAt: now };
}
