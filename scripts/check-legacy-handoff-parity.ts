/* ───────────────────────────────────────────────────────────────────
 * Guard: cross-branch byte/SHA-256 parity for `contracts/legacy-handoff-v1.json`.
 *
 * `contracts/legacy-handoff-v1.json` freezes the 0.27.x Windows/macOS install,
 * registry, cross-generation lock, and handoff-receipt contract shared between
 * `main` (0.27.x) and `next` (1.0.0 desktop). Its declared integrity policy
 * requires both branches to carry byte-identical copies verified by SHA-256.
 *
 * This script resolves an explicit peer-branch commit SHA (defaulting to
 * `refs/remotes/origin/next`, optionally fetched with `--fetch`), reads
 * `<peerCommitSha>:contracts/legacy-handoff-v1.json` as raw bytes, and fails
 * closed on missing local/peer files, unresolvable refs, fetch errors, or any
 * byte/SHA-256 mismatch.
 *
 * Wired unconditionally into `.github/workflows/ci.yml` (`preflight` job) via:
 *   `pnpm run check:legacy-parity -- --fetch`
 * ─────────────────────────────────────────────────────────────────── */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const defaultRepoRoot = path.resolve(import.meta.dirname, "..");

export const LEGACY_HANDOFF_CONTRACT_PATH = "contracts/legacy-handoff-v1.json";
export const DEFAULT_PEER_REMOTE = "origin";
export const DEFAULT_PEER_BRANCH = "next";
export const DEFAULT_PEER_REF = `refs/remotes/${DEFAULT_PEER_REMOTE}/${DEFAULT_PEER_BRANCH}`;

const FULL_COMMIT_SHA_RE = /^[0-9a-f]{40}$/i;
const GIT_MAX_BUFFER_BYTES = 10 * 1024 * 1024;

export type LegacyHandoffParityErrorCode =
  | "LOCAL_FILE_MISSING"
  | "LOCAL_INVALID_JSON"
  | "PEER_FETCH_FAILED"
  | "PEER_REF_UNRESOLVED"
  | "PEER_FILE_MISSING"
  | "DIGEST_MISMATCH";

export interface LegacyHandoffParityOptions {
  repoRoot?: string;
  contractPath?: string;
  peerRef?: string;
  fetch?: boolean;
  remote?: string;
  peerBranch?: string;
}

export interface LegacyHandoffParitySuccess {
  ok: true;
  contractPath: string;
  peerRef: string;
  peerCommitSha: string;
  sha256: string;
  byteLength: number;
}

export interface LegacyHandoffParityFailure {
  ok: false;
  code: LegacyHandoffParityErrorCode;
  message: string;
  contractPath: string;
  peerRef: string;
  peerCommitSha?: string;
  localSha256?: string;
  peerSha256?: string;
}

export type LegacyHandoffParityResult =
  | LegacyHandoffParitySuccess
  | LegacyHandoffParityFailure;

