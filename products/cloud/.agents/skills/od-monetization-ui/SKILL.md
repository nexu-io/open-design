---
name: od-monetization-ui
description: Design, reuse, extend, or review Cloud Studio monetization touchpoints across OpenGame and OpenDesign (global chrome, model/resolution pickers, Super Agent & OpenTV in-turn cards, blocking gate modals, non-blocking nudges, and settings/MCP recovery). Use whenever adding, modifying, retiring, or re-theming any upgrade CTA, paywall, tier lock, balance gate, promo banner, or campaign skin in Studio.
---

# Cloud Monetization Touchpoints (`od-monetization-ui`)

Use this repository-local contributor Skill whenever a change introduces, modifies, removes, or re-skins a commercialization touchpoint in Studio (`studio/src/` and `packages/game/src/`). Read the repository [AGENTS.md](../../../AGENTS.md) and follow its development, design-system, i18n, and PR rules.

**Core principle — Lock the skeleton, read the live skin:**
- **Canonical merged baseline**: Final Super Agent & Studio unification (`#1876` & `#1981`), global touchpoint consolidation & retirement (`#1936` + `#2014`, synced to cloud in `#2089`), and the curated Wave 2 monetization subset (`#2093`: E21 `GenerationWaitUpsellBar`, E22 `TemplateUsageBadge`, E25 `MonthlyToAnnualNudgeBar`, E26 A `AccountTierUpgradeBar`, and E26 C dot-bar + avatar ring; `QuotaAlertToast` and `ReturningUserUpsellBar` are intentionally excluded). Ignore pre-consolidation patterns from earlier intermediate PRs.
- This Skill locks **stable structural invariants**: approved touchpoint slots, reusable component primitives, retired-component blacklists, direct AMR Plans routing, tier/role boundaries, and OpenDesign 2.0 attribution.
- This Skill intentionally **does not hardcode seasonal campaign colors, hex values, or promo percentages** as permanent rules. Whenever you style or re-theme a touchpoint, inspect the live code in `packages/design-system/tokens.json`, `packages/design-system/material.css`, and the closest active reference component so new work always matches the current theme.

---

## 1. Reuse-First Decision Tree (Before Creating Any New UI)

Inspect [references/touchpoint-catalog.md](references/touchpoint-catalog.md) first and route the requirement to an existing primitive:

| Need / Trigger | Canonical Primitive to Reuse | Do Not Build |
| --- | --- | --- |
| Blocking 402/403 error (balance, plan quota, concurrency, high-res cap) | `handleMonetizationGateError` / `openPlanGate` / `openBalanceGate` / `openResolutionGate` (`studio/src/motion/monetization/monetizationGateBus.ts`) → **`MonetizationGateModal`** | Any inline failure-card upgrade button or custom error dialog |
| Guest sign-in gate | `openEntitlementModal({ mode: 'guest', ... })` (`studio/src/motion/entitlementModalBus.ts`) → direct sign-in / `EmbeddedLoginModal` | Full-screen marketing interstitials (`EntitlementPromoView`) |
| Model or resolution/parameter tier lock | Shared picker primitives (`AgentModelPicker`, `MediaModelPopover`, `GenerationModelPickers`, `ModelParameterPills`; unified `ModelPickerMenu` on `cloud/opendesign`) + `openPlansDialogWith` / `openResolutionGate` | Custom dropdown promo footers or duplicate lock modals |
| Super Agent / OpenTV in-turn structured card | **`BalanceGateActionCard`** (E07 / top-up), **`AccountHandoffCard`** (sign-in / Free & Go upgrade), **`GateActionCard`** (`concurrency_limit` / `upgrade_tier` / `billing_attention`) | Custom chat cards with ad-hoc backgrounds or unaligned buttons |
| Non-blocking inline upgrade strip (Free/Go/lower tiers) | **`InlineUpgradeStrip`** (`studio/src/motion/monetization/InlineUpgradeStrip.tsx`) with per-account cooldown | Uncapped banners or stacked multiple strips |
| Non-blocking high-ARPU strip (paid tier ladder / monthly-to-annual) | **`HighArpuInlineBar`** (`studio/src/motion/monetization/HighArpuInlineBar.tsx`) with per-account cooldown | Heavy marketing cards on settings or deliverables |
| Standalone media tool pre-generation Free gate | **`StudioFreeGateCard`** (`studio/src/motion/monetization/StudioFreeGateCard.tsx`) | Modality-specific duplicate gate cards |
| Top-right global upgrade entry | **`PricingEntry`** (`studio/src/motion/PricingEntry.tsx`) — single top-bar slot | Extra top-bar gift/balance/discount pills |
| Header balance visibility & low-quota warning | **`BalanceEntry`** (`AccountAvatar` 2px ring + hover 20-dot `BalanceMenuItem`) | External text/dollar pills beside the avatar |

