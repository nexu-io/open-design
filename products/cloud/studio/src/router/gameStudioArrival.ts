import type { WorkspacePage } from '../motion/workspacePageRouting';
import { sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import type { V2RouteArrivalDescriptor } from './routeRegistry';

export function resolveV2GameStudioArrival(
  page: WorkspacePage,
  defaultArrivalKey: string,
): V2RouteArrivalDescriptor {
  const gameWorkId = sanitizeV2EntityId(page.gameId);
  if (gameWorkId) {
    return {
      arrivalKey: `work_detail:game:${gameWorkId}`,
      page: 'work_detail',
      scene: 'game',
      studio: 'game',
      workType: 'game',
      workId: gameWorkId,
    };
  }
  if (page.gameNews) {
    return {
      arrivalKey: 'studio:game:community',
      page: 'studio',
      scene: 'community',
      studio: 'game',
      workType: 'game',
    };
  }
  if (page.gameTemplates) {
    return {
      arrivalKey: 'studio:game:templates',
      page: 'studio',
      scene: 'templates',
      studio: 'game',
      workType: 'game',
    };
  }
  return {
    arrivalKey: defaultArrivalKey,
    page: 'studio',
    scene: 'game',
    studio: 'game',
    workType: 'game',
  };
}
