import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface ParityCheckOptions {
  readonly cwd: string;
  readonly peerRef: string;
  readonly contractPath: string;
  readonly fetchBranch?: string | undefined;
  readonly allowBootstrapSourceVerify: boolean;
}

export interface ParityCheckResult {
  readonly ok: boolean;
  readonly mode: "sha256-parity" | "bootstrap-source-verify" | "failed";
  readonly peerRef: string;
  readonly peerCommitSha: string | null;
  readonly localSha256: string | null;
  readonly peerSha256: string | null;
  readonly checkedConstants?: readonly string[] | undefined;
  readonly error?: string | undefined;
}

interface LegacyHandoffContract {
  readonly unifiedTarget: {
    readonly productName: string;
    readonly appId: string;
  };
  readonly windows: {
    readonly stableNamespace: string;
    readonly uninstallRegistryHive: string;
    readonly uninstallRegistryKey: string;
    readonly appPathsKey: string;
    readonly defaultInstallDir: string;
    readonly exeName: string;
  };
  readonly macos: {
    readonly appBundleName: string;
  };
}

function sha256Hex(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function runGit(cwd: string, args: readonly string[]): Buffer {
  return execFileSync("git", args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function tryReadGitBlob(cwd: string, commitSha: string, repoRelativePath: string): Buffer | null {
  try {
    return runGit(cwd, ["show", `${commitSha}:${repoRelativePath}`]);
  } catch {
    return null;
  }
}

function verifyBootstrapSourcesAgainstContract(
  cwd: string,
  peerCommitSha: string,
  contract: LegacyHandoffContract,
): { readonly ok: true; readonly checkedConstants: readonly string[] } | { readonly ok: false; readonly error: string } {
  const requiredFiles = [
    "tools/pack/src/win/constants.ts",
    "tools/pack/src/win/identity.ts",
    "tools/pack/src/win/custom-installer.ts",
    "tools/pack/src/mac/identity.ts",
    "packages/release/src/index.ts",
    "packages/sidecar-proto/src/index.ts",
  ] as const;

  const contents = new Map<string, string>();
  for (const file of requiredFiles) {
    const blob = tryReadGitBlob(cwd, peerCommitSha, file);
    if (blob === null) {
      return {
        ok: false,
        error: `Bootstrap source verification failed: missing '${file}' on peer commit ${peerCommitSha}`,
      };
    }
    contents.set(file, blob.toString("utf8"));
  }

  const winConstants = contents.get("tools/pack/src/win/constants.ts")!;
  const winIdentity = contents.get("tools/pack/src/win/identity.ts")!;
  const winInstaller = contents.get("tools/pack/src/win/custom-installer.ts")!;
  const macIdentity = contents.get("tools/pack/src/mac/identity.ts")!;
  const releaseIdx = contents.get("packages/release/src/index.ts")!;
  const sidecarProto = contents.get("packages/sidecar-proto/src/index.ts")!;

  const checks: readonly (readonly [string, boolean])[] = [
    [
      "productName",
      winConstants.includes(`PRODUCT_NAME = "${contract.unifiedTarget.productName}"`) &&
        sidecarProto.includes(`OPEN_DESIGN_PRODUCT_NAME = "${contract.unifiedTarget.productName}"`),
    ],
    [
      "appId",
      releaseIdx.includes(`appId: "${contract.unifiedTarget.appId}"`) &&
        macIdentity.includes(`appId: "${contract.unifiedTarget.appId}"`),
    ],
    [
      "windows.uninstallRegistryKey",
      sidecarProto.includes(
        "Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Uninstall\\\\${OPEN_DESIGN_PRODUCT_NAME}-${namespaceToken}",
      ) &&
        contract.windows.uninstallRegistryKey ===
          `Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${contract.unifiedTarget.productName}-${contract.windows.stableNamespace}` &&
        releaseIdx.includes('win: "win"') &&
        releaseIdx.includes("`release-${channel}-${suffix}`"),
    ],
    [
      "windows.uninstallRegistryHive",
      winInstaller.includes(`InstallDirRegKey ${contract.windows.uninstallRegistryHive} "\${registryKey}" "InstallLocation"`),
    ],
    [
      "windows.defaultInstallDir",
      winInstaller.includes('InstallDir "$LOCALAPPDATA\\\\Programs\\\\${productName}"') &&
        contract.windows.defaultInstallDir ===
          `$LOCALAPPDATA\\Programs\\${contract.unifiedTarget.productName}`,
    ],
    [
      "windows.appPathsKey",
      winIdentity.includes("Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\App Paths\\\\${displayName}.exe") &&
        contract.windows.appPathsKey ===
          `Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${contract.unifiedTarget.productName}.exe`,
    ],
    [
      "windows.exeName",
      winIdentity.includes("exeName: `${PRODUCT_NAME}.exe`") &&
        contract.windows.exeName === `${contract.unifiedTarget.productName}.exe`,
    ],
    [
      "macos.appBundleName",
      macIdentity.includes("publicAppBundleName = `${channelIdentity.productName}.app`") &&
        contract.macos.appBundleName === `${contract.unifiedTarget.productName}.app`,
    ],
  ];

  const failed = checks.filter(([, passed]) => !passed).map(([name]) => name);
  if (failed.length > 0) {
    return {
      ok: false,
      error: `Bootstrap source verification mismatch on peer ${peerCommitSha}: ${failed.join(", ")}`,
    };
  }

  return { ok: true, checkedConstants: checks.map(([name]) => name) };
}

export function verifyLegacyHandoffParity(options: ParityCheckOptions): ParityCheckResult {
  const localAbsPath = resolve(options.cwd, options.contractPath);
  if (!existsSync(localAbsPath)) {
    return {
      ok: false,
      mode: "failed",
      peerRef: options.peerRef,
      peerCommitSha: null,
      localSha256: null,
      peerSha256: null,
      error: `Local contract file not found: ${options.contractPath}`,
    };
  }

  const localBytes = readFileSync(localAbsPath);
  const localSha256 = sha256Hex(localBytes);

  if (options.fetchBranch !== undefined && options.fetchBranch.length > 0) {
    try {
      runGit(options.cwd, [
        "fetch",
        "--no-tags",
        "--depth=1",
        "origin",
        `+refs/heads/${options.fetchBranch}:refs/remotes/origin/${options.fetchBranch}`,
      ]);
    } catch (err: unknown) {
      return {
        ok: false,
        mode: "failed",
        peerRef: options.peerRef,
        peerCommitSha: null,
        localSha256,
        peerSha256: null,
        error: `Failed to fetch peer branch '${options.fetchBranch}' from origin: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  let peerCommitSha: string;
  try {
    peerCommitSha = runGit(options.cwd, [
      "rev-parse",
      "--verify",
      "--end-of-options",
      `${options.peerRef}^{commit}`,
    ])
      .toString("utf8")
      .trim();
  } catch {
    return {
      ok: false,
      mode: "failed",
      peerRef: options.peerRef,
      peerCommitSha: null,
      localSha256,
      peerSha256: null,
      error: `Unable to resolve peer ref '${options.peerRef}' to a commit`,
    };
  }

  const peerBlob = tryReadGitBlob(options.cwd, peerCommitSha, options.contractPath);
  if (peerBlob !== null) {
    const peerSha256 = sha256Hex(peerBlob);
    if (peerSha256 !== localSha256 || !peerBlob.equals(localBytes)) {
      return {
        ok: false,
        mode: "failed",
        peerRef: options.peerRef,
        peerCommitSha,
        localSha256,
        peerSha256,
        error: `SHA-256 parity mismatch on ${options.contractPath}: local=${localSha256} vs ${options.peerRef}(${peerCommitSha})=${peerSha256}`,
      };
    }
    return {
      ok: true,
      mode: "sha256-parity",
      peerRef: options.peerRef,
      peerCommitSha,
      localSha256,
      peerSha256,
    };
  }

  if (!options.allowBootstrapSourceVerify) {
    return {
      ok: false,
      mode: "failed",
      peerRef: options.peerRef,
      peerCommitSha,
      localSha256,
      peerSha256: null,
      error: `Peer ref '${options.peerRef}' (${peerCommitSha}) is missing '${options.contractPath}' (fail-closed)`,
    };
  }

  let parsedContract: LegacyHandoffContract;
  try {
    parsedContract = JSON.parse(localBytes.toString("utf8")) as LegacyHandoffContract;
  } catch {
    return {
      ok: false,
      mode: "failed",
      peerRef: options.peerRef,
      peerCommitSha,
      localSha256,
      peerSha256: null,
      error: `Local contract '${options.contractPath}' is not valid JSON`,
    };
  }

  const bootstrapCheck = verifyBootstrapSourcesAgainstContract(
    options.cwd,
    peerCommitSha,
    parsedContract,
  );
  if (!bootstrapCheck.ok) {
    return {
      ok: false,
      mode: "failed",
      peerRef: options.peerRef,
      peerCommitSha,
      localSha256,
      peerSha256: null,
      error: bootstrapCheck.error,
    };
  }

  return {
    ok: true,
    mode: "bootstrap-source-verify",
    peerRef: options.peerRef,
    peerCommitSha,
    localSha256,
    peerSha256: null,
    checkedConstants: bootstrapCheck.checkedConstants,
  };
}

function parseCliArgs(argv: readonly string[]): {
  readonly options: ParityCheckOptions;
  readonly json: boolean;
} {
  const repoRoot = fileURLToPath(new URL("..", import.meta.url));
  let cwd = repoRoot;
  let peerRef = "origin/main";
  let contractPath = "contracts/legacy-handoff-v1.json";
  let fetchBranch: string | undefined;
  let allowBootstrapSourceVerify = false;
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--peer-ref" && argv[i + 1] !== undefined) {
      peerRef = argv[i + 1]!;
      i += 1;
    } else if (arg === "--fetch-branch" && argv[i + 1] !== undefined) {
      fetchBranch = argv[i + 1]!;
      i += 1;
    } else if (arg === "--contract-path" && argv[i + 1] !== undefined) {
      contractPath = argv[i + 1]!;
      i += 1;
    } else if (arg === "--cwd" && argv[i + 1] !== undefined) {
      cwd = argv[i + 1]!;
      i += 1;
    } else if (arg === "--allow-main-bootstrap-source-verify") {
      allowBootstrapSourceVerify = true;
    } else if (arg === "--require-peer-contract") {
      allowBootstrapSourceVerify = false;
    } else if (arg === "--json") {
      json = true;
    }
  }

  return {
    options: { cwd, peerRef, contractPath, fetchBranch, allowBootstrapSourceVerify },
    json,
  };
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  const { options, json } = parseCliArgs(process.argv.slice(2));
  const result = verifyLegacyHandoffParity(options);
  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (result.ok) {
    process.stdout.write(
      `[PASS] legacy-handoff parity (${result.mode}) peer=${result.peerRef}@${String(result.peerCommitSha).slice(0, 12)} sha256=${String(result.localSha256)}\n`,
    );
  } else {
    process.stderr.write(`[FAIL] ${result.error ?? "Legacy handoff parity check failed"}\n`);
  }
  process.exit(result.ok ? 0 : 1);
}
