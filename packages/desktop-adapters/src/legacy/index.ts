import {
  constants as fsConstants,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { assertNoSymlinkPath } from "../os-security/handle-guard.js";
import { fileURLToPath } from "node:url";

/**
 * Band 2 (legacy): Read-only loader for contracts/legacy-handoff-v1.json and legacy 0.27.x inspection.
 * Never mutates legacy data/ directories or reads legacy Electron 41 profiles.
 */
export interface LegacyHandoffContractSummary {
  readonly schemaVersion: number;
  readonly contractId: string;
  readonly legacyVersion: string;
  readonly minReleaseVersion: string;
  readonly windowsUninstallRegistryKey: string;
  readonly macosAppBundleName: string;
  readonly stableNamespaces: readonly [string, string, string];
}

const DEFAULT_CONTRACT_URL = new URL("../../../../contracts/legacy-handoff-v1.json", import.meta.url);

export function loadLegacyHandoffContract(contractFilePath: string): LegacyHandoffContractSummary {
  // Reject dangling symlinks and symlinked ancestors BEFORE opening (never gate on existsSync).
  assertNoSymlinkPath(contractFilePath);

  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(contractFilePath);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") {
      throw new Error(`Missing legacy handoff contract: ${contractFilePath}`);
    }
    throw err;
  }

  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error("Refusing symlinked legacy-handoff-v1.json");
  }

  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  const fd = openSync(contractFilePath, flags);
  let content: string;
  try {
    const fdStat = fstatSync(fd);
    if (!fdStat.isFile()) {
      throw new Error("Refusing non-regular legacy-handoff-v1.json");
    }
    content = readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }

  const raw = JSON.parse(content) as {
    schemaVersion: number;
    contractId: string;
    source: { legacyVersion: string };
    unifiedTarget: { minReleaseVersion: string };
    windows: { uninstallRegistryKey: string; stableNamespace: string };
    macos: { appBundleName: string; stableNamespace: string; intelNamespace: string };
  };
  return {
    schemaVersion: raw.schemaVersion,
    contractId: raw.contractId,
    legacyVersion: raw.source.legacyVersion,
    minReleaseVersion: raw.unifiedTarget.minReleaseVersion,
    windowsUninstallRegistryKey: raw.windows.uninstallRegistryKey,
    macosAppBundleName: raw.macos.appBundleName,
    stableNamespaces: [
      raw.macos.stableNamespace,
      raw.macos.intelNamespace,
      raw.windows.stableNamespace,
    ],
  };
}

let cachedStableNamespaces: readonly string[] | null = null;

export function getLegacyStableNamespaces(): readonly string[] {
  if (cachedStableNamespaces !== null) return cachedStableNamespaces;
  const contractPath = fileURLToPath(DEFAULT_CONTRACT_URL);
  const summary = loadLegacyHandoffContract(contractPath);
  cachedStableNamespaces = Object.freeze([...summary.stableNamespaces]);
  return cachedStableNamespaces;
}
