# Cloud Monetization Touchpoint Catalog

Single-source inventory of active Cloud Studio monetization touchpoints, campaign skin-sync files, and retired touchpoints. Keep this table updated in the same PR whenever a touchpoint slot is added, moved, or retired.

> **Merged baseline note:** Authoritative `products/cloud` state on `open-design@next` combines `#1876` / `#1981` (unified `ModelPickerMenu`, OpenTV `TvStageQuoteCard`, resolution tracking), `#2089` (synced `#1936` + `#2014` consolidation & MCP recovery, retaining brand-green `Free` chip in model pickers), and `#2093` (curated Wave 2 subset: E21 `GenerationWaitUpsellBar`, E22 `TemplateUsageBadge`, E25 `MonthlyToAnnualNudgeBar`, E26 A `AccountTierUpgradeBar`, E26 C dot-bar + avatar ring; `QuotaAlertToast` and `ReturningUserUpsellBar` intentionally excluded).

---

## Active Touchpoints by Zone

### Zone 1 — Global Chrome, Campaigns & Unified Gate Host

| ID | Touchpoint | Component & Source | Mount Locations | Notes & Boundaries |
| --- | --- | --- | --- | --- |
| G1 | Global top campaign banner | `BlackFridayTopBanner` (`studio/src/motion/BlackFridayTopBanner.tsx`) | `WorkspaceFrame.tsx` | Full-width top strip during active campaign window; daily dismiss (`dismissBannerToday`) |
| G2 | Top-right sole upgrade CTA | `PricingEntry` (`studio/src/motion/PricingEntry.tsx`) | `HomeTopNav`, `AppSidebar`, `AppsCornerEntries`, `WorkspaceFrame` | Sole top-right commercial pill (`#1379`); localized `t('60% off')` badge (`#1380`) |
| G3 / E26 v2 | Slim avatar balance ring & hover 20-dot card | `BalanceEntry` (`studio/src/motion/BalanceEntry.tsx`), `ApplicationChrome.tsx` | Top-right account trigger & hover dropdown | 2px concentric ring (neutral healthy / crimson `≤25%` or depleted); 20-dot card; tiered upgrade row; Ultra pure top-up row; Team non-Owner contact notice (`#1994`) |
| G4 | Sidebar bottom upgrade card | `SidebarUpgradeCard` (`studio/src/motion/SidebarUpgradeCard.tsx`) | `AppSidebar.tsx` | Cross-studio copy; Dark & Paper Light parity; mutually exclusive with `SidebarLoginBonusCard`; hidden for Team non-Owner (`#1936`) |
| G5 | Sidebar guest login bonus card | `SidebarLoginBonusCard` (`studio/src/motion/SidebarLoginBonusCard.tsx`) | `WorkspaceFrame.tsx` | Guest / signup-grant activation window only; mutually exclusive with `SidebarUpgradeCard` |
| G6 | Campaign launch modal | `Magi2LaunchModal` (`studio/src/motion/Magi2LaunchModal.tsx`) | `WorkspaceFrame.tsx` (lazy) | Seasonal launch modal; respects suppression guards |
| C1 / C2 | Global blocking monetization gate modal | `MonetizationGateModal` (`studio/src/motion/monetization/MonetizationGateModal.tsx`) & `EntitlementModalHost` (`studio/src/motion/EntitlementModalHost.tsx`) | `WorkspaceFrame.tsx` (`z-211`) | **Sole blocking destination** for balance, plan quota, concurrency, and resolution gates; guests route directly to sign-in (`#1827`) |

### Zone 2 — Model & Parameter Picker Gates (`A1`–`A3`)

