// Wordmark badges for the plan a workspace is on (free / go / plus / pro /
// max / team), shown at the right end of the nav-rail account row in place of the
// dropdown chevron. Strokes are normalized to currentColor so the badge
// follows the surrounding icon color.

import { isTeamPlanTier } from '../collab/team-plan';

export type PlanBadgeTier = 'free' | 'go' | 'plus' | 'pro' | 'max' | 'ultra' | 'team';

/** The tier sources a badge can be derived from; pass whichever are in scope. */
export interface PlanBadgeSources {
  /**
   * The resolved raw plan id (`resolvePlanTier`), or — only when no source
   * reported an id at all — a display label.
   */
  tier: string | null | undefined;
  /** `GET /api/workspace/context`'s `workspaceType`. */
  workspaceType?: string | null;
}

/**
 * The wordmark a workspace's plan should draw.
 *
 * The badge names the plan FAMILY, not the tier inside it. Product ruling
 * (owner): 「团队版的订阅，这里应该都显示 team 的标识」 …… 「产品期望团队从 free
 * 到 max，徽标都显示 team 的那个，个人的还是维持现状不要动」 — so every tier of a
 * team subscription draws the one `team` wordmark, and the personal ladder keeps
 * its per-tier glyph exactly as it is.
 *
 * Two independent facts make this a team plan, and either alone is enough:
 *
 *  • a team-namespaced plan id — B namespaces ids by workspace kind
 *    (`team_basic` … `team_max_yearly`, see `collab/team-plan.ts`), so this is a
 *    positive statement about the SUBSCRIPTION. It settles every PAID team tier,
 *    including on a personal workspace that holds a team plan: membership is per
 *    workspace, and a team subscription is a team subscription wherever the user
 *    is standing.
 *  • `workspaceType === 'team'` — the only signal left at the FREE team tier,
 *    where B reports `billingState: 'free'` with a null `planId` and an empty
 *    `membershipTier`, making the id byte-identical to a personal free account.
 *
 * The workspace kind must NOT leak into the plan LABEL rendered beside this
 * badge: the label answers a subscription question, every user-created workspace
 * in B is team-typed, and reading one as the other is what labelled a brand-new
 * unpaid workspace 团队版 (#146). 免费 paired with the `team` wordmark is the
 * intended reading — the family is team, the subscription is not paid.
 */
export function planBadgeTierForWorkspace(sources: PlanBadgeSources): PlanBadgeTier | null {
  if (sources.workspaceType === 'team') return 'team';
  return planBadgeTierForLabel(sources.tier ?? '');
}

/**
 * Maps a raw plan id (`team_plus`) or a display label (「免费」/「团队版」) to a
 * badge.
 *
 * TEAM IS MATCHED FIRST and that order is load-bearing: B's team ids EMBED the
 * personal tier word, so asking `plus` / `pro` / `max` first claimed every paid
 * team plan for the personal ladder and left this branch reachable only from a
 * bare `team` id — `team_plus` drew the PLUS wordmark.
 *
 * Prefer `planBadgeTierForWorkspace`. This label-shaped path survives only for
 * the caller whose remaining input is a localized display string: the nav rail
 * falls back to its `tierLabel` when neither billing nor the workspace context
 * reported a plan id at all, which is why 团队版 / 免费 must keep matching
 * alongside the raw ids.
 */
export function planBadgeTierForLabel(label: string): PlanBadgeTier | null {
  const normalized = label.trim().toLowerCase();
  const words = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  if (isTeamPlanTier(normalized) || words.includes('team') || label.includes('团队')) return 'team';
  // Whole word only: `go` is two letters that sit inside ordinary words, and
  // the other tiers can afford a substring match because `plus` / `pro` / `max`
  // do not.
  if (words.includes('go')) return 'go';
  if (normalized.includes('plus')) return 'plus';
  if (normalized.includes('pro')) return 'pro';
  if (normalized.includes('max')) return 'max';
  if (normalized.includes('ultra')) return 'ultra';
  if (normalized.includes('free') || label.includes('免费')) return 'free';
  return null;
}

