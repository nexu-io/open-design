import { describe, expect, it } from 'vitest';
import { SPA_ROUTE_PREFIXES } from '../../../shared/spa-routes';
import { isV2AttributionGap, resolveV2AttributionScope } from '../../../tracking/v2/attribution';
import { readWorkspacePage } from '../motion/workspacePageRouting';
import { resolveV2PageArrival } from './routeRegistry';

const ROUTE_SAMPLES: ReadonlyArray<readonly [search: string, pathname: string]> = [
  ...SPA_ROUTE_PREFIXES.filter(prefix => prefix !== '/404').map(prefix => ['', prefix] as const),
  ['', '/explore/community'],
  ['', '/plugins'],
  ['?mode=game', '/agent'],
  ['?mode=game&view=news', '/agent'],
  ['?mode=game&view=templates', '/agent'],
  ['?mode=motion', '/agent'],
  ['?mode=design', '/agent'],
  ['?settings=account', '/settings'],
  ['?settings=subscription', '/settings'],
  ['?settings=models', '/settings'],
  ['', '/assets/asset-1'],
  ['?template=tpl-1', '/templates'],
  ['', '/game/game-1'],
  ['', '/design/projects'],
  ['', '/editor/project-1'],
];

describe('Tracking v2 product attribution for route arrivals', () => {
  it('gives every work_type=none route arrival a studio or an explicit platform marker', () => {
    const gaps: string[] = [];
    let checked = 0;
    for (const [search, pathname] of ROUTE_SAMPLES) {
      const arrival = resolveV2PageArrival(readWorkspacePage(search, '', pathname), {
        templatesPage: pathname === '/templates',
        standaloneMcp: false,
        pathname,
      });
      if (!arrival) continue;
      checked += 1;
      const record = {
        studio: arrival.studio,
        work_type: arrival.workType,
        attribution_scope: resolveV2AttributionScope({
          event_name: 'page_viewed',
          studio: arrival.studio,
          work_type: arrival.workType,
          page: arrival.page,
          scene: arrival.scene,
          work_id: arrival.workId,
        }),
      };
      if (isV2AttributionGap(record)) gaps.push(`${pathname}${search} -> ${arrival.arrivalKey}`);
    }
    expect(checked).toBeGreaterThan(15);
    expect(gaps).toEqual([]);
  });

  it('resolves /studios/ads and /scenarios to marketing+workflows and /short-drama and /studios/tv to tv+short_drama', () => {
    const adsArrival = resolveV2PageArrival(readWorkspacePage('', '', '/studios/ads'), {
      templatesPage: false,
      standaloneMcp: false,
      pathname: '/studios/ads',
    });
    expect(adsArrival).toEqual({
      arrivalKey: 'studio:ads',
      page: 'studio',
      scene: 'workflows',
      studio: 'marketing',
      workType: 'motion',
    });

    const scenarioArrival = resolveV2PageArrival(readWorkspacePage('', '', '/scenarios'), {
      templatesPage: false,
      standaloneMcp: false,
      pathname: '/scenarios',
    });
    expect(scenarioArrival).toEqual({
      arrivalKey: 'studio:scenarios',
      page: 'studio',
      scene: 'workflows',
      studio: 'marketing',
      workType: 'motion',
    });

    const dramaArrival = resolveV2PageArrival(readWorkspacePage('', '', '/short-drama'), {
      templatesPage: false,
      standaloneMcp: false,
      pathname: '/short-drama',
    });
    expect(dramaArrival).toEqual({
      arrivalKey: 'studio:short-drama',
      page: 'studio',
      scene: 'short_drama',
      studio: 'tv',
      workType: 'motion',
    });

    const canonicalTvArrival = resolveV2PageArrival(readWorkspacePage('', '', '/studios/tv'), {
      templatesPage: false,
      standaloneMcp: false,
      pathname: '/studios/tv',
    });
    expect(canonicalTvArrival).toEqual({
      arrivalKey: 'studio:tv',
      page: 'studio',
      scene: 'short_drama',
      studio: 'tv',
      workType: 'motion',
    });

    const defaultAppsArrival = resolveV2PageArrival(readWorkspacePage('', '', '/apps'), {
      templatesPage: false,
      standaloneMcp: false,
      pathname: '/apps',
    });
    expect(defaultAppsArrival).toEqual({
      arrivalKey: 'studio:apps',
      page: 'studio',
      scene: 'workflows',
      studio: 'tv',
      workType: 'motion',
    });

    const dramaAdAppArrival = resolveV2PageArrival(readWorkspacePage('', '', '/apps/drama-ad'), {
      templatesPage: false,
      standaloneMcp: false,
      pathname: '/apps/drama-ad',
    });
    expect(dramaAdAppArrival).toEqual({
      arrivalKey: 'studio:apps:drama-ad',
      page: 'studio',
      scene: 'workflows',
      studio: 'tv',
      workType: 'motion',
    });

    const customWorkflowAppArrival = resolveV2PageArrival(readWorkspacePage('', '', '/apps/campaign-batch'), {
      templatesPage: false,
      standaloneMcp: false,
      pathname: '/apps/campaign-batch',
    });
    expect(customWorkflowAppArrival).toEqual({
      arrivalKey: 'studio:apps:campaign-batch',
      page: 'studio',
      scene: 'workflows',
      studio: 'marketing',
      workType: 'motion',
    });
  });

  it('preserves explicit Design Studio sub-scene attribution while keeping bare /studios/design default', () => {
    const baseCtx = { templatesPage: false, standaloneMcp: false };
    expect(
      resolveV2PageArrival(readWorkspacePage('', '', '/studios/design'), { ...baseCtx, pathname: '/studios/design' }),
    ).toEqual({
      arrivalKey: 'studio:design',
      page: 'studio',
      scene: 'design',
      studio: 'design',
      workType: 'design',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('?scene=deck', '', '/studios/design'), { ...baseCtx, pathname: '/studios/design' }),
    ).toEqual({
      arrivalKey: 'studio:design:deck',
      page: 'studio',
      scene: 'deck',
      studio: 'design',
      workType: 'ppt',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('?scene=web-clone', '', '/studios/design'), { ...baseCtx, pathname: '/studios/design' }),
    ).toEqual({
      arrivalKey: 'studio:design:web-clone',
      page: 'studio',
      scene: 'web_clone',
      studio: 'design',
      workType: 'website',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('?scene=mobile-app', '', '/studios/design'), { ...baseCtx, pathname: '/studios/design' }),
    ).toEqual({
      arrivalKey: 'studio:design:mobile-app',
      page: 'studio',
      scene: 'mobile_app',
      studio: 'design',
      workType: 'prototype',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('?scene=document', '', '/studios/design'), { ...baseCtx, pathname: '/studios/design' }),
    ).toEqual({
      arrivalKey: 'studio:design:document',
      page: 'studio',
      scene: 'document',
      studio: 'design',
      workType: 'design',
    });
  });
});