| ID | Touchpoint | Component & Source | Mount Locations | Notes & Boundaries |
| --- | --- | --- | --- | --- |
| A1 | Agent / Launcher model picker | `AgentModelPicker` (`studio/src/super-agent/AgentModelPicker.tsx`), `StudioLauncherModelPicker` (`studio/src/super-agent/StudioLauncherModelPicker.tsx`); unified `ModelPickerMenu` (`#1876`) | `ConversationStream`, `AdsHeroComposer` | Compact single-line rows, neutral active highlight, right-aligned brand-green `Free`/tier pills (`#2089`); locked click routes directly to AMR Plans; promo bar hidden for Team non-Owner |
| A2 | Media model pickers | `MediaModelPopover` (`studio/src/motion/MediaModelPopover.tsx`), `GenerationModelPickers` (`studio/src/motion/GenerationModelPickers.tsx`), `useDramaAdModels` (`studio/src/apps/useDramaAdModels.ts`); unified `ModelPickerMenu` on `cloud/opendesign` (`#1876`) | `ModeComposerControls`, `AssetComposer`, `SoundComposer`, `MediaGenerator`, `MediaStep`, Drama Studio | Same row & direct-to-AMR-Plans routing as A1; guests trigger direct sign-in with pending draft preservation |
| A3 | High-resolution parameter locks & upgrade bar | `ModelParameterPills` (`studio/src/super-agent/ModelParameterPills.tsx`), `GenerationParameters` (`studio/src/motion/GenerationParameters.tsx`), `MediaStep` (`studio/src/scenario/steps/MediaStep.tsx`); `ResolutionLockBadge` (`studio/src/motion/ResolutionLockBadge.tsx`, `cloud/opendesign` `#1876`) | Super Agent composer, standalone media composers, Marketing Studio | Strict ladder: `2K → Pro`, `4K → Max`, `8K → Ultra`; paired 2.0 `element_viewed` / `element_clicked` with shared `entry_id` (`#1981`) |

### Zone 3 — Super Agent & OpenTV In-Turn Action Cards (`B1`–`B7`)

| ID | Touchpoint | Component & Source | Mount Locations | Notes & Boundaries |
| --- | --- | --- | --- | --- |
| B3 / E07 | In-turn insufficient balance card | `BalanceGateActionCard` (`studio/src/super-agent/BalanceGateActionCard.tsx`); reused by OpenTV `TvStageQuoteCard` on `cloud/opendesign` (`#1876`) | `ExecutionTimeline.tsx`, OpenTV stage | `--motion-panel` dark surface (`#1826`), brand-green paid CTA; Ultra pure top-up only; Team non-Owner contact notice |
| B1 / B2 / B4 | Sign-in & Free/Go upgrade handoff card | `AccountHandoffCard` (`studio/src/super-agent/AccountHandoffCard.tsx`) | `ExecutionTimeline.tsx`, `GameRemixGate.tsx` | Handles `sign_in`, `web_publish_sign_in`, `upgrade_free`, `upgrade_go`; auto-resumes on return |
| B5 / B6 / B7 | Concurrency, tier upgrade & billing attention card | `GateActionCard` (`studio/src/super-agent/ExecutionTimeline.tsx`) | `ExecutionTimeline.tsx` | `concurrency_limit` hides upgrade CTA for `Pro`/`Max`/`Ultra`/`Team`/`Enterprise` (local `isTopConcurrencyPlan` check in `ExecutionTimeline.tsx`); `billing_attention` uses single primary CTA; Team non-Owner hides billing CTAs |
| Auth / Fallback | 401 session expired & Pilot failure fallback | `AgentAuthErrorCard` (`ExecutionTimeline.tsx`), `PilotFailureCard` (`studio/src/super-agent/PilotFailureCard.tsx`) | `ExecutionTimeline.tsx` | Converged 401 re-auth and fallback `openBalanceGate` routing |
| Sub-hint | Signup grant rescue hint | `SignupGrantRescueHint` (`studio/src/motion/monetization/SignupGrantRescueHint.tsx`) | Embedded inside `BalanceGateActionCard` & `AccountHandoffCard` | Subtle green-tinted guidance strip for eligible signup-grant accounts |

### Zone 4 — Non-Blocking Wait, Returning & Deliverable Nudges

