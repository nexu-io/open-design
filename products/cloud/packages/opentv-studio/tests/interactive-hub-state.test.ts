import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { deriveInteractiveHubStoriesState } from '../web/src/components/interactive/interactiveHubState.ts';
import { getInteractiveStudioCopy } from '../web/src/i18n/interactive-studio.ts';

describe('OPEND-8521: InteractiveHubView CLS-free loading and hero CTA state', () => {
  it('reserves my-stories skeleton and keeps featured CTA secondary while stories are loading', () => {
    const state = deriveInteractiveHubStoriesState(undefined, false);
    assert.deepEqual(state, {
      storiesLoading: true,
      showMyStoriesSection: true,
      showResumeSkeleton: true,
      featuredCtaVariant: 'secondary',
    });
  });

  it('promotes featured CTA to primary and hides my-stories section when user has zero stories', () => {
    const state = deriveInteractiveHubStoriesState([], false);
    assert.deepEqual(state, {
      storiesLoading: false,
      showMyStoriesSection: false,
      showResumeSkeleton: false,
      featuredCtaVariant: 'primary',
    });
  });

  it('keeps featured CTA secondary and renders my-stories cards when stories exist', () => {
    const state = deriveInteractiveHubStoriesState([{ id: 'story-1' }], false);
    assert.deepEqual(state, {
      storiesLoading: false,
      showMyStoriesSection: true,
      showResumeSkeleton: false,
      featuredCtaVariant: 'secondary',
    });
  });

  it('exposes retry section and restores featured CTA on load error', () => {
    const state = deriveInteractiveHubStoriesState(undefined, true);
    assert.deepEqual(state, {
      storiesLoading: false,
      showMyStoriesSection: true,
      showResumeSkeleton: false,
      featuredCtaVariant: 'primary',
    });
  });
});

describe('OPEND-8788: unified interactive template taxonomy and single filter bar', () => {
  it('merges 成品样片 and 结构模板 into unified template copy across zh-CN and en-US', () => {
    const zhCopy = getInteractiveStudioCopy('zh-CN');
    const enCopy = getInteractiveStudioCopy('en-US');

    assert.equal('samples' in zhCopy.hub, false);
    assert.equal('skeletons' in zhCopy.hub, false);
    assert.equal('trySample' in zhCopy.hub, false);
    assert.equal(zhCopy.hub.useTemplate, '使用模板');
    assert.equal(zhCopy.topology.template, '模板');
    assert.equal('sample' in zhCopy.topology, false);

    assert.equal('samples' in enCopy.hub, false);
    assert.equal('skeletons' in enCopy.hub, false);
    assert.equal('trySample' in enCopy.hub, false);
    assert.equal(enCopy.hub.useTemplate, 'Use template');
    assert.equal(enCopy.topology.template, 'Template');
    assert.equal('sample' in enCopy.topology, false);
  });

  it('renders a single unified filter bar without separate playable/skeleton type pills', () => {
    const source = readFileSync(
      new URL('../web/src/components/interactive/InteractiveHubView.tsx', import.meta.url),
      'utf8',
    );
    assert.match(source, /className="otv-ig-filter-bar"/);
    assert.doesNotMatch(source, /hub\.samples|hub\.skeletons|hub\.trySample/);
  });
});
