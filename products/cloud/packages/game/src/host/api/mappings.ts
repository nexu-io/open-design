import type { HostMapping } from '../../../build/resolve-host.ts';

export default [
  { from: 'studio/src/gameHostBoundary/api.ts', to: './boundary.ts',
    exports: ['gameFetch', 'getGameFetch', 'gameResourceUrl', 'createGameEventSource', 'onGameApiDispose', 'gamePageHideHandler'] },
  { from: 'shared/api-paths.ts', to: './paths.ts',
    exports: ['apiUrl', 'apiRelativePath', 'CLOUD_API_PREFIX', 'LEGACY_API_PREFIX', 'CLOUD_API_GROUPS'] },
  { from: 'studio/src/motion/useWorkspace.ts', to: './client.ts', exports: ['motionApi'] },
  { from: 'studio/src/motion/useMediaCatalog.ts', to: './media.ts', exports: ['useMediaCatalog'] },
  { from: 'studio/src/utils/studioApiFetch.ts', to: './studio.ts', exports: ['studioApiFetch', 'studioProjectUrl'] },
  { from: 'studio/src/motion/gatewayClient.ts', to: './client.ts', exports: ['gatewayRequest', 'loadGateway'] },
  { from: 'studio/src/motion/assetClient.ts', to: './client.ts', exports: ['assetRequest', 'listAssetsCached', 'uploadLibraryAsset'] },
  { from: 'studio/src/motion/useAgentRuntimes.ts', to: './agents.ts',
    exports: ['useAgentRuntimes', 'useCloudPickerReturns', 'notifyRuntimesChanged', 'inspectBridgeAgent', 'openAgentRuntimesSettings'] },
  { from: 'studio/src/motion/useLocalAgents.ts', to: './agents.ts', exports: ['notifyAgentsChanged', 'useLocalAgents'] },
  { from: 'studio/src/components/webPublishClient.ts', to: './publish.ts',
    exports: ['supportsHostedWebPublish', 'WebPublishApiError', 'webPublishClient', 'webPublishErrorKind'] },
] as const satisfies readonly HostMapping[];