Only introduce a new touchpoint component when **no canonical primitive fits** and the PR states: (1) target Zone & slot, (2) audience & frequency cap, (3) Team non-Owner behavior, and (4) 2.0 `entry_id` attribution plan.

---

## 2. Retired Touchpoints — Do Not Reintroduce

The following components and patterns were consolidated and retired in PRs `#1379`, `#1827`, `#1876`, and `#1936`. Reject any PR that reintroduces them or clones their pattern:

1. **Legacy full-screen sign-in marketing modal** (`EntitlementPromoView` / `EntitlementPromoMedia`) — guests go directly into sign-in with pending draft preservation; upgrade requests delegate to `MonetizationGateModal`.
2. **Duplicate top-right header pills** (`TopBarYearEndGiftButton`, `TopBarBalanceUpgradePill`) — keep `PricingEntry` as the sole top-right upgrade CTA.
3. **Inline failure-card upgrade buttons** (`FailureCardGateButton`, `InsufficientBalanceFailureGate`, `LiveMediaFailureGateButton`, `MediaStepFailureGateButton`) — route all 402/403 recovery through `handleMonetizationGateError` → `MonetizationGateModal`.
4. **Duplicate concurrency queue strips** (`ConcurrencyQueueUpgradeBar`) — use in-turn `GateActionCard(concurrency_limit)` in Super Agent and `MonetizationGateModal` elsewhere.
5. **Post-export / publish hard upsells** (`FirstExportUpsellBar`, `DeliverableExportUpsell`, `WebPublishUpsellSection`, `RenderQueueItem` export upsell) — keep deliverables clean except frequency-capped monthly-to-annual `MonthlyToAnnualNudgeBar`.
6. **Heavy purple promo cards in Settings** (`UpgradeGuide` in `ModelSettings`, `SubscriptionGuide(upgrade)` + `MultimodalUpgradeButton` in `AccountSettings`, `CloudModelSettings` upgrade card) — use lightweight inline controls (`AccountTierUpgradeBar` for paid tiers; plain inline fallback CTA for Free/Go owners).

---

## 3. Six Non-Negotiable Guardrails

Read [references/tier-role-matrix.md](references/tier-role-matrix.md) for the exact per-tier table and [references/extension-recipes.md](references/extension-recipes.md) for copy-safe implementation patterns.

### 3.1 Direct-to-AMR-Plans Routing (Cloud Web)
- Signed-in Cloud Web upgrades and locked-model clicks must route directly to the AMR Console plans dialog via `openPlansDialogWith({ hookId, entryId, studioId, modality, placementId, billing: 'plan', ... })` (`studio/src/motion/upgradeRouting.ts`), with `campaignPricingUrl` only as a failure fallback.
- Never detour Cloud Web users through `Settings › Subscription` (`ModelHub` and locked pickers must jump straight to AMR Plans) and never hardcode bare `/pricing` URLs that drop attribution or `billingCycle`.
- Always mark external checkout return tracking (`markExternalCheckoutPending` / `useCheckoutReturnRefresh`) so returning from AMR refreshes entitlements automatically.

### 3.2 Membership Tier & Role Boundaries
- **Resolution tier ladder**: `2K → Pro` (`plan=pro`), `4K → Max` (`plan=max`), `8K → Ultra` (`plan=ultra`). Pro users must keep `4K` locked.
- **Concurrency cap hiding**: In `GateActionCard` (`studio/src/super-agent/ExecutionTimeline.tsx`), `pro`, `max`, `ultra`, `team`, and `enterprise` hide `concurrency_limit` upgrade CTAs (local `isTopConcurrencyPlan` check); `free`, `go`, and `plus` retain them.
- **Ultra top-up copy**: Ultra balance/low-quota touchpoints must show **pure top-up copy only** — never include "or upgrade" wording or upgrade links.
- **Team non-Owner guard (mandatory on every touchpoint)**: Check `resolveWorkspaceBillingNotice(account).isTeamNonOwner` (`studio/src/motion/monetization/monetizationGateBus.ts`). Hide every billing, upgrade, top-up, and promo CTA for Team non-Owner members; on blocking gates or recovery banners, replace CTAs with neutral contact-workspace-owner guidance (`teamNonOwnerGateNoticeCopy`).
- **Guest flow**: Preserve any pending user draft (`saveUpgradeIntent` / draft storage) before starting sign-in, and do not show blocking marketing splash modals.

### 3.3 Visual Tokens, Surface Hierarchy & Dual-Theme Parity
- Use `packages/design-system` semantic `--motion-*` / `--od-*` tokens exclusively. **Zero hardcoded hex/rgb colors** in feature CSS (`npm run design:check` enforces this).
- **Dark surface contrast**: Elevated Super Agent and in-turn monetization cards use `--motion-panel` (`--N1`) in Dark mode and `color-mix(in srgb, var(--motion-inset) 45%, var(--motion-bg))` in Paper Light — never `--motion-inset` (`--N0`) on a `--motion-bg` stage where the card disappears into the background.
- **Restrained lightweight surfaces**: Post-copy or inline nudges use a single clean surface (no card-inside-card borders, redundant capsule wrappers, or decorative sparkle/arrow clutter).
- **Both themes required**: Every visual change must be verified in both **Dark** and **Paper Light (`[data-theme="paper"]`)** themes, plus both **campaign-active** and **standard (non-campaign)** states where applicable.

