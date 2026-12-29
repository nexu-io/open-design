import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPlaySession, parseScriptToStory, restoreSave, serializeSave, stepPlaySession,
} from '../../opentv-shared/interactive-engine.ts';
import { simulateInteractiveStory } from '../../opentv-shared/interactive-validator.ts';

function loopStory() {
  const story = parseScriptToStory({
    projectId: 'p', title: 'Loop', scriptText: '## Start\n- Go → Left\n- Stop → Exit\n## Left\n## Right\n## Exit',
  });
  const [start, left, right] = story.nodes;
  right.nextNodeId = left.id;
  return { story, start, left, right };
}

test('2,000 transitions bound playback and save size without losing visits, unlocks or rewind targets', () => {
  const { story, start, left, right } = loopStory();
  const initial = createPlaySession(story, { autoStart: true });
  const ready = stepPlaySession(story, initial, { type: 'clip_end' }).state;
  let state = stepPlaySession(story, ready, { type: 'choose', choiceId: start.choices[0].id }).state;
  let firstSize = 0;
  for (let i = 1; i <= 2000; i++) {
    const previous = state;
    state = stepPlaySession(story, state, { type: 'clip_end', actionKey: String(i) }).state;
    assert.equal(state.nodeSnapshots[state.currentNodeId].pathBeforeEntry, previous.currentPath);
    if (i === 1000) firstSize = Buffer.byteLength(JSON.stringify(serializeSave(state, story)));
  }
  assert.equal(state.trace.length, 64);
  assert.equal(state.trace.at(-1)?.seq, 2002);
  assert.equal(state.currentPath.length, 64);
  assert.equal(state.pathOffset, 1938);
  assert.equal(state.processedEventKeys.length, 64);
  assert.equal(stepPlaySession(story, state, { type: 'clip_end', actionKey: '2000' }).changed, false);
  const save = serializeSave(state, story);
  assert.ok(Object.values(save.session.nodeSnapshots).every(snapshot => snapshot.pathBeforeEntry.length <= 64));
  assert.ok(firstSize < 24 * 1024);
  assert.ok(Buffer.byteLength(JSON.stringify(save)) <= firstSize + 150);
  const restored = restoreSave(story, JSON.parse(JSON.stringify(save)));
  assert.ok(restored.ok && restored.session);
  const rewind = stepPlaySession(story, restored.session, { type: 'rewind', targetNodeId: right.id }).state;
  assert.equal(rewind.currentPath.at(-1), right.id);
  assert.equal(rewind.pathOffset, 1937);
  const back = stepPlaySession(story, rewind, { type: 'rewind_last_choice' }).state;
  assert.deepEqual(back.currentPath, [start.id]);
  assert.deepEqual(back.unlockedNodeIds, [start.id, left.id, right.id]);
  assert.equal(stepPlaySession(story, state, { type: 'restart' }).state.pathOffset, undefined);
});

test('rewind does not turn a hidden choice into a decision after the path rolls over', () => {
  const { story, start, left } = loopStory();
  story.variables = [{ id: 'trust', name: 'Trust', type: 'number', initialValue: 0 }];
  for (const choice of start.choices) {
    choice.condition = { mode: 'all', clauses: [{ variableId: 'trust', op: 'gte', value: 1 }] };
    choice.lockedMode = 'hidden';
  }
  start.nextNodeId = left.id;
  left.nextNodeId = start.id;
  let state = createPlaySession(story, { autoStart: true });
  for (let i = 0; i < 66; i++) state = stepPlaySession(story, state, { type: 'clip_end' }).state;
  assert.equal(state.nodeSnapshots[left.id].pathOffset, 1);
  const rewind = stepPlaySession(story, state, { type: 'rewind', targetNodeId: left.id }).state;
  assert.equal(rewind.lastChoiceNodeId, null);
  assert.equal(stepPlaySession(story, rewind, { type: 'rewind_last_choice' }).changed, false);
});

