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
  ['', '/studios/ads'],
  ['', '/studios/ads/text-to-image'],
  ['', '/studios/ads/text-to-video'],
  ['', '/scenarios/design-full-chain'],
  ['', '/scenarios/black-friday'],
];

describe('Tracking v2 product attribution for route arrivals', () => {
  it('resolves Marketing Studio routes (/studios/ads, scenes, and scenarios) with accurate v2 studio and work_type', () => {
    const ctx = (pathname: string) => ({ templatesPage: false, standaloneMcp: false, pathname });
    expect(resolveV2PageArrival(readWorkspacePage('', '', '/studios/ads'), ctx('/studios/ads'))).toMatchObject({
      arrivalKey: 'studio:ads',
      page: 'studio',
      scene: 'workflows',
      studio: 'motion',
      workType: 'none',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('', '', '/studios/ads/text-to-image'), ctx('/studios/ads/text-to-image')),
    ).toMatchObject({
      arrivalKey: 'studio:ads:image',
      page: 'studio',
      scene: 'workflows',
      studio: 'motion',
      workType: 'design',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('', '', '/studios/ads/text-to-video'), ctx('/studios/ads/text-to-video')),
    ).toMatchObject({
      arrivalKey: 'studio:ads:video',
      page: 'studio',
      scene: 'workflows',
      studio: 'motion',
      workType: 'motion',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('', '', '/scenarios/design-full-chain'), ctx('/scenarios/design-full-chain')),
    ).toMatchObject({
      arrivalKey: 'studio:scenario:design-full-chain',
      page: 'studio',
      scene: 'workflows',
      studio: 'motion',
      workType: 'design',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('', '', '/scenarios/black-friday'), ctx('/scenarios/black-friday')),
    ).toMatchObject({
      arrivalKey: 'studio:scenario:black-friday',
      page: 'studio',
      scene: 'workflows',
      studio: 'motion',
      workType: 'other',
    });
  });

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

  it('resolves /studios/ads specialty arrivals to studio:ads with motion studio attribution', () => {
    const arrival = resolveV2PageArrival(readWorkspacePage('', '', '/studios/ads'), {
      templatesPage: false,
      standaloneMcp: false,
      pathname: '/studios/ads',
    });
    expect(arrival).toEqual({
      arrivalKey: 'studio:ads',
      page: 'studio',
      scene: 'workflows',
      studio: 'motion',
      workType: 'none',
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
