import type { HostMapping } from '../../../build/resolve-host.ts';

export default [
  { from: 'studio/src/motion/privateSession.ts', to: './runtime.ts', exports: ['privateSessionEnabled'] },
  { from: 'studio/src/motion/chatOwnerBinding.ts', to: './runtime.ts', exports: ['captureChatSubmission'] },
  { from: 'studio/src/motion/chatOwner.ts', to: './runtime.ts', exports: ['captureChatSubmission', 'onceChatAccountBound'] },
  { from: 'studio/src/gameHostBoundary/guestSend.ts', to: './draft.ts',
    exports: ['canAccessGuestDraft', 'useGuestSendPermission'] },
  { from: 'studio/src/gameHostBoundary/availability.ts', to: './runtime.ts',
    exports: ['modelCatalogAvailable', 'useGameDraftGuard', 'useUnsentContent', 'useGameSessionRetry', 'useGameDraftReady', 'useGameBillingAvailable'] },
  { from: 'studio/src/gameHostBoundary/account.ts', to: './boundary.ts',
    exports: ['subscribeAccountChanged', 'notifyAccountChanged', 'notifyUpgradePlansOpened', 'startPublishSignIn', 'startHostedAuthRenewal', 'usePublishSession', 'runUpgradeHandoff', 'useAccountLifetime', 'accountGatewayRequest', 'reportAuthFailure'] },
  { from: 'studio/src/motion/AccountSettings.tsx', to: './runtime.ts', exports: ['useAccountSummary', 'markHostedAccountSignedOut'] },
  { from: 'studio/src/motion/accountLogin.ts', to: './index.ts', exports: ['startAccountLogin'] },
  { from: 'studio/src/motion/directSignIn.ts', to: './index.ts', exports: ['startDirectAccountSignIn'] },
  { from: 'studio/src/motion/useProviderDirectory.ts', to: './index.ts', exports: ['notifyProvidersChanged'] },
  { from: 'studio/src/motion/authRecoveryStore.ts', to: './index.ts', exports: ['currentReturnToPath', 'matchesAuthReturnPath'] },
  { from: 'studio/src/motion/game/gameAuthPrompt.ts', to: './prompt.ts',
    exports: ['isConfirmedCloudGuest', 'canPromptGameInteractionSignIn', 'requestInteractionSignIn'] },
  { from: 'studio/src/utils/cloudRuntime.ts', to: './runtime.ts',
    exports: ['getCloudAuthHint', 'getCachedCloudDisklessMode', 'isKnownCloudGuest', 'useIsKnownCloudGuest',
      'subscribeCloudAuthHint', 'subscribeCloudDisklessMode', 'useCloudAccountEpoch', 'useCloudDisklessMode', 'usePrivateCacheEpoch'] },
] satisfies HostMapping[];
