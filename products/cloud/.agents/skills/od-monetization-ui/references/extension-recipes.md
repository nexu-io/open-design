# Extension Recipes for Cloud Monetization Touchpoints

Follow the matching recipe below when extending existing monetization infrastructure to a new Studio, parameter, lightweight experiment, or campaign theme.

---

## Recipe 1: Wire a New Studio to Global 402/403 Recovery

Use this when adding a new Studio or workflow that triggers paid model calls. Do **not** draw custom inline failure upgrade buttons.

1. **Register Studio Attribution**:
   - Map the new studio slug in `studio/src/super-agent/chatStudioId.ts` (`resolveMonetizationStudioId` / `toV2MonetizationStudio`) and `tracking/v2/contract.ts` (`normalizeStudio`) so Tracking v2 never falls back to `studio: 'none'`.
   - Ensure the route is registered in `studio/src/router/routeRegistry.ts`.
2. **Add Studio-Specific Gate Copy**:
   - Add localized copy for the new `studioId` in `studio/src/motion/monetization/monetizationGateCopy.ts` and all 11 locales in `studio/src/i18n/monetization-hooks-ui.json`.
   - Keep copy accurate to what the studio creates (never inherit game-only wording).
3. **Catch Errors Through the Unified Bus**:
   - In generation, submit, export, or `autoSend` catch paths, call `handleMonetizationGateError(error, { pageName, studioId, modality })` from `studio/src/motion/monetization/monetizationGateBus.ts` (see `studio/src/scenario/adsMonetization.ts` as the reference wrapper).
   - If handled, restore/preserve the user's draft in the composer and suppress duplicate generic error toasts.
4. **Tests**:
   - Assert 402/403 errors open `MonetizationGateModal` with the resolved `studioId`, preserve draft input, and render Team non-Owner guidance without paid CTAs.

---

## Recipe 2: Gate a New Model or High-Resolution Parameter

Use this when adding a tier-locked model, resolution (`2K` / `4K` / `8K`), or capability pill.

1. **Reuse Shared Picker & Resolution Helpers**:
   - For model pickers, consume the shared picker primitives (`AgentModelPicker` / `MediaModelPopover` / `GenerationModelPickers`, or `ModelPickerMenu` on `cloud/opendesign`).
   - For resolution caps, enforce the canonical ladder (`2K → Pro`, `4K → Max`, `8K → Ultra`). Never unlock `4K` for `Pro` or hardcode all locks to `Pro`.
2. **Route Clicks Correctly**:
   - **Cloud Guest**: Preserve pending draft (`saveUpgradeIntent`) and call `openEntitlementModal({ mode: 'guest', hookId, entryId, signInClickTracked: true, preferPopup: true, ... })`.
   - **Signed-In Locked Model**: Call `openPlansDialogWith({ hookId, entryId, studioId, modality, placementId, billing: 'plan', recommendedPlan })` directly (no intermediate modal or Settings detour).
   - **Signed-In Locked Resolution**: Call `openResolutionGate({ resolutionLabel, pageName, studioId, modality, entryId, placementId })`.
3. **Wire Paired 2.0 Tracking**:
   - Emit `element_viewed` when the locked option/bar becomes visible using `trackV2ElementViewedWithEntryId` (respecting `routeCtx.suppressed`).
   - Emit `element_clicked` with the **exact same `entry_id`** and propagate that `entry_id` into `openPlansDialogWith` / `openResolutionGate` / `openEntitlementModal`.
   - Do not rotate `entry_id` on repeated clicks under Tracking v2 (`isTrackingV2Protocol()`).

---

## Recipe 3: Add a Restrained Non-Blocking Inline Nudge / Experiment Strip

Use this only when a new lightweight conversion experiment is approved and cannot reuse an existing mounted strip.

1. **Pick the Right Primitive**:
   - Free / Go / lower-tier soft upsell → **`InlineUpgradeStrip`** (`studio/src/motion/monetization/InlineUpgradeStrip.tsx`)
   - Paid-user tier ladder or monthly-to-annual nudge → **`HighArpuInlineBar`** (`studio/src/motion/monetization/HighArpuInlineBar.tsx`)
   - Post-action contextual hint inside an existing settings/setup card → single clean card surface (`--od-card` + `1px solid --od-border`) with an accent text CTA link and dismiss button (avoid box-inside-box borders, nested capsules, or sparkle/arrow clutter; see `McpPostCopyUpsellCard.tsx` from `#2014`).
2. **Enforce Audience, Role & Cooldown Guards**:
   - Return `null` for `resolveWorkspaceBillingNotice(account).isTeamNonOwner`.
   - Return `null` for top/irrelevant tiers (e.g., hide upgrade nudges for Ultra; hide annual nudges for annual subscribers).
   - Add per-account exposure and dismiss cooldowns keyed by `resolveAccountStorageKey(account)` and guarded by `getPrivateStorageEpoch()`.
   - Verify no other upgrade strip renders in the same viewport slot for the same account tier.
3. **Wire 5-Segment Placement ID & 2.0 Impression Hook**:
   - Define a 5-segment `od_placement_id` (`cloud_web__<surface>__<studio>__<modality>__<action>`) in `highArpuUpsell.ts` or the local module.
   - Use `useV2MonetizationImpression` (`studio/src/motion/monetization/useV2Impression.ts`) so `element_viewed`, `element_clicked(upgrade)`, and `element_clicked(dismiss)` share one `entry_id`.
   - Register any new `V2_OPTION_VALUES` in `tracking/v2/enums.ts` and update [touchpoint-catalog.md](touchpoint-catalog.md) in the same PR.

---

## Recipe 4: Swap Global Campaign Colors or Retire a Seasonal Skin

Use this when switching promotional palettes (e.g., Year-End → Spring / Neutral) without changing touchpoint slots.

1. **Update Design Tokens First**:
   - Edit `packages/design-system/tokens.json` and run `npm run design:tokens`.
   - Prefer semantic promo role tokens over seasonal names whenever refactoring shared variables so future theme changes touch one place.
2. **Walk the Skin Sync Checklist**:
   - Check every stylesheet listed under **Campaign Skin Sync Checklist** in [touchpoint-catalog.md](touchpoint-catalog.md#campaign-skin-sync-checklist).
   - Ensure consistent contrast, hover states, badge readability, and CTA hierarchy in **both Dark and Paper Light** themes.
3. **Check Non-Campaign Fallback**:
   - Toggle campaign-active off (`data-campaign="standard"`) and confirm every touchpoint gracefully falls back to neutral tonal surfaces and brand-green / monochrome CTAs with zero orphaned seasonal badges.
4. **Validate**:
   - Run `npm run design:check`, `npm run typecheck:studio`, and visually verify Dark + Paper Light screenshots across top bar, sidebar, picker, modal, action card, and inline strips.
