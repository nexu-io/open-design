import type { HostMapping } from "../../../build/resolve-host.ts";

export default [
  { from: "studio/src/motion/privateAccountStorage.ts", to: "./keys.ts", exports: ["READ_TASK_RESULT_PREFIX"] },
  {
    from: "studio/src/utils/studioUiPreferences.ts",
    to: "./preferences.ts",
    exports: ["readStudioUiPreferences", "writeStudioUiPreferences"],
  },
  {
    from: "studio/src/gameHostBoundary/storage.ts",
    to: "./boundary.ts",
    exports: ["readStorage", "writeStorage", "storageKeys", "subscribeStorage", "notifyStorage", "hydrateStorage", "flushStorage", "storageLifetime", "captureStorageScope"],
  },
  {
    from: "studio/src/motion/swrCache.ts",
    to: "./swrCache.ts",
    exports: [
      "getPrivateAccountLeaveEpoch", "getPrivateStorageEpoch", "isCurrentPrivateStorageEpoch", "isVerifyingPrivateOwner", "waitForPrivateOwnerVerification", "subscribePrivateStorageInvalidation",
      "getPrivateCacheEpoch", "getPrivateSwrIdentity", "subscribePrivateCacheInvalidation",
      "subscribePrivateAccountChanged", "subscribePrivateSwrIdentity", "readSwrCache", "writeSwrCache",
    ],
  },
] satisfies HostMapping[];
