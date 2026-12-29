import { apiPath, readPublicBase } from '../../../../../shared/public-base.ts';
import { hostedApiPrefix } from '../../../../../packages/opentv-shared/api-prefix.ts';

// Selected only by web/vite.config.ts for standalone web and desktop.
// The remake endpoint serves byte ranges from examples/*/final.mp4.
export const streamPreviews = true;
const sampleBase = readPublicBase() ? apiPath(hostedApiPrefix) : '/api';

export const neonRain = {
  poster: new URL('../../../examples/short-drama-neon-rain/thumb-2.webp', import.meta.url).href,
  video: sampleBase + '/remake/sample-media/sample-neon-rain/video',
};

export const cyberChangan = {
  poster: new URL('../../../examples/comic-drama-cyber-changan/thumb-2.webp', import.meta.url).href,
  video: sampleBase + '/remake/sample-media/sample-cyber-changan/video',
};
