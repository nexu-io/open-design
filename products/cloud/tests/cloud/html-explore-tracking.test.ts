import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  V2_AREAS,
  V2_ELEMENTS,
  V2_PAGES,
  V2_PAGE_SCENES,
  V2_STUDIOS,
  V2_WORK_TYPES,
} from '../../tracking/v2/enums.ts';

describe('HTML Explore Tracking v2 contract self-test', () => {
  it('uses only schema-locked V2 pages, scenes, areas, elements, studios, and work types', () => {
    const pages: readonly string[] = V2_PAGES;
    const scenes: readonly string[] = V2_PAGE_SCENES;
    const areas: readonly string[] = V2_AREAS;
    const elements: readonly string[] = V2_ELEMENTS;
    const studios: readonly string[] = V2_STUDIOS;
    const workTypes: readonly string[] = V2_WORK_TYPES;

    for (const p of ['explore', 'work_detail']) assert.ok(pages.includes(p), `Missing page: ${p}`);
    assert.ok(scenes.includes('live_artifact'), 'Missing scene: live_artifact');
    for (const a of ['explore_feed', 'explore_tabs', 'modal', 'publish_popover']) {
      assert.ok(areas.includes(a), `Missing area: ${a}`);
    }
    for (const e of ['detail', 'remix', 'like', 'favorite', 'share', 'copy_link', 'filter', 'sort', 'create']) {
      assert.ok(elements.includes(e), `Missing element: ${e}`);
    }
    for (const s of ['game', 'motion', 'design']) assert.ok(studios.includes(s), `Missing studio: ${s}`);
    for (const w of ['game', 'ppt', 'motion', 'website', 'prototype', 'other']) {
      assert.ok(workTypes.includes(w), `Missing workType: ${w}`);
    }
  });
});
