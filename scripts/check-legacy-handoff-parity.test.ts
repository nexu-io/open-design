import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { verifyLegacyHandoffParity } from "./check-legacy-handoff-parity.ts";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const REAL_CONTRACT_BYTES = readFileSync(join(REPO_ROOT, "contracts/legacy-handoff-v1.json"));

function git(cwd: string, args: readonly string[]): void {
  execFileSync("git", args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
    stdio: "ignore",
  });
}

function writeFileDeep(root: string, relPath: string, content: string | Buffer): void {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function seedMainBootstrapSources(repoDir: string): void {
  writeFileDeep(
    repoDir,
    "tools/pack/src/win/constants.ts",
    'export const PRODUCT_NAME = "Open Design";\n',
  );
  writeFileDeep(
    repoDir,
    "tools/pack/src/win/identity.ts",
    'appPathsKey: `Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\App Paths\\\\${displayName}.exe`,\nexeName: `${PRODUCT_NAME}.exe`,\n',
  );
  writeFileDeep(
    repoDir,
    "tools/pack/src/win/custom-installer.ts",
    'InstallDir "$LOCALAPPDATA\\\\Programs\\\\${productName}"\nInstallDirRegKey HKCU "${registryKey}" "InstallLocation"\n',
  );
  writeFileDeep(
    repoDir,
    "tools/pack/src/mac/identity.ts",
    'appId: "io.open-design.desktop"\nconst publicAppBundleName = `${channelIdentity.productName}.app`;\n',
  );
  writeFileDeep(
    repoDir,
    "packages/release/src/index.ts",
    'appId: "io.open-design.desktop",\nwin: "win",\nreturn `release-${channel}-${suffix}`;\n',
  );
  writeFileDeep(
    repoDir,
    "packages/sidecar-proto/src/index.ts",
    'export const OPEN_DESIGN_PRODUCT_NAME = "Open Design";\nreturn `Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Uninstall\\\\${OPEN_DESIGN_PRODUCT_NAME}-${namespaceToken}`;\n',
  );
}

describe("scripts/check-legacy-handoff-parity", () => {
  it("passes on exact byte/SHA-256 match and fails on mismatch, missing peer file, or unresolvable peer ref", () => {
    const repoDir = mkdtempSync(join(tmpdir(), "od-parity-test-"));
    try {
      git(repoDir, ["init", "-b", "main"]);
      writeFileDeep(repoDir, "contracts/legacy-handoff-v1.json", REAL_CONTRACT_BYTES);
      git(repoDir, ["add", "-A"]);
      git(repoDir, ["commit", "-m", "main: add handoff contract"]);

      // 1. Exact SHA-256 match -> PASS
      const exactMatch = verifyLegacyHandoffParity({
        cwd: repoDir,
        peerRef: "main",
        contractPath: "contracts/legacy-handoff-v1.json",
        allowBootstrapSourceVerify: false,
      });
      assert.equal(exactMatch.ok, true);
      assert.equal(exactMatch.mode, "sha256-parity");
      assert.equal(exactMatch.localSha256, exactMatch.peerSha256);

      // 2. Mismatched SHA-256 -> FAIL
      writeFileDeep(
        repoDir,
        "contracts/legacy-handoff-v1.json",
        `${REAL_CONTRACT_BYTES.toString("utf8")}\n`,
      );
      const mismatch = verifyLegacyHandoffParity({
        cwd: repoDir,
        peerRef: "main",
        contractPath: "contracts/legacy-handoff-v1.json",
        allowBootstrapSourceVerify: false,
      });
      assert.equal(mismatch.ok, false);
      assert.match(mismatch.error ?? "", /SHA-256 parity mismatch/);

      // 3. Unresolvable peer ref -> FAIL
      writeFileDeep(repoDir, "contracts/legacy-handoff-v1.json", REAL_CONTRACT_BYTES);
      const badRef = verifyLegacyHandoffParity({
        cwd: repoDir,
        peerRef: "refs/heads/does-not-exist",
        contractPath: "contracts/legacy-handoff-v1.json",
        allowBootstrapSourceVerify: false,
      });
      assert.equal(badRef.ok, false);
      assert.match(badRef.error ?? "", /Unable to resolve peer ref/);

      // 4. Peer branch missing contracts/legacy-handoff-v1.json under strict mode -> FAIL
      git(repoDir, ["checkout", "--orphan", "legacy-without-contract"]);
      git(repoDir, ["rm", "-rf", "."]);
      seedMainBootstrapSources(repoDir);
      git(repoDir, ["add", "-A"]);
      git(repoDir, ["commit", "-m", "legacy main before #10095"]);

      // Restore local contract in working tree without committing to legacy-without-contract
      writeFileDeep(repoDir, "contracts/legacy-handoff-v1.json", REAL_CONTRACT_BYTES);

      const missingPeerStrict = verifyLegacyHandoffParity({
        cwd: repoDir,
        peerRef: "legacy-without-contract",
        contractPath: "contracts/legacy-handoff-v1.json",
        allowBootstrapSourceVerify: false,
      });
      assert.equal(missingPeerStrict.ok, false);
      assert.match(missingPeerStrict.error ?? "", /missing 'contracts\/legacy-handoff-v1\.json'/);

      // 5a. Bootstrap source-of-truth verification against matching main sources -> PASS
      const bootstrapPass = verifyLegacyHandoffParity({
        cwd: repoDir,
        peerRef: "legacy-without-contract",
        contractPath: "contracts/legacy-handoff-v1.json",
        allowBootstrapSourceVerify: true,
      });
      assert.equal(bootstrapPass.ok, true);
      assert.equal(bootstrapPass.mode, "bootstrap-source-verify");
      assert.equal(bootstrapPass.checkedConstants?.length, 8);

      // 5b. Bootstrap source-of-truth verification against mismatched constant -> FAIL
      const tampered = JSON.parse(REAL_CONTRACT_BYTES.toString("utf8")) as {
        windows: { uninstallRegistryKey: string };
      };
      tampered.windows.uninstallRegistryKey =
        "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\WRONG-KEY";
      writeFileDeep(
        repoDir,
        "contracts/legacy-handoff-v1.json",
        JSON.stringify(tampered, null, 2),
      );
      const bootstrapMismatch = verifyLegacyHandoffParity({
        cwd: repoDir,
        peerRef: "legacy-without-contract",
        contractPath: "contracts/legacy-handoff-v1.json",
        allowBootstrapSourceVerify: true,
      });
      assert.equal(bootstrapMismatch.ok, false);
      assert.match(bootstrapMismatch.error ?? "", /windows\.uninstallRegistryKey/);
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
    }
  });
});
