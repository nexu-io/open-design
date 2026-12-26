import { canUpdateInPlace } from "@open-design/desktop-core";
import { checkReleaseTime, updateFailureKind, selectUpdateTarget } from "@open-design/desktop-adapters";
import { packagedSource } from "../../../dist/update-source.js";
import hints from "../../../dist/i18n/recovery.json" with { type: "json" };

export function register(add) {
  for (const offset of [-30, 0, 30]) {
    add("clock-" + offset, "update", { clockOffsetDays: String(offset) },
      "Only an in-window release can install. Clock errors give time-sync instructions in both languages", () => {
        const now = Date.now() - offset * 86400000;
        try {
          checkReleaseTime({ notBeforeMs: now - 3600000, notAfterMs: now + 3600000 });
          if (offset) return "Out-of-window release admitted";
        } catch (error) {
          if (!offset || updateFailureKind(error) !== "date" || !/对时/.test(hints.updateDate[0]) || !/sync/.test(hints.updateDate[1]))
            return "Incorrect release window or clock guidance";
        }
      });
  }
  for (const os of ["win32", "darwin"]) {
    add("translated-" + os, "update", { targetOS: os, process: "x64", hardware: "arm64" },
      "An Intel install retains an eligible matching x64 full-update target", () => {
        const version = "1.0.0-beta.4";
        const target = selectUpdateTarget(packagedSource(version), os, "x64", version);
        if (target?.arch !== "x64" || target.platform !== os) return "No compatible update target";
      });
  }
  const user = 501n;
  const own = { user, parentOwner: user, bundleOwner: user, local: true, writable: true, sameVolume: true,
    translocated: false, inDownloads: false, foreignHome: false, readOnly: false, diskImage: false, systemApplications: false };
  for (const [mode, changes] of Object.entries({
    "user-applications": {}, "no-write": { parentOwner: 0n, systemApplications: true, writable: false },
    translocated: { translocated: true }, dmg: { diskImage: true, readOnly: true },
  })) {
    add("mac-" + mode, "update", { targetOS: "darwin", mode }, "Allow a user-owned install and refuse an unsafe in-place swap", () => {
      if (canUpdateInPlace({ ...own, ...changes }) !== (mode === "user-applications")) return "Incorrect update location decision";
    });
  }
}