### 3.4 Cross-Studio Copy & Localization
- Shared components (`SidebarUpgradeCard`, `MonetizationGateModal`, `StudioFreeGateCard`, `BalanceGateActionCard`, `InlineUpgradeStrip`, `HighArpuInlineBar`) must never hardcode single-studio legacy copy (e.g., game-only wording). Route studio-specific copy via `studioId` (`game | ads | motion | design | tv | super_agent`) in `studio/src/motion/monetization/monetizationGateCopy.ts` and `studio/src/i18n/monetization-hooks-ui.json`.
- Always localize discount badges using `t('60% off')` / `t('Up to 60% off')` from `campaign-ui.json` / `monetization-hooks-ui.json` (`zh-CN` renders `4 折`, `en` renders `60% off`). Never hardcode `-60%` or `lang="en"` badge literals.
- Keep all 11 supported Studio locales in parity (`npm run check` validates i18n keys).

### 3.5 OpenDesign 2.0 Tracking & Attribution Closure
- Follow `od-tracking` 2.0 strictly — no new legacy 1.0-only events.
- Emit **paired `element_viewed` and `element_clicked`** (reuse `useV2MonetizationImpression` in `studio/src/motion/monetization/useV2Impression.ts` for new strips) carrying the **exact same `entry_id` and `hook_id`** from view → click/dismiss → modal/sign-in → AMR checkout URL.
- Emit symmetric `element_clicked` on dismiss (`close_button` / `escape_key` / strip dismiss) and pass `signInClickTracked: true` when handing off to `openEntitlementModal` so guest sign-in clicks are never double-counted.
- Normalize studio IDs through `studio/src/super-agent/chatStudioId.ts` and `normalizeStudio` in `tracking/v2/contract.ts`.
- Use the unified 5-segment `od_placement_id` format (`cloud_web__<surface>__<studio>__<modality>__<slot_action>`) and register any new `V2_OPTION_VALUES` / `V2_HOOK_IDS` in `tracking/v2/enums.ts`.

### 3.6 Frequency Caps & Non-Stacking Discipline
- Non-blocking inline strips (`InlineUpgradeStrip`, `HighArpuInlineBar`, post-copy cards) must enforce per-account cooldowns scoped by `resolveAccountStorageKey(account)` and `getPrivateStorageEpoch()` so account switching never leaks cooldown state.
- Mutually exclusive slots (such as `SidebarUpgradeCard` vs `SidebarLoginBonusCard`, or `AccountSettings` Free/Go fallback vs `AccountTierUpgradeBar`) must never render overlapping upgrade prompts for the same user tier.

---

## 4. Changing Global Campaign Colors or Themes (Skin Sync Workflow)

Campaign accents change periodically and may be edited by different contributors. When updating campaign colors or retiring a seasonal theme:

1. **Read the live token layer first**: Inspect `packages/design-system/tokens.json` (and regenerate CSS via `npm run design:tokens` if tokens change — never hand-edit generated token files).
2. **Sync every campaign-styled touchpoint together**: Open the **Campaign Skin Sync Checklist** in [references/touchpoint-catalog.md](references/touchpoint-catalog.md#campaign-skin-sync-checklist) and verify every listed stylesheet together so no surface stays stuck on a previous campaign palette.
3. **Verify both campaign and standard states**: Confirm both `data-campaign="year-end"` (or the active campaign flag) and `data-campaign="standard"` render with accessible contrast in Dark and Paper Light themes.
4. **Do not break the skeleton**: Re-theming must preserve slot placement, Team non-Owner hiding, direct AMR routing, and `entry_id` attribution tests.

---

## 5. Pre-PR Verification & Catalog Maintenance

Run the applicable checks before opening or updating a PR:

1. `npm run typecheck:studio`
2. `npm run check` (enforces design tokens, theme parity, i18n across all 11 locales, routing, security, and `checkTrackingV2`)
3. `npx oxlint --deny-warnings <touched-files>`
4. Targeted Vitest suites (`npx vitest run --config studio/vitest.config.ts ...`) covering tier boundaries, Team non-Owner hiding, guest draft handoff, and paired `entry_id` attribution
5. OpenDesign 2.0 static tracking validator (`scripts/check-tracking-v2.ts`, enforced automatically by `npm run check`)
6. Visual verification in **Dark** and **Paper Light** themes across affected account states (`Guest`, `Free`, `Pro`, `Max`, `Ultra`, `Team non-Owner`)
7. **Keep the catalog fresh**: If your PR adds, moves, or retires a touchpoint slot, update [references/touchpoint-catalog.md](references/touchpoint-catalog.md) in the same PR.