type PlanWordmarkTier = PlanBadgeTier;

const VIEW_BOX: Record<PlanWordmarkTier, { width: number; height: number }> = {
  free: { width: 107, height: 49 },
  go: { width: 88, height: 49 },
  plus: { width: 114, height: 49 },
  pro: { width: 108, height: 49 },
  max: { width: 114, height: 49 },
  ultra: { width: 124, height: 49 },
  team: { width: 136, height: 49 },
};

/**
 * Tiers whose vector was drawn with rounded ends. Only Go: its `G` bar and its
 * tail are short strokes, and butt caps read as cut-off stubs at the 16–20px
 * the badge is drawn at. The other wordmarks are closed shapes that the
 * designer left on the SVG default.
 */
const ROUND_ENDS: ReadonlySet<PlanWordmarkTier> = new Set<PlanWordmarkTier>(['go']);

const PATHS: Record<PlanWordmarkTier, string[]> = {
  free: [
    'M21.5 39.5V25.4869C21.5 21.6308 22.8579 18.3357 25.5736 15.6014C28.2893 12.8671 31.5707 11.5 35.418 11.5',
    'M2.5 39.5L2.5 20.7365M2.5 20.7365L2.5 2.5L25.5 2.5M2.5 20.7365H15',
    'M0 2.5H82.5C94.6503 2.5 104.5 12.3497 104.5 24.5C104.5 36.6503 94.6503 46.5 82.5 46.5H0.0273438',
    'M60.2719 33.4208C57.77 35.9237 54.7628 37.1752 51.2504 37.1752C47.738 37.1752 44.7309 35.9237 42.2289 33.4208C39.743 30.9017 38.5 27.874 38.5 24.3376C38.5 20.8012 39.743 17.7735 42.2289 15.2544C44.7309 12.7515 47.738 11.5 51.2504 11.5C54.7628 11.5 57.77 12.7515 60.2719 15.2544C62.7579 17.7735 64.0008 20.8012 64.0008 24.3376H51.2504',
    'M93.2719 33.4208C90.77 35.9237 87.7628 37.1752 84.2504 37.1752C80.738 37.1752 77.7309 35.9237 75.2289 33.4208C72.743 30.9017 71.5 27.874 71.5 24.3376C71.5 20.8012 72.743 17.7735 75.2289 15.2544C77.7309 12.7515 80.738 11.5 84.2504 11.5C87.7628 11.5 90.77 12.7515 93.2719 15.2544C95.7579 17.7735 97.0008 20.8012 97.0008 24.3376H84.2504',
  ],
  plus: [
    'M2.5 45.1406V23.9453C2.5 20.5078 3.71875 17.5703 6.15625 15.1328C8.59375 12.7109 11.5234 11.5 14.9453 11.5C18.3828 11.5 21.3203 12.7109 23.7578 15.1328C26.1953 17.5703 27.4141 20.5078 27.4141 23.9453C27.4141 27.3828 26.1953 30.3125 23.7578 32.7344C21.3203 35.1719 18.3828 36.3906 14.9453 36.3906C13.3203 36.3906 11.7578 36.0859 10.2578 35.4766',
    'M37.5 8.5V39.5',
    'M95.7512 17.3124C95.7512 15.7057 94.9426 14.3353 93.3253 13.2012C91.728 12.0671 89.7912 11.5 87.515 11.5C85.2388 11.5 83.292 12.0671 81.6747 13.2012C80.0574 14.3353 79.2488 15.7057 79.2488 17.3124C79.2488 18.9191 80.0574 20.2895 81.6747 21.4237C83.292 22.5578 85.2388 23.1249 87.515 23.1249C89.9908 23.1249 92.1073 23.8337 93.8644 25.2514C95.6215 26.6501 96.5 28.3419 96.5 30.3266C96.5 32.2924 95.6215 33.9842 93.8644 35.4019C92.1073 36.8006 89.9908 37.5 87.515 37.5C85.0391 37.5 82.9126 36.8006 81.1356 35.4019C79.3785 33.9842 78.5 32.2924 78.5 30.3266',
    'M0.5 2.5H89C101.15 2.5 111 12.3497 111 24.5C111 36.6503 101.15 46.5 89 46.5H0',
    'M47.5 8.5V25C47.5 31.3513 52.6487 36.5 59 36.5C65.3513 36.5 70.5 31.3513 70.5 25V8.5',
  ],
  pro: [
    'M35.5 39.5V25.4869C35.5 21.6308 36.8579 18.3357 39.5736 15.6014C42.2893 12.8671 45.5707 11.5 49.418 11.5C52.2033 11.5 54.7536 12.2712 57.069 13.8136C59.4017 15.356 61.1164 17.4243 62.2131 20.0183M71.7286 33.4208C69.2427 30.9017 67.9997 27.874 67.9997 24.3376C67.9997 20.8012 69.2427 17.7735 71.7286 15.2544C74.2306 12.7515 77.2377 11.5 80.7501 11.5C84.2625 11.5 87.2697 12.7515 89.7716 15.2544C92.2576 17.7735 93.5005 20.8012 93.5005 24.3376C93.5005 27.874 92.2576 30.9017 89.7716 33.4208C87.2697 35.9237 84.2625 37.1752 80.7501 37.1752C77.2377 37.1752 74.2306 35.9237 71.7286 33.4208Z',
    'M2.5 47V23.9453C2.5 20.5078 3.71875 17.5703 6.15625 15.1328C8.59375 12.7109 11.5234 11.5 14.9453 11.5C18.3828 11.5 21.3203 12.7109 23.7578 15.1328C26.1953 17.5703 27.4141 20.5078 27.4141 23.9453C27.4141 27.3828 26.1953 30.3125 23.7578 32.7344C21.3203 35.1719 18.3828 36.3906 14.9453 36.3906C13.3203 36.3906 11.7578 36.0859 10.2578 35.4766',
    'M0.499893 2.5H82.9999C95.1502 2.5 105 12.3497 105 24.5C105 36.6503 95.1502 46.5 82.9999 46.5H0',
  ],
  max: [
    'M0.5 2.5H89C101.15 2.5 111 12.3497 111 24.5C111 36.6503 101.15 46.5 89 46.5H0',
    'M71.5 11.5L75.4846 11.5L94.5923 37.5H98.5',
    'M71.5 37.5L75.4846 37.5L94.5923 11.5H98.5',
    'M2.5 47.5L2.5 11.5L6.92857 11.5L15.7857 36.4999L20.2143 36.5L29.0714 11.5L33.5 11.5L33.5 39.5',
    'M43.5 18.5L43.5 16.4999C43.5001 13.7385 45.7386 11.5 48.5 11.5H59.5C62.2614 11.5 64.5 13.7386 64.5 16.5V32.5C64.5 35.2614 62.2614 37.5 59.5 37.5H49.9613C46.3928 37.5 43.5 34.6072 43.5 31.0387C43.5 27.4703 46.3928 24.5775 49.9613 24.5775H58.5615',
  ],
  ultra: [
    'M0.5 2.5H99.5C111.65 2.5 121.5 12.3497 121.5 24.5C121.5 36.6503 111.65 46.5 99.5 46.5H0',
    'M2.5 9.5V26C2.5 32.3513 7.6487 37.5 14 37.5C20.3513 37.5 25.5 32.3513 25.5 26V9.5',
    'M35.5 8.5V39.5',
    'M47.5 8.5V30.5C47.5 34.366 50.634 37.5 54.5 37.5H56M41.5 16.5H55',
    'M62.5 39.5V25.4869C62.5 21.6308 63.8579 18.3357 66.5736 15.6014C69.2893 12.8671 72.5707 11.5 76.418 11.5',
    'M80.5 18.5L80.5 16.4999C80.5001 13.7385 82.7386 11.5 85.5 11.5H96.5C99.2614 11.5 101.5 13.7386 101.5 16.5V32.5C101.5 35.2614 99.2614 37.5 96.5 37.5H86.9613C83.3928 37.5 80.5 34.6072 80.5 31.0387C80.5 27.4703 83.3928 24.5775 86.9613 24.5775H95.5615',
  ],
  go: [
    'M1 2.5h63c12 0 21.5 9.8 21.5 22S76 46.5 64 46.5H1',
    'M29 17c-2.4-3.6-6.4-5.5-11.4-5.5C8.8 11.5 2 17 2 24.5s6.8 13 15.6 13c5.7 0 10-2.3 12.3-6.5v-7H17.5',
    'M38 24.5a12.5 13 0 1 0 25 0a12.5 13 0 1 0 -25 0',
  ],
  team: [
    'M0 2.5H111.396C123.547 2.5 133.396 12.3497 133.396 24.5C133.396 36.6503 123.547 46.5 111.396 46.5H8.79169e-05',
    'M12.3965 39.5L12.3965 3.50001',
    'M116.396 39.5L116.396 11.5L113.254 11.5L106.968 36.4998L103.825 36.4999L97.5393 11.5L94.3965 11.5L94.3965 39.4999',
    'M62.3965 18.5L62.3965 16.4999C62.3965 13.7385 64.6351 11.5 67.3965 11.5H78.3965C81.1579 11.5 83.3965 13.7386 83.3965 16.5V32.5C83.3965 35.2614 81.1579 37.5 78.3965 37.5H68.8578C65.2893 37.5 62.3965 34.6072 62.3965 31.0387C62.3965 27.4703 65.2893 24.5775 68.8578 24.5775H77.458',
    'M48.1684 33.4208C45.6665 35.9237 42.6593 37.1752 39.1469 37.1752C35.6345 37.1752 32.6274 35.9237 30.1254 33.4208C27.6395 30.9017 26.3965 27.874 26.3965 24.3376C26.3965 20.8012 27.6395 17.7735 30.1254 15.2544C32.6274 12.7515 35.6345 11.5 39.1469 11.5C42.6593 11.5 45.6665 12.7515 48.1684 15.2544C50.6544 17.7735 51.8973 20.8012 51.8973 24.3376H39.1469',
  ],
};

