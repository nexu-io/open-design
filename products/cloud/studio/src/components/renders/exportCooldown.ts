import { buildProjectApiPath } from "../../utils/projectRouting";
import { studioApiFetch } from "../../utils/studioApiFetch";

export interface ExportCooldown {
  projectId: string;
  format: string;
  retryAt: number;
  message: string;
  versionId?: string;
  revision?: string;
  userWide: boolean;
}

export function exportCooldown(projectId: string, format: string, response: Response, refusal: {
  details?: { scope?: string; retryAfterSeconds?: number; versionId?: string; revision?: string };
} | null): ExportCooldown {
  const details = refusal?.details;
  const header = response.headers.get("Retry-After")?.trim();
  const now = Date.now();
  const delay = header && !/^\d+$/.test(header)
    ? Date.parse(header) - now
    : Number(header || details?.retryAfterSeconds) * 1000;
  const version = details?.scope === "version";
  return {
    projectId, format,
    retryAt: now + (Number.isFinite(delay) && delay > 0 ? Math.min(delay, 86_400_000) : 60_000),
    message: version
      ? "This version failed repeatedly. Save your changes or retry after {time}."
      : "Exports are temporarily paused. Try again after {time}.",
    userWide: details?.scope === "user",
    ...(version && { versionId: details.versionId, revision: details.revision }),
  };
}

// Only a deliberate retry asks for the current saved head. A failed lookup leaves
// the server in charge so an unavailable signature cannot lock out a new version.
export async function stillCoolingDown(cooldown: ExportCooldown, projectId: string, format: string) {
  if (cooldown.retryAt <= Date.now()) return false;
  if (cooldown.userWide) return true;
  if (cooldown.projectId !== projectId || cooldown.format !== format) return false;
  if (!cooldown.versionId && !cooldown.revision) return true;
  try {
    const response = await studioApiFetch(buildProjectApiPath(projectId, "/signature"));
    if (!response.ok) return false;
    const head = await response.json();
    return (!cooldown.versionId || head.versionId === cooldown.versionId)
      && (!cooldown.revision || head.revision === cooldown.revision);
  } catch {
    // fail-open: the submission endpoint checks the current version independently.
    return false;
  }
}