export function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function formatExecError(error: unknown): string {
  if (error instanceof Error) {
    const execErr = error as Error & { stderr?: Buffer | string };
    const stderr =
      typeof execErr.stderr === "string"
        ? execErr.stderr.trim()
        : Buffer.isBuffer(execErr.stderr)
          ? execErr.stderr.toString("utf8").trim()
          : "";
    return stderr || error.message;
  }
  return String(error);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function checkLegacyHandoffParity(
  options: LegacyHandoffParityOptions = {},
): LegacyHandoffParityResult {
  const repoRoot = options.repoRoot ?? defaultRepoRoot;
  const contractPath = options.contractPath ?? LEGACY_HANDOFF_CONTRACT_PATH;
  const remote = options.remote ?? DEFAULT_PEER_REMOTE;
  const peerBranch = options.peerBranch ?? DEFAULT_PEER_BRANCH;
  const peerRef =
    options.peerRef ??
    process.env.LEGACY_HANDOFF_PEER_REF ??
    `refs/remotes/${remote}/${peerBranch}`;

  const localAbsolutePath = path.join(repoRoot, contractPath);
  let localBytes: Buffer;
  try {
    localBytes = readFileSync(localAbsolutePath);
  } catch (error) {
    return {
      ok: false,
      code: "LOCAL_FILE_MISSING",
      message: `Local contract file is missing or unreadable at ${contractPath}: ${formatExecError(error)}`,
      contractPath,
      peerRef,
    };
  }

  try {
    const parsed: unknown = JSON.parse(localBytes.toString("utf8"));
    if (!isPlainObject(parsed)) {
      return {
        ok: false,
        code: "LOCAL_INVALID_JSON",
        message: `Local contract file ${contractPath} must be a JSON object.`,
        contractPath,
        peerRef,
      };
    }
  } catch (error) {
    return {
      ok: false,
      code: "LOCAL_INVALID_JSON",
      message: `Local contract file ${contractPath} is not valid JSON: ${formatExecError(error)}`,
      contractPath,
      peerRef,
    };
  }

  const localSha256 = sha256Hex(localBytes);

  if (options.fetch === true) {
    const refspec = `+refs/heads/${peerBranch}:refs/remotes/${remote}/${peerBranch}`;
    try {
      execFileSync("git", ["fetch", "--no-tags", "--depth=1", remote, refspec], {
        cwd: repoRoot,
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: GIT_MAX_BUFFER_BYTES,
      });
    } catch (error) {
      return {
        ok: false,
        code: "PEER_FETCH_FAILED",
        message: `Failed to fetch peer branch '${peerBranch}' from remote '${remote}': ${formatExecError(error)}`,
        contractPath,
        peerRef,
        localSha256,
      };
    }
  }

  let peerCommitSha: string;
  try {
    peerCommitSha = execFileSync(
      "git",
      ["rev-parse", "--verify", "--quiet", `${peerRef}^{commit}`],
      {
        cwd: repoRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: GIT_MAX_BUFFER_BYTES,
      },
    ).trim();
  } catch (error) {
    return {
      ok: false,
      code: "PEER_REF_UNRESOLVED",
      message: `Could not resolve peer branch ref '${peerRef}' to a commit SHA: ${formatExecError(error)}`,
      contractPath,
      peerRef,
      localSha256,
    };
  }

  if (!FULL_COMMIT_SHA_RE.test(peerCommitSha)) {
    return {
      ok: false,
      code: "PEER_REF_UNRESOLVED",
      message: `Peer ref '${peerRef}' resolved to invalid commit SHA '${peerCommitSha}'.`,
      contractPath,
      peerRef,
      localSha256,
    };
  }

  const gitBlobSpec = `${peerCommitSha}:${contractPath}`;
  let peerBytes: Buffer;
  try {
    peerBytes = execFileSync("git", ["show", gitBlobSpec], {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: GIT_MAX_BUFFER_BYTES,
    });
  } catch (error) {
    return {
      ok: false,
      code: "PEER_FILE_MISSING",
      message: `Peer contract file '${gitBlobSpec}' (ref '${peerRef}') is missing or unreadable: ${formatExecError(error)}`,
      contractPath,
      peerRef,
      peerCommitSha,
      localSha256,
    };
  }

  const peerSha256 = sha256Hex(peerBytes);
  if (Buffer.compare(localBytes, peerBytes) !== 0 || localSha256 !== peerSha256) {
    return {
      ok: false,
      code: "DIGEST_MISMATCH",
      message:
        `Cross-branch contract parity failed for ${contractPath} against ${peerRef}@${peerCommitSha}:\n` +
        `  local sha256: ${localSha256} (${localBytes.byteLength} bytes)\n` +
        `  peer  sha256: ${peerSha256} (${peerBytes.byteLength} bytes)\n` +
        `Keep contracts/legacy-handoff-v1.json byte-identical on both main and next.`,
      contractPath,
      peerRef,
      peerCommitSha,
      localSha256,
      peerSha256,
    };
  }

  return {
    ok: true,
    contractPath,
    peerRef,
    peerCommitSha,
    sha256: localSha256,
    byteLength: localBytes.byteLength,
  };
}

function parseCliArgs(argv: readonly string[]): LegacyHandoffParityOptions {
  const options: LegacyHandoffParityOptions = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") {
      continue;
    } else if (arg === "--fetch") {
      options.fetch = true;
    } else if (arg === "--peer-ref") {
      const value = argv[++i];
      if (!value) throw new Error("--peer-ref requires a value");
      options.peerRef = value;
    } else if (arg === "--remote") {
      const value = argv[++i];
      if (!value) throw new Error("--remote requires a value");
      options.remote = value;
    } else if (arg === "--peer-branch") {
      const value = argv[++i];
      if (!value) throw new Error("--peer-branch requires a value");
      options.peerBranch = value;
    } else if (arg === "--repo-root") {
      const value = argv[++i];
      if (!value) throw new Error("--repo-root requires a value");
      options.repoRoot = path.resolve(value);
    } else if (arg === "--contract-path") {
      const value = argv[++i];
      if (!value) throw new Error("--contract-path requires a value");
      options.contractPath = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  let options: LegacyHandoffParityOptions;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Invalid arguments: ${formatExecError(error)}`);
    process.exit(1);
  }

  const result = checkLegacyHandoffParity(options);
  if (!result.ok) {
    console.error(`[${result.code}] ${result.message}`);
    process.exit(1);
  }

  console.log(
    `Legacy handoff contract parity passed: ${result.contractPath} matches ${result.peerRef}@${result.peerCommitSha} (sha256=${result.sha256}, ${result.byteLength} bytes).`,
  );
}
