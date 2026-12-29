import type { HostMapping } from "../../../build/resolve-host.ts";

export default [
  {
    from: "studio/src/motion/reporting.ts",
    to: "./reporting.ts",
    exports: ["send", "newTrackingId", "optionId", "searchKeyword", "slugField", "modelFields", "embeddedView"],
  },
  {
    from: "studio/src/motion/trackingV2.ts",
    to: "./trackingV2.ts",
    exports: [
      "getV2ActivePageContext", "isTrackingV2Protocol", "onTrackingV2Activated", "readV2ShareReferral", "trackV2ElementClicked",
      "trackV2ElementViewed", "trackV2ElementViewedWithEntryId", "trackV2SearchFinished", "trackV2WorkLoadFinished",
    ],
  },
  {
    from: "studio/src/motion/trackingContext.ts",
    to: "./context.ts",
    exports: ["getMotionSignedIn", "UPGRADE_PLANS_OPENED_EVENT"],
  },
] satisfies HostMapping[];
