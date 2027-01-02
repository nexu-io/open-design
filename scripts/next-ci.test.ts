import { toolPath } from "./ci-env.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";

const workflow = readFileSync(join(import.meta.dirname, "../.github/workflows/next-ci.yml"), "utf8");

function step(name: string) {
  const body = workflow.split(`      - name: ${name}\n`)[1]?.split("        run: |\n")[1];
  assert.ok(body, name);
  const lines = body.split("\n");
  const end = lines.findIndex(line => line && !line.startsWith("          "));
  return lines.slice(0, end < 0 ? undefined : end).map(line => line.slice(10)).join("\n");
}

function bash(script: string, cwd: string, env: Record<string, string>) {
  return spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
    cwd, encoding: "utf8", env: { PATH: toolPath(), ...env },
  });
}

function scope(change: (write: (file: string) => void, cwd: string) => void, event = "pull_request", merge = true) {
  using temp = mkdtempDisposableSync(join(tmpdir(), "next-ci-"));
  const cwd = temp.path;
  const git = (...args: string[]) => {
    const run = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args],
      { cwd, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
  };
  const write = (file: string) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), file + "\n");
  };
  git("init", "-q", "-b", "next");
  write("apps/desktop/a.ts");
  git("add", "-A");
  git("commit", "-qm", "base");
  git("checkout", "-qb", "change");
  change(write, cwd);
  git("add", "-A");
  git("commit", "-qm", "change", "--allow-empty");
  if (merge) {
    git("checkout", "-q", "next");
    git("merge", "-q", "--no-ff", "-m", "merge", "change");
  }
  const run = bash(step("Compare with the PR base"), cwd, { GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: join(cwd, ".git/output") });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

it("skips desktop checks only for a pull request that changes nothing outside products/", () => {
  assert.equal(scope(write => write("products/cloud/a b/图.ts")), "products_only=true");
  assert.equal(scope(write => { write("products/cloud/a.ts"); write("README.md"); }), "products_only=false");
  for (const file of ["apps/desktop/b.ts", "products", "products-old/a.ts", "apps/products/a.ts"]) {
    assert.equal(scope(write => write(file)), "products_only=false", file);
  }
  assert.equal(scope((_, cwd) => {
    mkdirSync(join(cwd, "products"));
    renameSync(join(cwd, "apps/desktop/a.ts"), join(cwd, "products/a.ts"));
  }), "products_only=false", "moved out of the desktop tree");
  assert.equal(scope(() => {}), "products_only=false", "empty change");
  assert.equal(scope(write => write("products/a.ts"), "push"), "products_only=false", "push");
  assert.equal(scope(write => write("products/a.ts"), "pull_request", false), "products_only=false", "not a merge commit");
});

it("passes next-gate only for successful desktop checks or a proven product-only skip", () => {
  const gate = step("Fail-closed aggregate gate");
  const results = ["success", "failure", "cancelled", "skipped"];
  const passed: string[] = [];
  for (const CHANGES of results) for (const PRODUCTS_ONLY of ["true", "false", ""]) for (const VERIFY of results) {
    if (bash(gate, tmpdir(), { CHANGES, PRODUCTS_ONLY, VERIFY }).status === 0) passed.push([CHANGES, PRODUCTS_ONLY, VERIFY].join("/"));
  }
  assert.deepEqual(passed, ["success/true/skipped", "success/false/success"]);
});

const cloudCi = readFileSync(join(import.meta.dirname, "../.github/workflows/opengame-checks.yml"), "utf8");

it("runs the Super Agent workspace file tests in the root cloud workflow", () => {
  assert.match(cloudCi, /^ +run: node --test tests\/super-agent-workspace-files\.test\.ts$/m);
});

it("wires cloud design checks and odui-lint into opengame-checks", () => {
  assert.match(cloudCi, /\n  design:\n/);
  assert.match(cloudCi, /npm run design:check/);
  assert.match(cloudCi, /node --test tests\/ui-metrics\.test\.ts/);
  assert.match(cloudCi, /npm run design:lint -- --base "\$BASE_SHA" --head HEAD --github-annotations[\s\S]*file=products\\\/cloud\\\//);
  assert.match(cloudCi, /npm --prefix packages\/opentv-studio run lint:ui -- --base "\$BASE_SHA" --head HEAD --github-annotations[\s\S]*file=products\\\/cloud\\\/packages\\\/opentv-studio\\\//);
  assert.match(cloudCi, /npm --prefix packages\/workflow-apps-web run lint:ui -- --base "\$BASE_SHA" --head HEAD --github-annotations[\s\S]*file=products\\\/cloud\\\/packages\\\/workflow-apps-web\\\//);
});