| ID | Touchpoint | Component & Source | Mount Locations | Notes & Boundaries |
| --- | --- | --- | --- | --- |
| E21 | Generation wait-state upgrade strip | `GenerationWaitUpsellBar` (`studio/src/motion/monetization/GenerationWaitUpsellBar.tsx`) on `InlineUpgradeStrip` | `AssetComposer`, `AssetsPage`, `AssetConversation` | `Guest/Free/Go→Plus`, `Plus→Pro`, `Pro→Max`; hidden for `Max/Ultra/Team non-Owner`; 3d auto-exposure cap, 7d dismiss cooldown (`#1994`) |
| N5 | Game build-wait speed-up CTA | `GameBuildWaitStage` / `GameBuildWaitBanner` (`studio/src/super-agent/GameBuildWait.tsx`) | `ArtifactBrowserPane`, `GameBuildReadyNotice`, `SuperAgentWorkspace` | Build-wait speed-up pill; hidden for Ultra and Team non-Owner (`#1936`) |
| E22 | Template usage badge | `TemplateUsageBadge` (`studio/src/motion/TemplateUsageBadge.tsx`) | Template shelves | Lightweight usage badge on template shelves (`#2093`); `ReturningUserUpsellBar` and `QuotaAlertToast` are intentionally excluded from `products/cloud` |
| E25 | Monthly-to-annual deliverable nudge | `MonthlyToAnnualNudgeBar` (`studio/src/motion/monetization/MonthlyToAnnualNudgeBar.tsx`) on `HighArpuInlineBar` | `ArtifactDeliverableCard.tsx` | Monthly paid tiers only (`Go/Plus/Pro/Max/Ultra` monthly); hidden for annual/Free/Guest/Team non-Owner; 7d exposure cap, 14d dismiss cooldown; routes with `billing_cycle=yearly` (`#1994`) |
| Archive | Creator value strip | `CreatorValueUpsellStrip` (`studio/src/motion/monetization/CreatorValueUpsellStrip.tsx`) | `ProjectArchives.tsx` | Restrained bordered inline bar on project archives page; hidden for Team non-Owner |

### Zone 5 — Standalone Tools, Empty States & Model Hubs

| ID | Touchpoint | Component & Source | Mount Locations | Notes & Boundaries |
| --- | --- | --- | --- | --- |
| S1 | Standalone Free-tier tool gate | `StudioFreeGateCard` (`studio/src/motion/monetization/StudioFreeGateCard.tsx`) | `MediaGenerator`, `AssetComposer`, `SoundComposer` (absorbed S2), `GameStudio` | Localized `t('60% off')` badge; hidden for Team non-Owner (`#1936`) |
| S4 | Guest assets/audio empty state | `AssetsGuestEmptyState` (`studio/src/motion/EntitlementTouchpointCards.tsx`) | `AssetBrowser`, `AssetsPage`, `SoundStudioWorkspace` | Direct sign-in CTA; Dark & Paper Light parity (`#1936`) |
| N4 | Model Hub promo pill & View Plans | `ModelHub.tsx` (`studio/src/motion/ModelHub.tsx`) | Model Hub header & availability section | Direct-to-AMR-Plans routing (no Settings detour); promo pill hidden for Ultra & Team non-Owner; Team non-Owner shows contact notice (`#1936`) |
| Error hook | Silent 402/403 error recovery bus | `handleMonetizationGateError` (`monetizationGateBus.ts`), `adsMonetization.ts` (`studio/src/scenario/adsMonetization.ts`) | `DesignProjectEditor`, `ScenarioHub`, `ScenarioStudioView`, `useScenarioBundleExport`, `DeliverableKitBundleCard`, `SuperAgentWorkspace` (`autoSend`) | Zero inline failure UI; preserves draft and opens `MonetizationGateModal` with studio attribution (`#1395`/`#1828`/`#1936`) |

### Zone 6 — Settings, Subscription & MCP Recovery

| ID | Touchpoint | Component & Source | Mount Locations | Notes & Boundaries |
| --- | --- | --- | --- | --- |
| E26 A | Subscription paid tier-ladder strip | `AccountTierUpgradeBar` (`studio/src/motion/monetization/AccountTierUpgradeBar.tsx`) on `HighArpuInlineBar` | `/settings/subscription` (`#1994`) | Paid tiers only (`Plus→Pro`, `Pro→Max`, `Max→Ultra`); hidden for Free/Go/Ultra/Team non-Owner |
| Sub fallback | Subscription Free/Go inline upgrade CTA | `AccountSettings` (`studio/src/motion/AccountSettings.tsx`) | `/settings/subscription` `Current plan` card (`#2014`) | Plain inline `Go to upgrade` button for Cloud Web Free/Go owners; emits 2.0 `element_clicked`; hidden for Team non-Owner |
| M3 | MCP 402/plan-gate recovery banner | `McpAccountRecoveryBanner` (`studio/src/motion/McpAccountRecoveryBanner.tsx`) | `AccountSettings.tsx` (`#2014`) | Neutral card visible only on external MCP 402/plan-gate URL params; Ultra shows pure top-up; Team non-Owner shows neutral contact-owner copy |
| M5 / E34 | MCP post-copy lightweight nudge | `McpPostCopyUpsellCard` (`studio/src/motion/monetization/McpPostCopyUpsellCard.tsx`) | `McpConnectionPage.tsx` / `AgentMcpTokensCard.tsx` (`#2014`) | Single clean card surface (`McpPostCopyUpsellCard.module.css`) with accent text CTA link (`billingCycle: 'yearly'`); hidden for Max/Ultra/Team non-Owner |

