import { toPublic } from '../../../shared/public-base';
import { prefetchDesignScene } from '../design/designClient';
import { prefetchAssetHistory, prefetchAssetList } from '../motion/assetClient';
import { prefetchGateway } from '../motion/gatewayClient';
import { prefetchIntegrationInfo } from '../motion/useIntegrationInfo';
import { prefetchSuperAgentWorkspace } from '../super-agent/superAgentClient';
import { isClientCacheEnabled } from '../utils/clientCacheMode';
import { externalAgentSetupAvailable, isCloudFeatureEnabled } from '../utils/cloudFeatures';
import { isKnownCloudGuest } from '../utils/cloudRuntime';
import { preloadStudioRoute } from './lazyPages';

function shouldSkipPrefetch(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return Boolean(connection?.saveData);
}

function shouldSkipIdleWarmup(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData) return true;
  return connection?.effectiveType === 'slow-2g' || connection?.effectiveType === '2g' || connection?.effectiveType === '3g';
}

const prefetchedDocuments = new Set<string>();
function prefetchDocumentLink(href: string): void {
  if (typeof document === 'undefined' || prefetchedDocuments.has(href)) return;
  prefetchedDocuments.add(href);
  const link = document.createElement('link');
  link.rel = 'prefetch';
  link.as = 'document';
  link.href = href;
  document.head?.appendChild(link);
}

function prefetchTvStudioResources(): void {
  prefetchDocumentLink(toPublic('/opentv-app/'));
}

/** Preloads both the route JS chunk and initial data required for a top-bar studio/surface. */
export function prefetchStudioTarget(target: string): void {
  if (target === 'tv' && !isCloudFeatureEnabled('opentvCloud')) return;
  preloadStudioRoute(target);
  if (!isClientCacheEnabled() || shouldSkipPrefetch()) return;

  if (target === 'image') {
    prefetchGateway();
    prefetchAssetList({ modality: 'image', source: 'generated', sort: 'newest', offset: 0, limit: 40 });
    prefetchAssetHistory();
    return;
  }
  if (target === 'video') {
    prefetchGateway();
    prefetchAssetList({ modality: 'video', source: 'generated', sort: 'newest', offset: 0, limit: 40 });
    prefetchAssetHistory();
    return;
  }
  if (target === 'audio') {
    prefetchGateway();
    prefetchAssetList({ modality: 'audio', sort: 'newest', offset: 0, limit: 40 });
    prefetchAssetHistory();
    return;
  }
  if (target === 'workflows') {
    if (!isKnownCloudGuest()) {
      void import('../scenario/scenarioClient').then(mod => mod.prefetchScenarioHub()).catch(() => {});
    }
    return;
  }
  if (target === 'mcp') {
    prefetchIntegrationInfo();
    return;
  }
  if (target === 'agent' || target === 'game') {
    prefetchSuperAgentWorkspace();
    return;
  }
  if (target === 'design') {
    if (!isKnownCloudGuest()) prefetchDesignScene('prototype');
    prefetchIntegrationInfo();
    return;
  }
  if (target === 'explore' || target === 'motion' || target === 'cinema') {
    prefetchGateway();
    return;
  }
  if (target === 'assets') {
    prefetchAssetList({ sort: 'newest', offset: 0, limit: 40 });
    prefetchAssetHistory();
    return;
  }
  if (target === 'tv') {
    prefetchTvStudioResources();
  }
}

const IDLE_WARMUP_DELAY_AFTER_LOAD_MS = 4000;

/**
 * Post-load idle metadata warmer.
 * Route JS/CSS chunks are intentionally warmed on sidebar hover/focus intent
 * (`prefetchStudioTarget`) rather than eagerly imported at startup, avoiding
 * 1+ MB bandwidth contention and unrelated stylesheet injections during LCP.
 */
export function scheduleIdleRouteWarmup(): () => void {
  if (typeof window === 'undefined' || !isClientCacheEnabled() || shouldSkipIdleWarmup()) {
    return () => {};
  }

  let cancelled = false;
  let initialTimer: number | undefined;
  let stepTimeout: number | undefined;
  let stepIdle: number | undefined;

  const tasks: Array<() => void> = [
    () => prefetchGateway(),
    () => {
      if (!isKnownCloudGuest() && externalAgentSetupAvailable()) {
        prefetchIntegrationInfo();
      }
    },
    () => {
      if (!isKnownCloudGuest()) {
        prefetchTvStudioResources();
      }
    },
  ];

  let index = 0;
  const runNext = () => {
    if (cancelled || index >= tasks.length) return;
    tasks[index++]();
    if (index < tasks.length) scheduleStep();
  };

  const scheduleStep = () => {
    if (cancelled) return;
    if (typeof window.requestIdleCallback === 'function') {
      stepIdle = window.requestIdleCallback(() => {
        stepIdle = undefined;
        runNext();
      }, { timeout: 2000 });
    } else {
      stepTimeout = window.setTimeout(() => {
        stepTimeout = undefined;
        runNext();
      }, 300);
    }
  };

  const armTimer = () => {
    if (cancelled) return;
    initialTimer = window.setTimeout(() => {
      initialTimer = undefined;
      scheduleStep();
    }, IDLE_WARMUP_DELAY_AFTER_LOAD_MS);
  };

  const onLoad = () => armTimer();
  if (document.readyState === 'complete') {
    armTimer();
  } else {
    window.addEventListener('load', onLoad, { once: true });
  }

  return () => {
    cancelled = true;
    window.removeEventListener('load', onLoad);
    if (initialTimer !== undefined) window.clearTimeout(initialTimer);
    if (stepTimeout !== undefined) window.clearTimeout(stepTimeout);
    if (stepIdle !== undefined && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(stepIdle);
    }
  };
}
