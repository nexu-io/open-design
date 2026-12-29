// Standalone imports both together after consent. The mounted app has no local SDK.
export { createWebLens } from '@powerformer/lens/web';
export { syncTracertPlugin } from '@powerformer/lens/plugins/tracert/sync';
export { observeFrames } from './renderer-performance.ts';
export { sampleFps } from './fps.ts';
export { pageFields, trackingQueue } from './page-privacy.ts';
