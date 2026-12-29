/** Typical length of one Agent edit turn on a copy: median 403 s over 277 turns (PostHog, 2026-12-01 to 12-02). */
export const AGENT_EDIT_MINUTES = 7;

const SUGGESTIONS: Record<string, string[]> = {
  'gold-miner': [
    'Add a moving mouse that costs time when you catch it',
    'Add a double-hook power-up that fires two hooks at once',
    'After every 3 levels add a night level where only the area near the hook is visible',
  ],
  default: [
    'Add a 60-second countdown and a best-score board',
    'Make every level harder and add a boss level at the end',
    'Add a power-up that appears every 20 seconds',
  ],
};

/** Ready-made gameplay requests for a template, or the general three. */
export const remixSuggestions = (templateId?: string | null) => SUGGESTIONS[templateId ?? ''] ?? SUGGESTIONS.default;

export const clock = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};