// The reviewed seats design replaces Go only; legacy surfaces keep their vector.
const SEATS_GO_PATHS = [
  "M0.5 2.5H63C75.1503 2.5 85 12.3497 85 24.5C85 36.6503 75.1503 46.5 63 46.5H0",
  "M27.5 18.25C25.25 14.15 20.9 11.5 15.75 11.5C8.43 11.5 2.5 17.32 2.5 24.5C2.5 31.68 8.43 37.5 15.75 37.5C22.55 37.5 27.5 33.32 27.5 27H16.5",
  "M38.5 24.5C38.5 17.32 44.32 11.5 51.5 11.5C58.68 11.5 64.5 17.32 64.5 24.5C64.5 31.68 58.68 37.5 51.5 37.5C44.32 37.5 38.5 31.68 38.5 24.5Z"
];

interface Props {
  tier: PlanBadgeTier;
  /** Rendered height in px; width follows the badge's aspect ratio. */
  height?: number;
  variant?: 'seats-phase1';
}

export function PlanWordmark({ tier, height = 13, variant }: Props) {
  const box = VIEW_BOX[tier];
  const reviewedGo = tier === 'go' && variant === 'seats-phase1';
  const round = !reviewedGo && ROUND_ENDS.has(tier);
  return (
    <svg
      viewBox={`0 0 ${box.width} ${box.height}`}
      height={height}
      width={Math.round((box.width / box.height) * height)}
      fill="none"
      strokeLinecap={round ? 'round' : undefined}
      strokeLinejoin={round ? 'round' : undefined}
      aria-hidden
      className="plan-wordmark"
    >
      {(reviewedGo ? SEATS_GO_PATHS : PATHS[tier]).map((d) => (
        <path key={d.slice(0, 24)} d={d} stroke="currentColor" strokeWidth={5} />
      ))}
    </svg>
  );
}
