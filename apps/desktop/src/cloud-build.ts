// Staging replaces this entire module. A packaged copy of development output
// still has no switcher. Only the private installer embeds the team targets.
export const build: "development" | "team" | "public" = "development";
export const targets: Record<"test" | "local", string> = {
  test: "https://open-design.powerformer.net/studio/",
  local: "http://127.0.0.1:5173/",
};
