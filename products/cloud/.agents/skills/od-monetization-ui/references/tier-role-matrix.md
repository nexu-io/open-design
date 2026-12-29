# Membership Tier & Role Matrix

Reference matrix governing visibility, recommended target plan, CTA wording, and routing across every Cloud Web account state. Every new or edited monetization touchpoint must satisfy every applicable column below.

## 1. Account & Plan Behavior Matrix

| Touchpoint Category | Guest (Signed Out) | Free / Go (Owner) | Plus (Owner) | Pro (Owner) | Max (Owner) | Ultra (Owner) | Team Non-Owner Member |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **G2 `PricingEntry`** | Visible (`Pricing` + discount) | Visible (`Upgrade` + discount) | Visible | Visible | Visible | Non-promo / hidden promo badge | Hide billing upgrade or respect workspace guard |
| **G3 `BalanceEntry` dropdown** | Not shown | 20-dot card + upgrade (`→ Plus`) | 20-dot card + upgrade (`→ Pro`) | 20-dot card + upgrade (`→ Max`) | 20-dot card + upgrade (`→ Ultra`) | 20-dot card + **pure top-up row only** (no upgrade wording) | 20-dot card + **contact workspace owner notice only** (no billing CTAs) |
| **G4 `SidebarUpgradeCard`** | Visible (unless `SidebarLoginBonusCard` active) | Visible | Visible | Visible | Visible | Compact / hidden promo | **Hidden** |
| **A1 / A2 Locked Models & Promo Bar** | Click starts direct sign-in (saves pending draft) | Locked models jump straight to AMR Plans (`plan=plus/pro/...`) | Locked Pro+ models jump to AMR Plans | Locked Max+ models jump to AMR Plans | Locked Ultra models jump to AMR Plans | Unlocked; hide upgrade promo | **Hide promo bar**; do not expose personal billing upgrade |
| **A3 Resolution Ladder** | `2K/4K/8K` locked → direct sign-in (`signInClickTracked: true`) | `2K → Pro`, `4K → Max`, `8K → Ultra` | `2K → Pro`, `4K → Max`, `8K → Ultra` | `2K` unlocked; **`4K → Max`**, **`8K → Ultra`** | `2K/4K` unlocked; **`8K → Ultra`** | All unlocked | Hide upgrade promo bar; contact-owner notice on gate |
| **B3 / E07 Balance Gate & `MonetizationGateModal(balance)`** | Direct sign-in | Primary: Upgrade; Secondary: Top up | Primary: Top up; Secondary: More plans | Primary: Top up; Secondary: More plans | Primary: Top up; Secondary: More plans | **Pure top-up copy & CTA only** (no "or upgrade") | **Hide paid CTAs**; show `teamNonOwnerGateNoticeCopy` |
| **B6 Concurrency Card (`concurrency_limit`)** | Direct sign-in | Show upgrade CTA + promo | Show upgrade CTA + promo | **Hide upgrade CTA & promo** (local `isTopConcurrencyPlan` in `ExecutionTimeline.tsx`) | **Hide upgrade CTA & promo** | **Hide upgrade CTA & promo** | **Hide upgrade CTA & promo**; show contact-owner notice |
| **S1 `StudioFreeGateCard`** | Guest sign-in or Free gate | Visible (`→ Plus`) | Hidden | Hidden | Hidden | Hidden | **Hidden** |
| **E21 `GenerationWaitUpsellBar`** | Visible (`→ Plus`, 3d cap) | Visible (`→ Plus`, 3d cap) | Visible (`→ Pro`, 3d cap) | Visible (`→ Max`, 3d cap) | **Hidden** | **Hidden** | **Hidden** |
| **E22 `TemplateUsageBadge`** | Visible on template shelves | Visible | Visible | Visible | Visible | Visible | Visible (`ReturningUserUpsellBar` & `QuotaAlertToast` intentionally excluded in `#2093`) |
| **E25 `MonthlyToAnnualNudgeBar`** | Hidden | Go **monthly** only (Free hidden) | **Monthly** only (annual hidden) | **Monthly** only (annual hidden) | **Monthly** only (annual hidden) | **Monthly** only (annual hidden) | **Hidden** |
| **Subscription Page (`AccountSettings` + E26 A)** | Sign-in state | E26 A hidden; plain inline `Go to upgrade` on `Current plan` card (`#2014`) | E26 A (`Plus → Pro`) | E26 A (`Pro → Max`) | E26 A (`Max → Ultra`) | E26 A hidden | **Hide all upgrade/billing CTAs** |
| **MCP Recovery & Post-Copy (`#2014`)** | Sign-in + resume intent on 402 URL params | M3 on MCP 402/plan params; M5 post-copy (`billingCycle: 'yearly'`) | M3 on 402 params; M5 per audience rule | M3 on 402 params; M5 per audience rule | M3 on 402 params; M5 hidden | M3 pure top-up on 402 params; M5 hidden | M3 shows neutral contact-owner copy; M5 **hidden** |

---

## 2. Canonical Helper Checks (Reuse Instead of Re-Implementing)

| Check | Helper Function | Source |
| --- | --- | --- |
| Team non-Owner detection | `resolveWorkspaceBillingNotice(account).isTeamNonOwner` | `studio/src/motion/monetization/monetizationGateBus.ts` |
| Team non-Owner neutral copy | `teamNonOwnerGateNoticeCopy(workspaceName, isBalance, t)` | `studio/src/motion/monetization/monetizationGateBus.ts` |
| Ultra plan detection | `isUltraPlanTier(account?.plan)` | `studio/src/motion/yearEndFlagships.ts` |
| Monthly paid tier detection | `resolveMonthlyToAnnualPlan(account)` | `studio/src/motion/monetization/highArpuUpsell.ts` |
| Paid next-tier ladder | `resolveTierUpgradeOffer(account)` | `studio/src/motion/monetization/highArpuUpsell.ts` |
| Account-scoped storage key | `resolveAccountStorageKey(account)` + `getPrivateStorageEpoch()` | `studio/src/motion/monetization/highArpuUpsell.ts`, `studio/src/motion/swrCache.ts` |
| Direct AMR Plans routing | `openPlansDialogWith({ ..., billing: 'plan' })` | `studio/src/motion/upgradeRouting.ts` |
| Studio attribution mapping | `resolveMonetizationStudioId` / `toV2MonetizationStudio` | `studio/src/super-agent/chatStudioId.ts` |
| Tracking v2 studio normalization | `normalizeStudio(studioId)` | `tracking/v2/contract.ts` |