test('legacy saves compact paths, traces and action keys but retain the current visit and earlier choice', () => {
  const { story, start, left } = loopStory();
  const save = serializeSave(createPlaySession(story, { autoStart: true }), story);
  const old = save.session;
  old.currentPath = Array(1001).fill(start.id);
  old.nodeSnapshots[start.id].pathBeforeEntry = [start.id, ...Array(999).fill(left.id)];
  old.trace = Array(1001).fill(old.trace[0]);
  old.processedEventKeys = ['visit:event', ...Array.from({ length: 1000 }, (_, i) => 'action:' + i)];
  const restored = restoreSave(story, save);
  assert.ok(restored.ok && restored.session);
  assert.equal(serializeSave(old, story).session.nodeSnapshots[start.id].pathBeforeEntry.length, 64);
  assert.equal(restored.session.nodeSnapshots[start.id].previousChoiceNodeId, start.id);
  assert.equal(restored.session.currentPath.length, 64);
  assert.equal(restored.session.pathOffset, 937);
  assert.equal(restored.session.trace.length, 64);
  assert.equal(restored.session.nodeSnapshots[start.id].pathBeforeEntry.length, 64);
  assert.equal(restored.session.processedEventKeys.length, 65);
  assert.equal(restored.session.processedEventKeys[0], 'visit:event');
  assert.equal(old.currentPath.length, 1001);
  old.pathOffset = -1;
  assert.equal(restoreSave(story, save).ok, false);
});

test('resaving a long legacy path preserves the earlier choice across both rewinds', () => {
  const { story, start, right } = loopStory();
  const initial = createPlaySession(story, { autoStart: true });
  const ready = stepPlaySession(story, initial, { type: 'clip_end' }).state;
  let legacy = stepPlaySession(story, ready, { type: 'choose', choiceId: start.choices[0].id }).state;
  for (let i = 0; i < 1000; i++) {
    legacy = stepPlaySession(story, legacy, { type: 'clip_end' }, 'simulation').state;
  }
  assert.equal(legacy.nodeSnapshots[right.id].pathBeforeEntry.length, 1000);
  for (const save of [serializeSave(legacy, story), serializeSave(legacy)]) {
    const restored = restoreSave(story, JSON.parse(JSON.stringify(save)));
    assert.ok(restored.ok && restored.session);
    const rewind = stepPlaySession(story, restored.session, { type: 'rewind', targetNodeId: right.id }).state;
    assert.equal(rewind.currentNodeId, right.id);
    assert.equal(rewind.lastChoiceNodeId, start.id);
    const back = stepPlaySession(story, rewind, { type: 'rewind_last_choice' });
    assert.ok(back.changed);
    assert.equal(back.state.currentNodeId, start.id);
  }
});

test('legacy choice recovery respects explicit nulls and leaves retained choices to rewind', () => {
  const { story, start, left } = loopStory();
  const legacy = createPlaySession(story, { autoStart: true });
  const snapshot = legacy.nodeSnapshots[start.id];
  snapshot.pathBeforeEntry = [start.id, ...Array(64).fill(left.id)];
  assert.equal(serializeSave(legacy, story).session.nodeSnapshots[start.id].previousChoiceNodeId, start.id);
  legacy.lastChoiceNodeId = start.id;
  snapshot.previousChoiceNodeId = null;
  assert.equal(serializeSave(legacy).session.nodeSnapshots[start.id].previousChoiceNodeId, null);
  delete snapshot.previousChoiceNodeId;
  snapshot.pathBeforeEntry.push(start.id);
  assert.equal(serializeSave(legacy).session.nodeSnapshots[start.id].previousChoiceNodeId, undefined);
});

test('simulation retains complete routes and cuts cycles beyond the playback window', () => {
  const { story, start } = loopStory();
  story.nodes = Array.from({ length: 100 }, (_, i) => ({
    ...start, id: String(i), choices: [], nextNodeId: String((i + 1) % 100),
  }));
  story.startNodeId = '0';
  const search = simulateInteractiveStory(story, { enumerateAll: true, maxStatesBudget: 110 });
  assert.equal(search.exploredStates, 100);
  assert.equal(search.budgetExceeded, false);
  story.nodes[99].nextNodeId = undefined;
  assert.equal(simulateInteractiveStory(story).run?.nodeSequence.length, 100);
});
