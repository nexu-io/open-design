import { existsSync, lstatSync, readFileSync } from "node:fs";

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
}

export function loadLegacyHandoffContract(contractFilePath: string): LegacyHandoffContractSummary {
  if (!existsSync(contractFilePath)) {
    throw new Error(`Missing legacy handoff contract: ${contractFilePath}`);
  }
  const stat = lstatSync(contractFilePath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error("Refusing symlinked legacy-handoff-v1.json");
  }
  const raw = JSON.parse(readFileSync(contractFilePath, "utf8")) as {
    schemaVersion: number;
    contractId: string;
    source: { legacyVersion: string };
    unifiedTarget: { minReleaseVersion: string };
    windows: { uninstallRegistryKey: string };
    macos: { appBundleName: string };
  };
  return {
    schemaVersion: raw.schemaVersion,
    contractId: raw.contractId,
    legacyVersion: raw.source.legacyVersion,
    minReleaseVersion: raw.unifiedTarget.minReleaseVersion,
    windowsUninstallRegistryKey: raw.windows.uninstallRegistryKey,
    macosAppBundleName: raw.macos.appBundleName,
  };
}
