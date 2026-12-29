import assert from 'node:assert/strict';
import test from 'node:test';
import { cloudFeatures } from '../../opentv-shared/cloud-features.ts';
import { cloudEnabled, cloudScope, switchWorkspace } from '../web/src/api/cloud.ts';
import { resolveMultiCanvasUiState } from '../web/src/components/chrome/multiCanvasPolicy.ts';

test('cloudFeatures disables MultiCanvas in cloud mode while desktop remains enabled', () => {
  assert.equal(cloudFeatures.MultiCanvas, false);

  // Desktop / local mode (no cloud workspace scope): multi-canvas remains enabled.
  switchWorkspace(undefined);
  assert.equal(cloudEnabled('MultiCanvas'), true);

  // Cloud mode: MultiCanvas stays disabled even if server payload matches default cloudFeatures.
  switchWorkspace('ws_single_canvas_test');
  try {
    cloudScope()!.features = { ...cloudFeatures };
    assert.equal(cloudEnabled('MultiCanvas'), false);
    // Even if an unknown server toggles MultiCanvas=true while static cloudFeatures.MultiCanvas=false,
    // cloudEnabled stays fail-closed until explicitly opted in.
    cloudScope()!.features = { MultiCanvas: true };
    assert.equal(cloudEnabled('MultiCanvas'), false);
  } finally {
    switchWorkspace(undefined);
  }
});

test('resolveMultiCanvasUiState hides creation/switcher for new single-canvas cloud projects and preserves legacy multi-canvas access', () => {
  // Desktop mode (MultiCanvas=true): full creation + switcher + template adds canvas
  assert.deepEqual(resolveMultiCanvasUiState(true, 1), {
    canCreateCanvas: true,
    showCanvasSwitcher: true,
    applyTemplateMode: 'new-canvas',
  });

  // Cloud mode new project (MultiCanvas=false, 1 canvas): clean single-canvas UI, template opens new project
  assert.deepEqual(resolveMultiCanvasUiState(false, 1), {
    canCreateCanvas: false,
    showCanvasSwitcher: false,
    applyTemplateMode: 'new-project',
  });

  // Cloud mode legacy multi-canvas project (MultiCanvas=false, >=2 canvases): switcher stays reachable, "+ New Canvas" hidden
  assert.deepEqual(resolveMultiCanvasUiState(false, 2), {
    canCreateCanvas: false,
    showCanvasSwitcher: true,
    applyTemplateMode: 'new-project',
  });
});
