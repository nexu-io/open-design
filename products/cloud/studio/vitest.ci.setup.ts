import { performance } from 'node:perf_hooks';
import * as streams from 'node:stream/web';

// vmThreads gives a DOM test file only happy-dom's globals. These are the Node ones that tests also use.
globalThis.performance.getEntriesByType ??= performance.getEntriesByType.bind(performance) as typeof globalThis.performance.getEntriesByType;
for (const name of ['CompressionStream', 'DecompressionStream'] as const) globalThis[name] ??= streams[name] as never;
