import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import { uiP0CiMatrix, visualCiMatrix } from "../../lib/playwright/suites.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const script = path.join(repoRoot, ".github/scripts/scopes.py");

type Plan = {
  scopes: Record<string, boolean | string>;
  enabled: Record<string, boolean>;
  matrices: { ui_p0: unknown[]; visual: unknown[] };
  trace: {
    escalations: unknown[];
    ruleHits: Record<string, number>;
    uiP0Shadow: { mode: string; matrix: Array<{ name: string }> };
  };
};

function plan(context: "pr" | "merge-queue" | "full", files: string[] = []): Plan {
  return JSON.parse(execFileSync("python3", [script, "plan", "--context", context, "--files", ...files], {
    cwd: repoRoot,
    encoding: "utf8",
  })) as Plan;
}

describe("workflow scope planner", () => {
  test("selects existing workloads only for explicitly scoped manual runs", () => {
    const temporaryRoot = mkdtempSync(path.join(tmpdir(), "scope-selection-"));
    try {
      const eventPath = path.join(temporaryRoot, "event.json");
      const planPath = path.join(temporaryRoot, "plan.json");
      writeFileSync(eventPath, JSON.stringify({ inputs: { ci_mode: "full" } }));
      const env = { ...process.env, GITHUB_EVENT_NAME: "workflow_dispatch",
        GITHUB_EVENT_PATH: eventPath, GITHUB_REPOSITORY: "example/repo",
        CI_WORKLOADS: "platform_build,platform_tests" };
      execFileSync("python3", [script, "github-output", "--output", planPath], { cwd: repoRoot, env });
      const result = JSON.parse(readFileSync(planPath, "utf8"));
      expect(Object.entries(result.enabled).filter(([, enabled]) => enabled).map(([id]) => id).sort())
        .toEqual(["platform_build", "platform_tests"]);
      expect(result.source).toBe("workflow_dispatch:selected");
      const invalid = spawnSync("python3", [script, "github-output"], {
        cwd: repoRoot, env: { ...env, CI_WORKLOADS: "typo" }, encoding: "utf8",
      });
      expect(invalid.status).toBe(2);
      expect(invalid.stderr).toContain("unknown workload");
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  test("keeps aggregate manual selections compatible with shard-level workload identities", () => {
    const temporaryRoot = mkdtempSync(path.join(tmpdir(), "scope-selection-alias-"));
    try {
      const eventPath = path.join(temporaryRoot, "event.json");
      const planPath = path.join(temporaryRoot, "plan.json");
      writeFileSync(eventPath, JSON.stringify({ inputs: { ci_mode: "full" } }));
      const env = { ...process.env, GITHUB_EVENT_NAME: "workflow_dispatch",
        GITHUB_EVENT_PATH: eventPath, GITHUB_REPOSITORY: "example/repo",
        CI_WORKLOADS: "daemon_unit_tests,ui_p0,web_workspace_tests" };
      execFileSync("python3", [script, "github-output", "--output", planPath], { cwd: repoRoot, env });
      const result = JSON.parse(readFileSync(planPath, "utf8"));
      expect(Object.entries(result.enabled).filter(([, enabled]) => enabled).map(([id]) => id).sort())
        .toEqual([
          "daemon_unit_1", "daemon_unit_2", "daemon_unit_3", "daemon_unit_4",
          "ui_p0_entry_settings", "ui_p0_project_collab", "ui_p0_project_runtime",
          "ui_p0_project_workspace", "ui_p0_project_workspace_editor", "ui_p0_workspace_restoration",
          "web_workspace_1", "web_workspace_2",
        ]);
      expect(result.selection).toEqual(["daemon_unit_tests", "ui_p0", "web_workspace_tests"]);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });
  test("keeps the JSON matrices aligned with the business-owned suite topology", () => {
    expect(plan("full").matrices).toEqual({ ui_p0: uiP0CiMatrix, visual: visualCiMatrix });
  });

  test("owns configuration validation without a downstream guard registry", () => {
    expect(execFileSync("python3", [script, "validate"], { cwd: repoRoot, encoding: "utf8" }))
      .toContain("scope configuration is valid");

    const temporaryRoot = mkdtempSync(path.join(tmpdir(), "scope-contract-"));
    try {
      const config = JSON.parse(readFileSync(path.join(repoRoot, ".github/config/scopes.json"), "utf8")) as {
        matrices: { ui_p0: Array<{ name: string; shard: string }> };
      };
      config.matrices.ui_p0.push({ ...config.matrices.ui_p0[0]! });
      const configPath = path.join(temporaryRoot, "scopes.json");
      writeFileSync(configPath, JSON.stringify(config));
      const failed = spawnSync("python3", [script, "--config", configPath, "validate"], {
        cwd: repoRoot,
        encoding: "utf8",
      });
      expect(failed.status).toBe(2);
      expect(failed.stderr).toContain("scopes.matrices.ui_p0 contains duplicate names");
    } finally {
      rmSync(temporaryRoot, { force: true, recursive: true });
    }
  });

  test("routes representative PR changes without importing the workspace", () => {
    expect(plan("pr", ["apps/web/src/App.tsx"])).toMatchObject({
      scopes: { web_tests_required: true, ui_p0_validation_required: true, visual_validation_required: true },
      enabled: { web_workspace_1: true, web_workspace_2: true, e2e_vitest: true, ui_p0_entry_settings: true, playwright_visual: true },
    });
    expect(plan("pr", ["apps/desktop/src/main.ts"])).toMatchObject({
      scopes: { tools_dev_tests_required: true, tools_pack_tests_required: true },
      enabled: { windows_tools_pack_payload_tests: false, ui_p0_entry_settings: false, playwright_critical: false },
    });
    expect(plan("pr", ["tools/pack/src/win/payload.ts"])).toMatchObject({
      scopes: { tools_pack_tests_required: true, windows_tools_pack_payload_tests_required: true },
      enabled: { windows_tools_pack_payload_tests: true, ui_p0_entry_settings: false, playwright_critical: false },
    });
    expect(plan("pr", ["tools/pack/src/launcher/layout.ts"])).toMatchObject({
      scopes: { tools_pack_tests_required: true, windows_tools_pack_payload_tests_required: true },
      enabled: { windows_tools_pack_payload_tests: true },
    });
    expect(plan("pr", ["tools/pack/src/mac/payload.ts"])).toMatchObject({
      scopes: { tools_pack_tests_required: true, windows_tools_pack_payload_tests_required: false },
      enabled: { windows_tools_pack_payload_tests: false },
    });
    expect(plan("pr", ["tools/pack/src/future-root-helper.ts"])).toMatchObject({
      scopes: { tools_pack_tests_required: true, windows_tools_pack_payload_tests_required: true },
      enabled: { windows_tools_pack_payload_tests: true },
      trace: { ruleHits: { "tools-pack-root-source-fallback": 1 } },
    });
    expect(plan("pr", ["packages/launcher-proto/src/index.ts"])).toMatchObject({
      scopes: { windows_tools_pack_payload_tests_required: true },
      enabled: { windows_tools_pack_payload_tests: true },
    });
    expect(plan("pr", ["pnpm-lock.yaml"])).toMatchObject({
      scopes: { windows_tools_pack_payload_tests_required: true },
      enabled: { windows_tools_pack_payload_tests: true },
    });
    expect(plan("pr", ["docs/spec.md"])).toMatchObject({
      scopes: { workspace_validation_required: false },
      enabled: { preflight: true, workspace_unit_tests: true, ui_p0_entry_settings: false },
    });
  });

  test("routes canonical DSH installer sources to E2E Vitest", () => {
    expect(plan("pr", ["tools/release/resources/dsh-bootstrap/install-dsh.sh"])).toMatchObject({
      scopes: { web_tests_required: true },
      enabled: { e2e_vitest: true },
    });
    expect(plan("pr", ["tools/release/resources/dsh-bootstrap/install-dsh.ps1"])).toMatchObject({
      scopes: { web_tests_required: true },
      enabled: { e2e_vitest: true },
    });
  });

  test("runs planner contract tests for CI control-plane changes", () => {
    const controlPlaneFiles = [
      ".github/config/scopes.json",
      ".github/config/convergence.json",
      ".github/config/runners.json",
      ".github/scripts/scopes.py",
      ".github/scripts/convergence.py",
      ".github/scripts/runners.py",
      ".github/scripts/handoff.py",
      ".github/scripts/template.py",
      ".github/templates/merge-queue/ci-failure.md",
      ".github/scripts/lib/config.py",
      ".github/scripts/lib/github.py",
      ".github/scripts/lib/r2.py",
      ".github/workflows/convergence.atom.yml",
    ];
    for (const file of controlPlaneFiles) {
      expect(plan("pr", [file]), file).toMatchObject({
        scopes: { web_tests_required: true, workspace_validation_required: true },
        enabled: { e2e_vitest: true, workspace_unit_tests: true },
        trace: { escalations: [] },
      });
    }
  });

  test("keeps Terminal exact sources on the independent release validation line", () => {
    for (const file of [
      "apps/closure/src/index.ts",
      "packages/standalone/src/store.ts",
      "shells/terminal/src/cli.ts",
      ".github/scripts/pack.py",
      ".github/scripts/release.py",
      ".github/workflows/convergence-exact.atom.yml",
      ".github/workflows/release-exact.yml",
    ]) {
      const prPlan = plan("pr", [file]);
      expect(prPlan, file).toMatchObject({
        scopes: { workspace_validation_required: false },
        enabled: { workspace_unit_tests: true },
        trace: { escalations: [] },
      });
      expect(prPlan.enabled, file).not.toHaveProperty("terminal_scene");

      expect(plan("merge-queue", [file]), file).toMatchObject({
        scopes: { workspace_validation_required: false },
        enabled: { workspace_unit_tests: false },
        trace: { escalations: [] },
      });
    }
  });

  test("directly owns promoted merge-queue routing", () => {
    expect(plan("merge-queue", ["docs/spec.md"])).toMatchObject({
      enabled: { preflight: true, workspace_unit_tests: false, e2e_vitest: false },
      trace: { escalations: [] },
    });
    expect(plan("merge-queue", ["apps/daemon/src/server.ts"])).toMatchObject({
      enabled: {
        daemon_unit_1: true, daemon_unit_2: true, daemon_unit_3: true, daemon_unit_4: true,
        e2e_vitest: true, ui_p0_entry_settings: true, web_workspace_1: false, web_workspace_2: false,
      },
      trace: { escalations: [] },
    });
    expect(plan("merge-queue", ["apps/desktop/src/main.ts"])).toMatchObject({
      enabled: { windows_tools_pack_payload_tests: false, workspace_unit_tests: true, e2e_vitest: false },
      trace: { escalations: [] },
    });
    expect(plan("merge-queue", ["tools/pack/src/win/custom-installer.ts"])).toMatchObject({
      enabled: { windows_tools_pack_payload_tests: true, workspace_unit_tests: true, e2e_vitest: false },
      trace: { escalations: [] },
    });
    const medium = plan("merge-queue", ["apps/web/src/App.tsx"]);
    expect(medium.trace.escalations).toHaveLength(1);
    expect(Object.values(medium.scopes).filter((value) => typeof value === "boolean")).not.toContain(false);

    const unknown = plan("merge-queue", ["some-new-root/file.ts"]);
    expect(unknown).toMatchObject({ enabled: { windows_tools_pack_payload_tests: true } });
    expect(unknown.trace.escalations).toHaveLength(1);
  });

  test("keeps the Windows payload workload in forced-full plans", () => {
    expect(plan("full")).toMatchObject({ enabled: { windows_tools_pack_payload_tests: true } });
  });

  test("preserves the four-domain runtime-definition shadow candidate", () => {
    const candidate = plan("pr", ["apps/daemon/src/runtimes/defs/codex.ts"]);
    expect(candidate.trace.uiP0Shadow.mode).toBe("candidate");
    expect(candidate.trace.uiP0Shadow.matrix.map((entry) => entry.name)).toEqual([
      "entry-settings", "project-workspace", "project-collab", "project-runtime",
    ]);
    expect(plan("pr", ["apps/daemon/src/server.ts"]).trace.uiP0Shadow.mode).toBe("full-fallback");
  });

  test("falls back to git diff when pull_request gh api fails on rate limit", () => {
    const temporaryRoot = mkdtempSync(path.join(tmpdir(), "scope-pr-git-fallback-"));
    try {
      const repoDir = path.join(temporaryRoot, "repo");
      const eventPath = path.join(temporaryRoot, "event.json");
      const planPath = path.join(temporaryRoot, "plan.json");
      const fakeGhPath = path.join(temporaryRoot, "fake-gh.mjs");
      mkdirSync(path.join(repoDir, "tools/pack/src/win"), { recursive: true });
      mkdirSync(path.join(repoDir, "tools/pack/src/mac"), { recursive: true });
      mkdirSync(path.join(repoDir, "docs"), { recursive: true });

      const git = (args: string[]): string =>
        execFileSync("git", args, { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

      git(["init"]);
      git(["config", "user.email", "ci@example.com"]);
      git(["config", "user.name", "CI Test"]);

      writeFileSync(
        path.join(repoDir, "tools/pack/src/win/old-payload.ts"),
        Array.from({ length: 12 }, (_, idx) => `export const line${idx} = ${idx};`).join("\n") + "\n",
      );
      writeFileSync(path.join(repoDir, "docs/notes.md"), "# Notes\n");
      git(["add", "."]);
      git(["commit", "-m", "base"]);
      const baseSha = git(["rev-parse", "HEAD"]);

      git(["mv", "tools/pack/src/win/old-payload.ts", "tools/pack/src/mac/new-payload.ts"]);
      writeFileSync(path.join(repoDir, "docs/notes.md"), "# Notes\nupdated\n");
      git(["add", "."]);
      git(["commit", "-m", "rename and modify"]);
      const headSha = git(["rev-parse", "HEAD"]);

      writeFileSync(
        fakeGhPath,
        'process.stderr.write("gh: API rate limit exceeded (HTTP 403)\\n");\nprocess.exit(1);\n',
      );
      writeFileSync(
        eventPath,
        JSON.stringify({
          pull_request: {
            number: 42,
            base: { sha: baseSha },
            head: { sha: headSha },
          },
        }),
      );

      const env: NodeJS.ProcessEnv = {
        ...process.env,
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: "example/repo",
        OPEN_DESIGN_GH_NODE_SCRIPT: fakeGhPath,
      };
      delete env.CI_WORKLOADS;
      delete env.GITHUB_OUTPUT;
      delete env.GITHUB_STEP_SUMMARY;

      const result = spawnSync("python3", [script, "github-output", "--output", planPath], {
        cwd: repoDir,
        env,
        encoding: "utf8",
      });
      expect(result.status, result.stderr).toBe(0);
      expect(result.stderr).toContain("::warning::pull_request API resolution failed; using git diff fallback:");

      const generated = JSON.parse(readFileSync(planPath, "utf8")) as Plan & {
        source: string;
        trace: Plan["trace"] & { filesResolved: boolean; fileCount: number };
      };
      expect(generated.source).toBe("pull_request:git-diff");
      expect(generated.trace.filesResolved).toBe(true);
      expect(generated.trace.fileCount).toBe(3);
      expect(generated.scopes).toMatchObject({
        tools_pack_tests_required: true,
        windows_tools_pack_payload_tests_required: true,
        web_tests_required: false,
        ui_p0_validation_required: false,
      });
      expect(generated.enabled).toMatchObject({
        windows_tools_pack_payload_tests: true,
        web_workspace_1: false,
        ui_p0_entry_settings: false,
        playwright_visual: false,
      });
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  test("falls back to HEAD^1..HEAD git diff for local 2-parent merge commits when gh api fails", () => {
    const temporaryRoot = mkdtempSync(path.join(tmpdir(), "scope-pr-merge-fallback-"));
    try {
      const repoDir = path.join(temporaryRoot, "repo");
      const eventPath = path.join(temporaryRoot, "event.json");
      const planPath = path.join(temporaryRoot, "plan.json");
      const fakeGhPath = path.join(temporaryRoot, "fake-gh.mjs");
      mkdirSync(path.join(repoDir, "docs"), { recursive: true });
      mkdirSync(path.join(repoDir, "apps/web/src"), { recursive: true });

      const git = (args: string[]): string =>
        execFileSync("git", args, { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

      git(["init"]);
      git(["config", "user.email", "ci@example.com"]);
      git(["config", "user.name", "CI Test"]);

      writeFileSync(path.join(repoDir, "docs/spec.md"), "base\n");
      git(["add", "."]);
      git(["commit", "-m", "base"]);
      const baseBranch = git(["rev-parse", "--abbrev-ref", "HEAD"]);

      git(["checkout", "-b", "pr-branch"]);
      writeFileSync(path.join(repoDir, "docs/spec.md"), "pr change\n");
      git(["add", "."]);
      git(["commit", "-m", "pr commit"]);

      git(["checkout", baseBranch]);
      writeFileSync(path.join(repoDir, "apps/web/src/App.tsx"), "export const x = 1;\n");
      git(["add", "."]);
      git(["commit", "-m", "unrelated base commit"]);

      git(["merge", "--no-ff", "pr-branch", "-m", "merge pr"]);

      writeFileSync(
        fakeGhPath,
        'process.stderr.write("gh: API rate limit exceeded (HTTP 403)\\n");\nprocess.exit(1);\n',
      );
      writeFileSync(
        eventPath,
        JSON.stringify({
          pull_request: {
            number: 43,
            base: { sha: "0000000000000000000000000000000000000001" },
            head: { sha: "0000000000000000000000000000000000000002" },
          },
        }),
      );

      const env: NodeJS.ProcessEnv = {
        ...process.env,
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: "example/repo",
        OPEN_DESIGN_GH_NODE_SCRIPT: fakeGhPath,
      };
      delete env.CI_WORKLOADS;
      delete env.GITHUB_OUTPUT;
      delete env.GITHUB_STEP_SUMMARY;

      const result = spawnSync("python3", [script, "github-output", "--output", planPath], {
        cwd: repoDir,
        env,
        encoding: "utf8",
      });
      expect(result.status, result.stderr).toBe(0);

      const generated = JSON.parse(readFileSync(planPath, "utf8")) as Plan & {
        source: string;
        trace: Plan["trace"] & { filesResolved: boolean; fileCount: number };
      };
      expect(generated.source).toBe("pull_request:git-diff");
      expect(generated.trace.filesResolved).toBe(true);
      expect(generated.trace.fileCount).toBe(1);
      expect(generated.scopes).toMatchObject({
        workspace_validation_required: false,
        web_tests_required: false,
      });
      expect(generated.enabled).toMatchObject({
        ui_p0_entry_settings: false,
        web_workspace_1: false,
      });
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  test("falls back to full plan when pull_request gh api fails and git commits are unavailable", () => {
    const temporaryRoot = mkdtempSync(path.join(tmpdir(), "scope-pr-full-fallback-"));
    try {
      const repoDir = path.join(temporaryRoot, "repo");
      const eventPath = path.join(temporaryRoot, "event.json");
      const planPath = path.join(temporaryRoot, "plan.json");
      const fakeGhPath = path.join(temporaryRoot, "fake-gh.mjs");
      mkdirSync(repoDir, { recursive: true });

      const git = (args: string[]): string =>
        execFileSync("git", args, { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

      git(["init"]);
      git(["config", "user.email", "ci@example.com"]);
      git(["config", "user.name", "CI Test"]);
      writeFileSync(path.join(repoDir, "README.md"), "# Test\n");
      git(["add", "."]);
      git(["commit", "-m", "initial"]);

      writeFileSync(
        fakeGhPath,
        'process.stderr.write("gh: API rate limit exceeded (HTTP 403)\\n");\nprocess.exit(1);\n',
      );
      writeFileSync(
        eventPath,
        JSON.stringify({
          pull_request: {
            number: 44,
            base: { sha: "0000000000000000000000000000000000000001" },
            head: { sha: "0000000000000000000000000000000000000002" },
          },
        }),
      );

      const env: NodeJS.ProcessEnv = {
        ...process.env,
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: "example/repo",
        OPEN_DESIGN_GH_NODE_SCRIPT: fakeGhPath,
      };
      delete env.CI_WORKLOADS;
      delete env.GITHUB_OUTPUT;
      delete env.GITHUB_STEP_SUMMARY;

      const result = spawnSync("python3", [script, "github-output", "--output", planPath], {
        cwd: repoDir,
        env,
        encoding: "utf8",
      });
      expect(result.status, result.stderr).toBe(0);
      expect(result.stderr).toContain("::warning::pull_request API resolution failed; using full plan:");

      const generated = JSON.parse(readFileSync(planPath, "utf8")) as Plan & {
        source: string;
        trace: Plan["trace"] & { threshold: string; filesResolved: boolean; fileCount: number };
      };
      expect(generated.source).toBe("pull_request:resolution-error");
      expect(generated.trace.filesResolved).toBe(false);
      expect(generated.trace.fileCount).toBe(0);
      expect(generated.trace.threshold).toBe("none");
      expect(Object.values(generated.scopes).filter((value) => typeof value === "boolean")).not.toContain(false);
      expect(generated.enabled).toMatchObject({
        platform_build: true,
        platform_tests: true,
        static_gate: true,
        preflight: true,
        workspace_unit_tests: true,
        daemon_unit_1: true,
        windows_tools_pack_payload_tests: true,
        web_workspace_1: true,
        e2e_vitest: true,
        ui_p0_entry_settings: true,
        playwright_visual: true,
      });
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  test("preserves pull_request source when gh api succeeds", () => {
    const temporaryRoot = mkdtempSync(path.join(tmpdir(), "scope-pr-api-ok-"));
    try {
      const eventPath = path.join(temporaryRoot, "event.json");
      const planPath = path.join(temporaryRoot, "plan.json");
      const fakeGhPath = path.join(temporaryRoot, "fake-gh.mjs");

      writeFileSync(fakeGhPath, 'process.stdout.write("docs/spec.md\\n");\n');
      writeFileSync(
        eventPath,
        JSON.stringify({
          pull_request: {
            number: 45,
            base: { sha: "0000000000000000000000000000000000000001" },
            head: { sha: "0000000000000000000000000000000000000002" },
          },
        }),
      );

      const env: NodeJS.ProcessEnv = {
        ...process.env,
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: "example/repo",
        OPEN_DESIGN_GH_NODE_SCRIPT: fakeGhPath,
      };
      delete env.CI_WORKLOADS;
      delete env.GITHUB_OUTPUT;
      delete env.GITHUB_STEP_SUMMARY;

      const result = spawnSync("python3", [script, "github-output", "--output", planPath], {
        cwd: repoRoot,
        env,
        encoding: "utf8",
      });
      expect(result.status, result.stderr).toBe(0);

      const generated = JSON.parse(readFileSync(planPath, "utf8")) as Plan & {
        source: string;
        trace: Plan["trace"] & { filesResolved: boolean; fileCount: number };
      };
      expect(generated.source).toBe("pull_request");
      expect(generated.trace.filesResolved).toBe(true);
      expect(generated.trace.fileCount).toBe(1);
      expect(generated.scopes).toMatchObject({ workspace_validation_required: false });
      expect(generated.enabled).toMatchObject({ ui_p0_entry_settings: false, workspace_unit_tests: true });
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  test("configuration remains a Linux workflow-control contract", () => {
    const workflow = readFileSync(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8");
    expect(workflow).toContain("python3 .github/scripts/scopes.py github-output");
    expect(workflow).not.toContain("scripts/scopes.ts");
    expect(workflow).toContain("  ui_p0:\n    name: ${{ matrix.name }}");
    expect(workflow).not.toContain("name: UI P0 (${{ matrix.name }})");
    const windowsPayload = workflow.slice(
      workflow.indexOf("  windows_tools_pack_payload_tests:"),
      workflow.indexOf("  web_workspace_tests:"),
    );
    expect(windowsPayload).not.toMatch(/\.github\/scripts\/(?:scopes|convergence|runners)\.py/);
    expect(workflow).not.toContain("  terminal_scene:");
  });
});
