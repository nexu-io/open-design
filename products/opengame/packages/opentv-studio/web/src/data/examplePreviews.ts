import { apiPath } from '../../../../../shared/public-base.ts';
import { hostedApiPrefix } from '@shared/api-prefix';

export const streamPreviews = true;

function preview(id: string) {
  const base = apiPath(`${hostedApiPrefix}/examples/${id}`);
  return { poster: `${base}/poster.png`, video: `${base}/preview.mp4` };
}

export const neonRain = preview('short-drama-neon-rain');
export const cyberChangan = preview('comic-drama-cyber-changan');
