import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { shouldToggleMediaPlayOnStageClick } from '../web/src/components/canvas/nodes/mediaNodeSelection.ts';

describe('VideoNode click-to-select vs play/pause policy (Option A)', () => {
  it('lets unselected or multi-selected clicks bubble to React Flow without starting playback', () => {
    assert.equal(shouldToggleMediaPlayOnStageClick({ selected: false, selectedCount: 0 }), false);
    assert.equal(shouldToggleMediaPlayOnStageClick({ selected: false, selectedCount: 1 }), false);
    assert.equal(shouldToggleMediaPlayOnStageClick({ selected: true, selectedCount: 2 }), false);
    assert.equal(shouldToggleMediaPlayOnStageClick({ selected: undefined, selectedCount: 0 }), false);
  });

  it('lets modifier-key clicks bubble for multi-select toggling even when single-selected', () => {
    assert.equal(shouldToggleMediaPlayOnStageClick({ selected: true, selectedCount: 1, shiftKey: true }), false);
    assert.equal(shouldToggleMediaPlayOnStageClick({ selected: true, selectedCount: 1, metaKey: true }), false);
    assert.equal(shouldToggleMediaPlayOnStageClick({ selected: true, selectedCount: 1, ctrlKey: true }), false);
  });

  it('lets clicks on an already focused video bubble to the SuperAgent composer', () => {
    assert.equal(shouldToggleMediaPlayOnStageClick({ selected: true, selectedCount: 1, attachMediaOnClick: true }), false);
  });

  it('toggles inline playback on plain click only when the video node is already single-selected', () => {
    assert.equal(shouldToggleMediaPlayOnStageClick({ selected: true, selectedCount: 1 }), true);
    assert.equal(
      shouldToggleMediaPlayOnStageClick({
        selected: true,
        selectedCount: 1,
        shiftKey: false,
        metaKey: false,
        ctrlKey: false,
      }),
      true,
    );
  });
});
