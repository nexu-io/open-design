const cases = {
  totals: [
    "generate",
    "After both completions the server counted one image and one video submission.",
  ],
  open: ["expiry", "Login callback fired once and the real Studio composer became visible."],
  home: [
    "theme",
    "Studio showed the requested document language and theme with a visible composer.",
  ],
  draft: [
    "draft",
    "The shell asked once, cancelled leaving and retained Orchid in the rich editor.",
  ],
  new: [
    "new",
    "Creating a project opened its editor and the shell detected the typed project prompt.",
  ],
  second: ["windows", "Two project windows retained their distinct Dawn and Violet prompts."],
  gallery: ["generate", "Sunset and Orbit were both visible in the library."],
  copy: ["context", "The copied image matched all 240 by 160 fixture pixels."],
  save: ["save", "Save Image As produced a PNG identical to the server response."],
  download: ["download", "The Studio download link produced a byte-identical PNG."],
  pricing: ["payment", "One system-browser call targeted the pricing page."],
  offline: ["offline", "The recovery link returned to a visible Studio composer."],
  reauth: [
    "expiry",
    "Account lookup changed from 401 to authenticated and Unsent orchid remained editable.",
  ],
  switch: [
    "switch",
    "The second profile showed B for Blue and its blank prompt did not replace the first draft.",
  ],
  workspace: [
    "switch",
    "South displayed Coral beach without Polar sky or the other account assets.",
  ],
  prepare: ["restart", "The desktop restart checks allowed the clean editor and committed once."],
  updated: ["restart", "A new process read the saved profile marker and detected fresh input."],
  reopened: [
    "quit",
    "After shutdown another process opened the same profile and accepted fresh input.",
  ],
};
const intermediate = {
  north: "The first workspace displayed Polar sky.",
  expired: "The desktop expiration page supplied a login link.",
  new: "The new project button was visible.",
  editor: "The opened project URL matched the created ID and Ask Agent was visible.",
  original: "The first window retained Orchid Dawn.",
  running: "The generation card was visible in running state.",
  disconnected: "The failed navigation displayed a recovery link.",
  unauthorized: "The live editor received an HTTP 401 from the local account endpoint.",
  blue: "The avatar showed B and the local account response identified Blue.",
};
export function evidence(key, step, axes) {
  const [feature, result] =
    cases[key] ??
    (key.startsWith("pair-")
      ? [
          "draft",
          `The isolated probe and editor text matched ${axes.draft} across ${axes.windows} windows during ${axes.activity}.`,
        ]
      : [
          "generate",
          ["image", "video"].includes(key)
            ? `Studio submitted ${key} once, polled progress and displayed the completed asset.`
            : `Studio opened ${key} with the expected route and visible prompt.`,
        ]);
  return {
    feature,
    assertion:
      intermediate[step] ?? (step === "prompt" ? `The prompt contained Sunset ${key}.` : result),
  };
}
