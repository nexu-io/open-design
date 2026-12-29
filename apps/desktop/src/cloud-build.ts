// Staging replaces this entire module. A packaged copy of development output
// still has no switcher. Only the private installer embeds the team targets.
export const build: "development" | "team" | "public" = "development";
export const targets: Partial<Record<"test" | "staging" | "local", string>> = {
  test: "https://apps-test.powerformer.net/studio/",
  staging: "https://apps-staging.open-design.ai/",
  local: "http://127.0.0.1:5173/",
};
