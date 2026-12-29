import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createPlaySession, parseScriptToStory, stepPlaySession } from '../../opentv-shared/interactive-engine.ts';

it('uses a valid timeout choice, stays put without a target and falls back when a choice is unavailable', () => {
  const story = parseScriptToStory({
    projectId: 'p', title: 'Test', scriptText: '## Start\n- Go → Left\n- Wait → Right\n## Left\n## Right',
  });
  const branch = story.nodes[0];
  const [go, wait] = branch.choices;
  branch.choiceTrigger = { mode: 'at_end', countdownMs: 5000, timeoutChoiceId: go.id };
  const started = createPlaySession(story, { autoStart: true });
  const ready = stepPlaySession(story, started, { type: 'clip_end' }).state;
  assert.equal(ready.status, 'awaiting_choice');
  const timeout = () => stepPlaySession(story, ready, { type: 'timeout' });
  assert.equal(timeout().state.currentNodeId, go.targetNodeId);
  branch.choiceTrigger.timeoutChoiceId = 'unknown';
  assert.equal(timeout().state, ready);
  branch.choiceTrigger.timeoutTargetNodeId = wait.targetNodeId;
  assert.equal(timeout().state.currentNodeId, wait.targetNodeId);
  branch.choiceTrigger.countdownMs = 0;
  assert.equal(timeout().changed, false);
});