---

## Campaign Skin Sync Checklist

Whenever global campaign colors, seasonal gradients, or promo themes change, audit **every file below together** in both Dark and Paper Light themes (plus standard non-campaign state):

1. `packages/design-system/tokens.json` (run `npm run design:tokens` after token edits)
2. `studio/src/motion/BlackFridayTopBanner.module.css` (G1)
3. `studio/src/motion/PricingEntry.module.css` (G2)
4. `studio/src/motion/BalanceEntry.module.css` (G3 / E26 v2 `.yearEndItem`)
5. `studio/src/motion/SidebarUpgradeCard.module.css` (G4)
6. `studio/src/motion/Magi2LaunchModal.module.css` (G6)
7. `studio/src/motion/monetization/monetizationGate.css` (C1/C2 `.om-mg-promo` & `.om-mg-tag[data-tone="yearend"]`)
8. `studio/src/motion/mediaModelPopover.css` (and `studio/src/motion/modelPickerMenu.css` on `cloud/opendesign` `#1876`) (A1–A3 picker promo bar)
9. `studio/src/super-agent/superAgent.css` & `studio/src/super-agent/balanceGateActionCard.css` (B1–B7 `.om-sa-action-card-promo` / tags)
10. `studio/src/motion/monetization/wave2Upsell.css` (E21 / E22)
11. `studio/src/motion/monetization/HighArpuUpsellBar.module.css` (E25 / E26 A)
12. `studio/src/super-agent/gameBuildWait.css` (N5 `.om-sa-build-wait-yearend`)
13. `studio/src/motion/monetization/StudioFreeGateCard.module.css` (S1)
14. `studio/src/motion/sceneDiscovery.css` (N4 `.om-hub-promo-pill`)

---

## Retired Touchpoints Blacklist

| Retired Pattern | Removed Components / Files | Retired In | Canonical Replacement |
| --- | --- | --- | --- |
| Full-screen sign-in marketing splash | `EntitlementPromoView.tsx`, `EntitlementPromoMedia.tsx`, `EntitlementPromoModal.css` | `#1827` | Direct sign-in for guests; `MonetizationGateModal` for upgrades |
| Extra top-right upgrade / gift pills | `TopBarYearEndGiftButton`, `TopBarBalanceUpgradePill` | `#1379` | Single `PricingEntry` + `BalanceEntry` hover card |
| Inline failure-card upgrade buttons | `FailureCardGateButton`, `InsufficientBalanceFailureGate`, `LiveMediaFailureGateButton`, `MediaStepFailureGateButton` | `#1936` | `handleMonetizationGateError` → `MonetizationGateModal` |
| Duplicate concurrency queue bar | `ConcurrencyQueueUpgradeBar` | `#1876` / `#1936` | `GateActionCard(concurrency_limit)` in Super Agent; `MonetizationGateModal` elsewhere |
| Post-export / publish upsell bars | `FirstExportUpsellBar`, `DeliverableExportUpsell`, `WebPublishUpsellSection`, `RenderQueueItem` export bar | `#1936` | Frequency-capped `MonthlyToAnnualNudgeBar` (monthly paid only) |
| Heavy Settings purple promo cards | `UpgradeGuide` (`ModelSettings`), `SubscriptionGuide(upgrade)` + `MultimodalUpgradeButton` (`AccountSettings`), `CloudModelSettings` upgrade card | `#1936` | Plain inline `Go to upgrade` for Free/Go + `AccountTierUpgradeBar` for Plus/Pro/Max |
