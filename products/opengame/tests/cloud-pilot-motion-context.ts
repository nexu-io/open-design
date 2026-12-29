import assert from 'node:assert/strict';
import { runPilotTurn } from '../gateway/cloud/pilot/run.ts';
import type { setup as setupPilot } from './cloud-pilot-send.test.ts';

export async function checkMotionExportContext(setup: typeof setupPilot) {
  const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const legacy = { id: 'note', kind: 'browser-annotation', title: 'Note', annotation: {
    mode: 'motion-selection', pageUrl: '/editor', artifactKind: 'motion-project', projectId: 'project',
  } } as const;
  const attachment = { id: other, kind: 'motion-project', title: 'Other' } as const;
  for (const mode of ['selected', 'attached', 'unavailable', 'legacy-first', 'legacy-last']) {
    const attachments = mode === 'legacy-first' ? [legacy, attachment] : mode === 'legacy-last' ? [attachment, legacy]
      : mode === 'attached' ? [attachment] : [];
    const { pilot, turn, deps } = setup({ session: {
      projects: mode === 'unavailable' ? [{ studio: 'design', projectId: 'other-design', access: 'rw', addedAt: 1 }] : [
        { studio: 'motion', projectId: 'motion-original', access: 'rw', addedAt: 1 },
        { studio: 'motion', projectId: other, access: 'rw', addedAt: 2 },
      ],
    } });
    turn.turnUserMessageId = 'edit';
    turn.chat.artifacts.push({
      id: 'design:other-design', kind: 'design-project', projectId: 'other-design', title: 'Unrelated', createdAt: 2, updatedAt: 2,
    }, {
      id: 'export:old', kind: 'motion-export', projectId: 'motion-original',
      jobId: 'old', title: 'Old cut', createdAt: 1, updatedAt: 1,
    });
    turn.chat.activeArtifactId = 'export:old';
    turn.chat.messages.push({
      id: turn.turnUserMessageId, role: 'user', text: 'Edit this', createdAt: 3,
      attachments,
    });
    const outcome = await runPilotTurn(turn, { requestId: 'edit-motion', text: 'Edit this' }, deps);
    assert.equal(outcome.state, 'idle');
    const block = /<active_project[\s\S]*?<\/active_project>/.exec(pilot.sends[0].text)?.[0] ?? '';
    if (mode === 'unavailable') {
      assert.equal(block, '', 'an unavailable selection must not switch to a game or design');
      continue;
    }
    assert.ok(block.includes(attachments.length ? other : 'motion-original'), block);
    assert.ok(!block.includes('export:old'));
  }
}
