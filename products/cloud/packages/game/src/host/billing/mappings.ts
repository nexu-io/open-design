import type { HostMapping } from "../../../build/resolve-host.ts";

export default [
  { from: "studio/src/motion/campaignAttribution.ts", to: "./campaignAttribution.ts",
    exports: ["YEAR_END_CAMPAIGN", "campaignPlansAttribution", "campaignPricingHref", "campaignPricingUrl",
      "campaignRechargeUrl", "newCampaignEntryId", "pricingLinkTargetProps", "productCampaignSource", "publishUnlistedSource", "useBlackFridayActive"] },
  { from: "studio/src/motion/entitlementModalBus.ts", to: "./upgrade.ts",
    exports: ["hasEntitlementModalListeners", "usesEmbeddedGuestSignIn", "openEntitlementModal", "markExternalCheckoutPending", "isCloudWebMode", "useCloudWebMode"] },
  { from: "studio/src/motion/entitlementAttribution.ts", to: "./attribution.ts",
    exports: ["readAccountPlan", "useCheckoutReturnRefresh", "rememberActiveTemplateAttribution", "clearActiveTemplateAttribution", "syncTemplateAttributionForProject", "resolveTemplateAttribution", "templateTrackingIds"] },
  { from: "studio/src/motion/upgradeRouting.ts", to: "./upgrade.ts", exports: ["openPlansDialogWith", "routeUpgradeClick"] },
  { from: "studio/src/motion/upgradeIntent.ts", to: "./upgrade.ts", exports: ["clearUpgradeIntent"] },
  { from: "studio/src/motion/BalanceEntry.tsx", to: "./balance.ts", exports: ["formatBalance", "quotaShare"] },
  { from: "studio/src/motion/monetization/monetizationGateBus.ts", to: "./gates.ts",
    exports: ["openMonetizationGate", "openBalanceGate", "openConcurrencyGate", "openResolutionGate", "requiredPlanForResolution", "failureCardHookId", "handleMonetizationGateError", "detectMonetizationGateFromError", "resolveWorkspaceBillingNotice", "closeMonetizationGate", "notifyEntitlementStateChanged", "buildCloudSubscriptionUrl", "getHostedSubscriptionAccount"] },
  { from: "studio/src/motion/monetization/FirstExportUpsellBar.tsx", to: "./FirstExportUpsellBar.tsx",
    exports: ["FirstExportUpsellBar", "isFirstExportUpsellVisible"] },
  { from: "studio/src/motion/monetization/SignupGrantRescueHint.tsx", to: "./SignupGrantRescueHint.tsx",
    exports: ["SignupGrantRescueHint"] },
] as const satisfies readonly HostMapping[];
