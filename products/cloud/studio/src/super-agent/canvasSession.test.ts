// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { emptyAgentCanvas } from '../../../shared/agent-canvas';
import { writeStorage } from '../gameHostBoundary/storage';
import { localCanvas, localCanvasProjectIds } from './canvasSession';

it('collects only home canvas bindings for the current account and workspace, including legacy sessions', () => {
  const binding = (projectId: string, workspaceId = 'team') => ({
    ...emptyAgentCanvas(), editor: { projectId, canvasId: 'c', workspaceId },
  });
  const legacy = 'motion.agent.canvas.' + JSON.stringify(['cloud:alice:team|4', 'first']);
  writeStorage('local', legacy, JSON.stringify(binding('first')));
  try {
    localCanvas('cloud:alice:team|10', 'second', binding('second'));
    localCanvas('cloud:alice:team|10', 'other-workspace', binding('other', 'personal'));
    localCanvas('cloud:bob:team|10', 'third', binding('third'));
    expect(localCanvasProjectIds('alice:team', 'team')).toEqual(new Set(['first', 'second']));
    expect(localCanvasProjectIds('', 'team').size).toBe(0);
  } finally {
    writeStorage('local', legacy, null);
  }
});

it('recovers local canvas sessions across cache epochs only for the same account and workspace', () => {
  const layout = emptyAgentCanvas();
  const key = 'motion.agent.canvas.' + JSON.stringify(['cloud:user:team|2', 'legacy']);
  writeStorage('local', key, JSON.stringify(layout));
  try {
    expect(localCanvas('cloud:user:team|5', 'legacy')).toEqual(layout);
    expect(localCanvas('cloud:user:other|5', 'legacy')).toBeUndefined();
    expect(localCanvas('cloud:other:team|5', 'legacy')).toBeUndefined();
    expect(localCanvas('cloud:user:team|5', 'ordinary')).toBeUndefined();
  } finally {
    writeStorage('local', key, null);
  }
});
