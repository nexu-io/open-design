// Keep the original outcome in the report. Only match the specific upstream signature.
export function knownLimit(action, parts, reason, log) {
  const key = parts.join(",");
  if (action === "only-install" && ["punctuation", "backslash"].includes(key) &&
      reason.includes("launch-timeout during launch-no-profile-no-frame") &&
      log.includes("node::LoadEnvironment") && log.includes("NSAlert runModal")) {
    return "Node ESM rejects encoded backslashes in the installation directory. Move the app to Applications.";
  }
  if (action === "only-home" && ["symbols", "caret"].includes(key) &&
      reason.includes("launch-SIGTRAP") && log.includes("sandbox initialization failed: unexpected ^") &&
      log.includes("GPU process isn't usable")) {
    return "Chromium cannot initialize the Mac sandbox with this HOME.";
  }
}
