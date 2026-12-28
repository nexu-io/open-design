import { sanitizeSnakeEnum } from '../../../../tracking/v2/contract.ts';
import { trackV2ElementClicked } from '../../motion/trackingV2';
import { send } from '../../motion/reporting';
import type { GamePublishPlatformId } from './platforms';

/**
 * Publish wizard clicks, one per platform action (see tracking/README.md, `area=game_publish`).
 * Only the platform and the action are sent; never titles, links or file names. `send` never throws into the UI.
 */
export function reportGamePublishClick(element: 'choose_platform' | 'download_package' | 'open_platform_link', platformId: GamePublishPlatformId | undefined) {
  if (!platformId) return;
  trackV2ElementClicked({
    page: 'studio', area: 'game_publish', element, option_value: sanitizeSnakeEnum(platformId),
  }, { studio: 'game', workType: 'game' });
  send('ui_click', { page_name: 'creative_studio', area: 'game_publish', element, studio_id: 'game', publish_platform: platformId });
}
