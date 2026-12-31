import { Suspense } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { SectionErrorBoundary } from '../../src/components/SectionErrorBoundary';
import { loadExecutionTimelineComponent, preloadExecutionTimeline } from '../../src/super-agent/executionTimelinePreload';
import { warmModule } from '../../src/utils/chunkLoadRecovery';
import { bindVitePreloadErrorReload, lazyWithChunkReload, preloadableLazyWithChunkReload } from '../../src/utils/chunkReload';

bindVitePreloadErrorReload();
const Page = lazyWithChunkReload(() => import('fixture-view').then(module => ({ default: module.View })));
const Timeline = preloadableLazyWithChunkReload(loadExecutionTimelineComponent);
const root = createRoot(document.getElementById('root')!);
document.getElementById('open')!.onclick = () => {
  if (location.pathname.includes('cancel')) {
    window.addEventListener('beforeunload', event => { event.preventDefault(); event.returnValue = true; });
  }
  if (location.pathname.includes('concurrent')) {
    void warmModule(() => new Promise(resolve => setTimeout(resolve, 5000)));
  }
  if (location.pathname.startsWith('/shared-')) {
    // Start both consumers in the same task, before the import can settle.
    preloadExecutionTimeline();
    flushSync(() => root.render(<SectionErrorBoundary><Suspense fallback="Loading"><Timeline /></Suspense></SectionErrorBoundary>));
    return;
  }
  root.render(<SectionErrorBoundary><Suspense fallback="Loading"><Page /></Suspense></SectionErrorBoundary>);
};
