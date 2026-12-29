import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveAutoFocusStarterNodeId } from '../web/src/components/canvas/starterFocus.ts';

describe('OPEND-8492 / OPEND-8456: resolveAutoFocusStarterNodeId', () => {
  it('returns the single starter node ID when it has a prefilled prompt and no outputs yet', () => {
    assert.equal(
      resolveAutoFocusStarterNodeId(
        [{ id: 'vid-seedance-1', type: 'video', data: { prompt: '深海巨蛇破浪而出', status: 'idle' } }],
        [],
      ),
      'vid-seedance-1',
    );
    assert.equal(
      resolveAutoFocusStarterNodeId(
        [{ id: 'node-initial-prompt', type: 'text', data: { prompt: '参考《她会养你》第四集' } }],
        [],
      ),
      'node-initial-prompt',
    );
  });

  it('returns null when empty, multi-node, already selected, blank prompt, or already completed', () => {
    assert.equal(resolveAutoFocusStarterNodeId([], []), null);
    assert.equal(
      resolveAutoFocusStarterNodeId(
        [
          { id: 'n1', type: 'video', data: { prompt: 'A' } },
          { id: 'n2', type: 'image', data: { prompt: 'B' } },
        ],
        [],
      ),
      null,
    );
    assert.equal(
      resolveAutoFocusStarterNodeId(
        [{ id: 'n1', type: 'video', data: { prompt: 'A' } }],
        ['n1'],
      ),
      null,
    );
    assert.equal(
      resolveAutoFocusStarterNodeId(
        [{ id: 'n1', type: 'video', data: { prompt: '   ' } }],
        [],
      ),
      null,
    );
    assert.equal(
      resolveAutoFocusStarterNodeId(
        [{ id: 'n1', type: 'video', data: { prompt: 'A', status: 'completed' } }],
        [],
      ),
      null,
    );
    assert.equal(
      resolveAutoFocusStarterNodeId(
        [{ id: 'n1', type: 'video', data: { prompt: 'A', outputAssets: [{ id: 'a1' }] } }],
        [],
      ),
      null,
    );
  });
});
