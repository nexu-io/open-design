import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, test } from "vitest";
import YAML from "yaml";

import {
  LEGACY_HANDOFF_CONTRACT_PATH,
  checkLegacyHandoffParity,
  sha256Hex,
} from "../../../scripts/check-legacy-handoff-parity.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initGitRepo(cwd: string): void {
  git(cwd, ["init", "-b", "main"]);
  git(cwd, ["config", "user.name", "Parity Test"]);
  git(cwd, ["config", "user.email", "parity-test@example.com"]);
}

function writeContract(root: string, content: string): void {
  const target = path.join(root, LEGACY_HANDOFF_CONTRACT_PATH);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content, "utf8");
}

function commitAll(cwd: string, message: string): string {
  git(cwd, ["add", "-A"]);
  git(cwd, ["commit", "-m", message]);
  return git(cwd, ["rev-parse", "HEAD"]);
}

const SAMPLE_CONTRACT = JSON.stringify(
  {
    schemaVersion: 1,
    contractId: "legacy-handoff-v1",
    windows: { stableNamespace: "release-stable-win" },
  },
  null,
  2,
);

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("checkLegacyHandoffParity", () => {
  test("passes when local contract is byte-identical to resolved peer branch commit", () => {
    const repo = createTempDir("legacy-parity-match-");
    initGitRepo(repo);
    writeContract(repo, SAMPLE_CONTRACT);
    commitAll(repo, "add contract on main");

    git(repo, ["checkout", "-b", "next"]);
    const nextSha = git(repo, ["rev-parse", "HEAD"]);
    git(repo, ["checkout", "main"]);

    const result = checkLegacyHandoffParity({
      repoRoot: repo,
      peerRef: "refs/heads/next",
    });

    expect(result).toEqual({
      ok: true,
      contractPath: LEGACY_HANDOFF_CONTRACT_PATH,
      peerRef: "refs/heads/next",
      peerCommitSha: nextSha,
      sha256: sha256Hex(Buffer.from(SAMPLE_CONTRACT, "utf8")),
      byteLength: Buffer.byteLength(SAMPLE_CONTRACT, "utf8"),
    });
  });

  test("fetches peer branch cleanly from bare remote even in a shallow single-branch clone", () => {
    const bareRemote = createTempDir("legacy-parity-remote-");
    git(bareRemote, ["init", "--bare"]);

    const seed = createTempDir("legacy-parity-seed-");
    initGitRepo(seed);
    writeContract(seed, SAMPLE_CONTRACT);
    commitAll(seed, "initial main");
    git(seed, ["remote", "add", "origin", bareRemote]);
    git(seed, ["push", "-u", "origin", "main"]);

    git(seed, ["checkout", "-b", "next"]);
    writeFileSync(path.join(seed, "next-only.txt"), "next\n", "utf8");
    const nextSha = commitAll(seed, "next commit with matching contract");
    git(seed, ["push", "-u", "origin", "next"]);

    const clone = createTempDir("legacy-parity-clone-");
    git(clone, ["clone", "--depth=1", "--single-branch", "--branch", "main", bareRemote, "."]);

    // Before fetching, refs/remotes/origin/next does not exist in a single-branch clone.
    const beforeFetch = checkLegacyHandoffParity({
      repoRoot: clone,
      fetch: false,
    });
    expect(beforeFetch.ok).toBe(false);
    if (!beforeFetch.ok) {
      expect(beforeFetch.code).toBe("PEER_REF_UNRESOLVED");
    }

    // With --fetch, explicit refspec fetches next into refs/remotes/origin/next and verifies exact SHA.
    const afterFetch = checkLegacyHandoffParity({
      repoRoot: clone,
      fetch: true,
    });
    expect(afterFetch.ok).toBe(true);
    if (afterFetch.ok) {
      expect(afterFetch.peerCommitSha).toBe(nextSha);
      expect(afterFetch.sha256).toBe(sha256Hex(Buffer.from(SAMPLE_CONTRACT, "utf8")));
    }
  });

  test("fails closed when local contract file is missing", () => {
    const repo = createTempDir("legacy-parity-missing-local-");
    initGitRepo(repo);
    writeFileSync(path.join(repo, "README.md"), "empty\n", "utf8");
    commitAll(repo, "init");

    const result = checkLegacyHandoffParity({
      repoRoot: repo,
      peerRef: "HEAD",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("LOCAL_FILE_MISSING");
    }
  });

  test("fails closed when local contract file is malformed JSON", () => {
    const repo = createTempDir("legacy-parity-bad-json-");
    initGitRepo(repo);
    writeContract(repo, "{ not valid json");
    commitAll(repo, "bad json");

    const result = checkLegacyHandoffParity({
      repoRoot: repo,
      peerRef: "HEAD",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("LOCAL_INVALID_JSON");
    }
  });

  test("fails closed when peer ref cannot be resolved", () => {
    const repo = createTempDir("legacy-parity-bad-ref-");
    initGitRepo(repo);
    writeContract(repo, SAMPLE_CONTRACT);
    commitAll(repo, "init");

    const result = checkLegacyHandoffParity({
      repoRoot: repo,
      peerRef: "refs/remotes/origin/does-not-exist",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("PEER_REF_UNRESOLVED");
    }
  });

  test("fails closed when peer branch commit is missing contracts/legacy-handoff-v1.json", () => {
    const repo = createTempDir("legacy-parity-missing-peer-");
    initGitRepo(repo);
    writeFileSync(path.join(repo, "README.md"), "base\n", "utf8");
    commitAll(repo, "base without contract");
    git(repo, ["checkout", "-b", "next"]);
    const nextSha = git(repo, ["rev-parse", "HEAD"]);

    git(repo, ["checkout", "main"]);
    writeContract(repo, SAMPLE_CONTRACT);
    commitAll(repo, "add contract on main only");

    const result = checkLegacyHandoffParity({
      repoRoot: repo,
      peerRef: "refs/heads/next",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("PEER_FILE_MISSING");
      expect(result.peerCommitSha).toBe(nextSha);
    }
  });

  test("fails closed on any byte or SHA-256 mismatch between branches", () => {
    const repo = createTempDir("legacy-parity-mismatch-");
    initGitRepo(repo);
    writeContract(repo, SAMPLE_CONTRACT);
    commitAll(repo, "main contract");

    git(repo, ["checkout", "-b", "next"]);
    const drifted = SAMPLE_CONTRACT.replace("release-stable-win", "release-drifted-win");
    writeContract(repo, drifted);
    const nextSha = commitAll(repo, "drifted next contract");

    git(repo, ["checkout", "main"]);

    const result = checkLegacyHandoffParity({
      repoRoot: repo,
      peerRef: "refs/heads/next",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("DIGEST_MISMATCH");
      expect(result.peerCommitSha).toBe(nextSha);
      expect(result.localSha256).toBe(sha256Hex(Buffer.from(SAMPLE_CONTRACT, "utf8")));
      expect(result.peerSha256).toBe(sha256Hex(Buffer.from(drifted, "utf8")));
      expect(result.localSha256).not.toBe(result.peerSha256);
    }
  });

  test("fails closed when --fetch cannot reach requested peer branch", () => {
    const bareRemote = createTempDir("legacy-parity-fetch-fail-remote-");
    git(bareRemote, ["init", "--bare"]);

    const repo = createTempDir("legacy-parity-fetch-fail-repo-");
    initGitRepo(repo);
    writeContract(repo, SAMPLE_CONTRACT);
    commitAll(repo, "main only");
    git(repo, ["remote", "add", "origin", bareRemote]);
    git(repo, ["push", "-u", "origin", "main"]);

    const result = checkLegacyHandoffParity({
      repoRoot: repo,
      fetch: true,
      peerBranch: "nonexistent-next",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("PEER_FETCH_FAILED");
    }
  });

  test("CLI exits 0 on match and non-zero on mismatch", () => {
    const repo = createTempDir("legacy-parity-cli-");
    initGitRepo(repo);
    writeContract(repo, SAMPLE_CONTRACT);
    commitAll(repo, "main contract");
    git(repo, ["branch", "peer-same"]);

    git(repo, ["checkout", "-b", "peer-diff"]);
    writeContract(repo, `${SAMPLE_CONTRACT}\n`);
    commitAll(repo, "trailing newline drift");
    git(repo, ["checkout", "main"]);

    const tsxBin = path.join(repoRoot, "node_modules", ".bin", "tsx");
    const scriptPath = path.join(repoRoot, "scripts", "check-legacy-handoff-parity.ts");

    const passRun = spawnSync(
      tsxBin,
      [scriptPath, "--repo-root", repo, "--peer-ref", "refs/heads/peer-same"],
      { encoding: "utf8" },
    );
    expect(passRun.status).toBe(0);
    expect(passRun.stdout).toContain("Legacy handoff contract parity passed");

    const failRun = spawnSync(
      tsxBin,
      [scriptPath, "--repo-root", repo, "--peer-ref", "refs/heads/peer-diff"],
      { encoding: "utf8" },
    );
    expect(failRun.status).toBe(1);
    expect(failRun.stderr).toContain("[DIGEST_MISMATCH]");
  });
});

describe("CI parity enforcement and pull_request_target branch isolation", () => {
  test("ci.yml preflight job enforces cross-branch parity unconditionally", () => {
    const ciRaw = readFileSync(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8");
    const ci = YAML.parse(ciRaw) as {
      jobs?: { preflight?: { steps?: Array<{ name?: string; run?: string; if?: string }> } };
    };
    const steps = ci.jobs?.preflight?.steps ?? [];
    const parityStep = steps.find(
      (step) => typeof step.run === "string" && step.run.includes("check:legacy-parity"),
    );

    expect(parityStep).toBeDefined();
    expect(parityStep?.run).toContain("--fetch");
    expect(parityStep?.if).toBeUndefined();
  });

  test("all 7 main pull_request_target workflows isolate next and release/v1.*", () => {
    const ignoredWorkflows = [
      "fork-pr-workflow-approval.yml",
      "backport.yml",
      "backport-label-guard.yml",
      "cache-maintenance.yml",
      "contributor-maintainer-check.yml",
      "contributor-card-bot.yml",
    ];

    for (const file of ignoredWorkflows) {
      const parsed = YAML.parse(
        readFileSync(path.join(repoRoot, ".github/workflows", file), "utf8"),
      ) as { on?: { pull_request_target?: { "branches-ignore"?: string[] } } };
      expect(parsed.on?.pull_request_target?.["branches-ignore"], file).toEqual([
        "next",
        "release/v1.*",
      ]);
    }

    const directGuard = YAML.parse(
      readFileSync(
        path.join(repoRoot, ".github/workflows/release-branch-direct-pr-guard.yml"),
        "utf8",
      ),
    ) as { on?: { pull_request_target?: { branches?: string[] } } };
    expect(directGuard.on?.pull_request_target?.branches).toEqual(["release/v0.*"]);
  });
});
