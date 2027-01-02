import type { HostMapping } from "../../../build/resolve-host.ts";

export default [
  { from: "studio/src/utils/workspaceLink.ts", to: "./workspaceLink.ts", exports: ["resolveWorkspaceLink", "openWorkspaceLink"] },
  { from: "studio/src/router/V2RouteContext.tsx", to: "./routeContext.ts", exports: ["useV2RouteContext"] },
  {
    from: "studio/src/motion/superAgentHandoff.ts",
    to: "./handoff.ts",
    exports: [
      "ownsHandoff",
      "queueSuperAgentHandoff",
      "holdSuperAgentHandoff",
      "consumeSuperAgentHandoff",
      "consumeSuperAgentHandoffEntry",
      "isOptimisticAutoSendHandoff",
      "subscribeSuperAgentHandoff",
      "usePendingSuperAgentHandoff",
    ],
  },
] as const satisfies readonly HostMapping[];
