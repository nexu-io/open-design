/**
 * Process-level registration of the active code-bundled Pilot Skills digest (OPEND-6926).
 *
 * Set once at cloud API startup after `PilotSkillBundleStore` builds and persists the bundle
 * (mirroring `setPrismPublicationIndex`), so synchronous session configuration in `gateway/`
 * emits `{ source: 'mcp', sha256 }` only when the API server is actually booted and serving
 * `GET /mcp/skill-bundles/:sha256` (leaving unit tests and local CLI unaffected).
 */

export interface BundledPilotSkillsInfo {
  readonly sha256: string;
}

const VALID_SHA256 = /^[0-9a-f]{64}$/;

let registered: BundledPilotSkillsInfo | undefined;

export function setBundledPilotSkills(info: BundledPilotSkillsInfo | undefined): void {
  if (!info) {
    registered = undefined;
    return;
  }
  const normalized = info.sha256.trim().toLowerCase();
  if (!VALID_SHA256.test(normalized)) {
    throw new Error('Invalid bundled Pilot skills sha256');
  }
  registered = { sha256: normalized };
}

export function getBundledPilotSkills(): BundledPilotSkillsInfo | undefined {
  return registered;
}
