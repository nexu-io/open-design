import catalog from "./features.json" with { type: "json" };
export const features: Record<string, string[]> = catalog;
// docs/qa/desktop-parity.md in row order
export const parity = ["os", "prior", "priorBytes", "candidate", "signature", "provenance", "first",
  "retained", "isolation", "interrupted", "upgrade", "reinstall", "bridge", "feed"];

export const journeyCases: Record<string, string[]> = {
  install: ["mac.mount", "mac.copy", "windows.install-cjk", "windows.running-install", "windows.reinstall"],
  launch: ["mac.launch", "windows.first-launch"], browser: ["mac.login", "windows.browser-login"],
  draft: ["mac.type", "windows.draft"], generate: ["mac.generate", "windows.generate"],
  download: ["mac.download", "mac.save", "windows.download", "windows.save-as"],
  windows: ["mac.windows", "windows.second-window"], offline: ["mac.offline", "mac.online", "windows.reconnect"],
  expiry: ["mac.expired", "mac.relogin", "windows.reauth"], restart: ["mac.upgrade"],
  quit: ["windows.quit", "windows.close"], resume: ["mac.continue", "windows.resume"],
  uninstall: ["mac.uninstall", "windows.uninstall", "windows.file-lock", "windows.final-remove", "windows.cleanup"],
  links: ["windows.wake", "windows.shell-wake"], save: ["windows.save-as", "mac.save"],
  transactions: ["windows.rollback", "windows.upgrade"],
  protocol: ["windows.remove-handler", "windows.register-again"],
};

// Only map fixtures with a known user-visible assertion. No flow-wide inference.
const smoke: Record<string, string[]> = {
  "account-switch": ["switch"], "agent-intent": ["intent"], "agent-quit": ["quit"],
  "browser-login": ["browser"], clipboard: ["clipboard"], close: ["close"],
  "close-consent": ["close"], "context-menu": ["context"], "download-feedback": ["feedback"],
  "download-resume": ["resumeDownload"], health: ["health"], jobs: ["generate", "notify", "return"],
  "local-agents": ["agent"], menu: ["menu", "navigate"], "native-options": ["folder", "language", "quit"],
  "offline-label": ["offline"], payment: ["payment"], preferences: ["acceleration"],
  "project-windows": ["windows"], "quit-flush": ["quit"], quit: ["quit"], storage: ["storage"],
  "studio-expiry": ["expiry"], "studio-footer": ["launch"], "studio-recovery": ["offline"],
  unsent: ["draft"], update: ["restart"], "window-state": ["bounds"], "window-theme": ["theme"],
};

export function smokeFeatures(fixture: string, mode: string) {
  if (fixture === "electron") return mode === "draft" ? ["draft"] : ["session", "download"];
  if (fixture === "support") return mode === "default" ? ["diagnostics", "legacy"] : ["health"];
  if (fixture === "project-windows" && mode === "continue") return ["resume"];
  return Object.hasOwn(smoke, fixture) ? smoke[fixture]! : [];
}

const pairSteps: Record<string, string[]> = {
  login: ["browser", "theme", "accessibility"], project: ["draft"], generate: ["generate"],
  link: ["links"], menu: ["context"], settings: ["feedback"], download: ["download", "folder"],
  update: ["update"], network: ["offline"], crash: ["health"], restart: ["safe"],
};

export function featureKeys(c: {
  id: string; suite?: string | undefined; axes?: Record<string, string> | undefined; features?: string[] | undefined;
}) {
  const keys = new Set(c.features);
  const axes = c.axes ?? {};
  if (axes.feature) keys.add(axes.feature);
  if (c.suite === "journey") {
    for (const [key, ids] of Object.entries(journeyCases)) if (ids.includes(c.id)) keys.add(key);
  }
  if (c.suite === "smoke") for (const key of smokeFeatures(axes.fixture ?? "", axes.mode ?? "")) keys.add(key);
  if (c.suite === "risk") {
    if (Number(axes.windows) > 1) keys.add("windows");
    if (axes.draft === "unsent") keys.add("draft");
    if (axes.login === "expired" || axes.login === "reauth") keys.add("expiry");
    if (axes.login === "switched" || axes.activity === "switch") keys.add("switch");
    if (axes.activity === "jobs") keys.add("generate");
    if (["quit", "update", "download"].includes(axes.activity ?? "")) keys.add(axes.activity!);
  }
  if (c.suite === "pairs") {
    const step = /^pairs-\d+-([a-z]+)$/.exec(c.id)?.[1];
    if (step && Object.hasOwn(pairSteps, step)) for (const key of pairSteps[step]!) keys.add(key);
    if (step === "project" && axes.entry === "resume") keys.add("resume");
  }
  return keys;
}
