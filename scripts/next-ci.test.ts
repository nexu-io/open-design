import { toolPath } from "./ci-env.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";

const workflow = readFileSync(join(import.meta.dirname, "../.github/workflows/next-ci.yml"), "utf8");
const cloudWorkflow = readFileSync(join(import.meta.dirname, "../.github/workflows/opengame-checks.yml"), "utf8");

function stepFrom(source: string, name: string) {
  const body = source.split(new RegExp(`      - (?:&cloud-base\\n        )?name: ${name}\\n`))[1]?.split("        run: |\n")[1];
  assert.ok(body, name);
  const lines = body.split("\n");
  const end = lines.findIndex(line => line && !line.startsWith("          "));
  return lines.slice(0, end < 0 ? undefined : end).map(line => line.slice(10)).join("\n");
}

function step(name: string) {
  return stepFrom(workflow, name);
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

type Change = (write: (file: string) => void, cwd: string) => void;

function cloudScopeRun(commits: Change[], event = "pull_request", merge = true, before?: string) {
  using temp = mkdtempDisposableSync(join(tmpdir(), "cloud-ci-"));
  const cwd = temp.path;
  const git = (...args: string[]) => {
    const run = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args],
      { cwd, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  };
  const write = (file: string) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), file + "\n");
  };
  git("init", "-q", "-b", "next");
  write("apps/desktop/a.ts");
  write("products/cloud/keep.ts");
  git("add", "-A");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  const commit = (change: Change, index: number) => {
    change(write, cwd);
    git("add", "-A");
    git("commit", "-qm", `change ${index}`, "--allow-empty");
  };
  if (merge) {
    git("checkout", "-qb", "change");
    for (const [index, change] of commits.entries()) commit(change, index);
    git("checkout", "-q", "next");
    git("merge", "-q", "--no-ff", "-m", "merge", "change");
  } else {
    for (const [index, change] of commits.entries()) commit(change, index);
  }
  const run = bash(stepFrom(cloudWorkflow, "Compare with the comparison base"), cwd, {
    GITHUB_EVENT_NAME: event,
    GITHUB_OUTPUT: join(cwd, ".git/output"),
    ...(event === "push" ? { BEFORE_SHA: before ?? base } : {}),
  });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

function cloudScope(change: Change, event = "pull_request", merge = true) {
  return cloudScopeRun([change], event, merge);
}

it("skips cloud checks only for proven non-cloud changes and fails closed otherwise", () => {
  assert.equal(cloudScope(write => write("apps/desktop/b.ts")), "cloud_changed=false");
  for (const file of ["README.md", "products/cloud-old/a.ts", "apps/products/cloud/a.ts"]) {
    assert.equal(cloudScope(write => write(file)), "cloud_changed=false", file);
  }
  assert.equal(cloudScope(write => write("apps/desktop/b.ts"), "push", false), "cloud_changed=false", "desktop-only push");
  assert.equal(cloudScope(write => write("products/cloud/a b/图.ts")), "cloud_changed=true");
  assert.equal(cloudScope(write => write("products/cloud/a.ts"), "push", false), "cloud_changed=true", "cloud push");
  assert.equal(cloudScope(write => write(".github/workflows/opengame-checks.yml")), "cloud_changed=true");
  assert.equal(cloudScope((_, cwd) => {
    renameSync(join(cwd, "products/cloud/keep.ts"), join(cwd, "apps/desktop/moved.ts"));
  }), "cloud_changed=true", "moved out of products/cloud");
  assert.equal(cloudScope(() => {}), "cloud_changed=true", "empty change");
  assert.equal(cloudScope(write => write("apps/desktop/b.ts"), "pull_request", false), "cloud_changed=true", "not a merge commit");
  assert.equal(cloudScope(write => write("apps/desktop/b.ts"), "workflow_dispatch", false), "cloud_changed=true", "manual dispatch");
  assert.equal(cloudScope(write => write("apps/desktop/b.ts"), "merge_group", false), "cloud_changed=true", "merge group");
});

it("scopes push events by the full pushed range, not just the tip commit", () => {
  assert.equal(cloudScopeRun([
    write => write("products/cloud/a.ts"),
    write => write("apps/desktop/b.ts"),
  ], "push", false), "cloud_changed=true", "cloud change followed by a desktop-only commit");
  assert.equal(cloudScopeRun([
    write => write("apps/desktop/b.ts"),
    write => write("products/cloud/a.ts"),
    write => write("apps/desktop/c.ts"),
  ], "push", false), "cloud_changed=true", "cloud change in the middle of the push");
  assert.equal(cloudScopeRun([
    write => write("apps/desktop/b.ts"),
    write => write("apps/desktop/c.ts"),
  ], "push", false), "cloud_changed=false", "desktop-only multi-commit push");
  assert.equal(cloudScopeRun([write => write("apps/desktop/b.ts")], "push", false, "0".repeat(40)), "cloud_changed=true", "first push has no before sha");
  assert.equal(cloudScopeRun([write => write("apps/desktop/b.ts")], "push", false, "f".repeat(40)), "cloud_changed=true", "unknown before sha");
  assert.equal(cloudScopeRun([write => write("apps/desktop/b.ts")], "push", false, ""), "cloud_changed=true", "missing before sha");
});

it("resolves the cloud comparison base from the pre-push commit on push", () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "cloud-base-"));
  const cwd = temp.path;
  const git = (...args: string[]) => {
    const run = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args],
      { cwd, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  };
  mkdirSync(join(cwd, "products/cloud"), { recursive: true });
  writeFileSync(join(cwd, "products/cloud/keep.ts"), "keep\n");
  git("init", "-q", "-b", "next");
  git("add", "-A");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  mkdirSync(join(cwd, "apps/desktop"), { recursive: true });
  writeFileSync(join(cwd, "apps/desktop/b.ts"), "b\n");
  git("add", "-A");
  git("commit", "-qm", "tip");
  const resolve = (event: string, before: string) => {
    const envFile = join(cwd, `.git/env-${event}-${before.slice(0, 4) || "none"}`);
    const run = bash(stepFrom(cloudWorkflow, "Resolve cloud comparison base"), cwd, {
      GITHUB_EVENT_NAME: event, BEFORE_SHA: before, GITHUB_ENV: envFile, RUNNER_TEMP: cwd,
    });
    assert.equal(run.status, 0, run.stderr);
    return readFileSync(envFile, "utf8").trim();
  };
  assert.equal(resolve("push", base), `BASE_SHA=${base}`);
  assert.equal(resolve("pull_request", ""), `BASE_SHA=${base}`, "pull requests keep HEAD^1");
  assert.equal(resolve("push", "0".repeat(40)), `BASE_SHA=${base}`, "first push falls back to HEAD^1");
});

it("passes cloud-gate only for all-green cloud checks or a proven non-cloud skip", () => {
  const gate = stepFrom(cloudWorkflow, "Fail-closed aggregate gate");
  const jobs = ["POLICY", "DESIGN", "OPENTV", "WORKFLOW_APPS", "MIGRATIONS", "WINDOWS_SHIM"] as const;
  const all = (value: string) => Object.fromEntries(jobs.map(name => [name, value]));
  assert.equal(bash(gate, tmpdir(), { CHANGES: "success", CLOUD_CHANGED: "true", ...all("success") }).status, 0);
  assert.equal(bash(gate, tmpdir(), { CHANGES: "success", CLOUD_CHANGED: "false", ...all("skipped") }).status, 0);
  for (const job of jobs) {
    for (const bad of ["failure", "cancelled", "skipped"]) {
      assert.notEqual(
        bash(gate, tmpdir(), { CHANGES: "success", CLOUD_CHANGED: "true", ...all("success"), [job]: bad }).status,
        0,
        `${job}=${bad} with cloud_changed=true`,
      );
    }
    assert.notEqual(
      bash(gate, tmpdir(), { CHANGES: "success", CLOUD_CHANGED: "false", ...all("skipped"), [job]: "failure" }).status,
      0,
      `${job}=failure with cloud_changed=false`,
    );
  }
  assert.notEqual(bash(gate, tmpdir(), { CHANGES: "failure", CLOUD_CHANGED: "false", ...all("skipped") }).status, 0);
  assert.notEqual(bash(gate, tmpdir(), { CHANGES: "success", CLOUD_CHANGED: "", ...all("skipped") }).status, 0);
});

it("wires cloud design checks and unconditional odui-lint into opengame-checks without top-level paths", () => {
  assert.doesNotMatch(cloudWorkflow, /^\s+paths:/m, "top-level paths filter would stall required cloud-gate on desktop PRs");
  assert.match(cloudWorkflow, /\n  changes:\n/);
  assert.match(cloudWorkflow, /\n  design:\n/);
  assert.match(cloudWorkflow, /\n  cloud-gate:\n/);
  assert.match(cloudWorkflow, /npm run design:check/);
  assert.match(cloudWorkflow, /node --test tests\/ui-metrics\.test\.ts/);
  assert.doesNotMatch(cloudWorkflow, /if \[ "\$GITHUB_EVENT_NAME" = pull_request \]; then/, "push to next must also run odui-lint");
  assert.match(cloudWorkflow, /name: Fetch the push base commit[\s\S]*?git fetch --no-tags --depth=1 origin "\$BEFORE_SHA"/);
  assert.match(cloudWorkflow, /npm run design:lint -- --base "\$BASE_SHA" --head HEAD --github-annotations[\s\S]*file=products\\\/cloud\\\//);
  assert.match(cloudWorkflow, /npm --prefix packages\/opentv-studio run lint:ui -- --base "\$BASE_SHA" --head HEAD --github-annotations[\s\S]*file=products\\\/cloud\\\/packages\\\/opentv-studio\\\//);
  assert.match(cloudWorkflow, /npm --prefix packages\/workflow-apps-web run lint:ui -- --base "\$BASE_SHA" --head HEAD --github-annotations[\s\S]*file=products\\\/cloud\\\/packages\\\/workflow-apps-web\\\//);
});

it("runs every shell step of the sparse cloud change detection from the repository root", () => {
  const changesJob = cloudWorkflow.split("\n  changes:\n")[1]?.split("\n  policy:\n")[0];
  assert.ok(changesJob, "changes job");
  const steps = changesJob.split("      - ").slice(1);
  const shellSteps = steps.filter(step => /\n        run:/.test(step));
  assert.deepEqual(
    shellSteps.map(step => step.split("\n")[0]),
    ["name: Fetch the push base commit", "name: Compare with the comparison base"],
  );
  for (const step of shellSteps) {
    assert.match(step, /^        working-directory: \.\n/m, `${step.split("\n")[0]} must not inherit products/cloud`);
  }
});

it("fetches the pre-push commit inside the sparse cloud changes checkout", () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "cloud-sparse-"));
  const root = temp.path;
  const source = join(root, "source");
  const remote = join(root, "remote.git");
  const work = join(root, "work");
  const gitIn = (cwd: string, ...args: string[]) => {
    const run = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args],
      { cwd, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  };
  mkdirSync(join(source, "apps/desktop"), { recursive: true });
  mkdirSync(join(source, "products/cloud"), { recursive: true });
  writeFileSync(join(source, "apps/desktop/a.ts"), "a\n");
  writeFileSync(join(source, "products/cloud/keep.ts"), "keep\n");
  gitIn(source, "init", "-q", "-b", "next");
  gitIn(source, "add", "-A");
  gitIn(source, "commit", "-qm", "base");
  writeFileSync(join(source, "products/cloud/a.ts"), "a\n");
  gitIn(source, "add", "-A");
  gitIn(source, "commit", "-qm", "cloud change");
  writeFileSync(join(source, "apps/desktop/b.ts"), "b\n");
  gitIn(source, "add", "-A");
  gitIn(source, "commit", "-qm", "desktop tip");
  const before = gitIn(source, "rev-parse", "HEAD~2");
  gitIn(root, "clone", "-q", "--bare", source, remote);
  gitIn(remote, "config", "uploadpack.allowAnySHA1InWant", "true");
  gitIn(remote, "config", "uploadpack.allowFilter", "true");
  gitIn(root, "clone", "-q", "--depth=2", "--filter=blob:none", "--no-checkout", `file://${remote}`, work);
  gitIn(work, "sparse-checkout", "set", ".github");
  gitIn(work, "checkout", "-q", "next");
  assert.equal(existsSync(join(work, "products/cloud")), false, "checkout only contains .github");
  const fetch = bash(stepFrom(cloudWorkflow, "Fetch the push base commit"), work, { BEFORE_SHA: before });
  assert.equal(fetch.status, 0, fetch.stderr);
  const scope = bash(stepFrom(cloudWorkflow, "Compare with the comparison base"), work, {
    GITHUB_EVENT_NAME: "push", BEFORE_SHA: before, GITHUB_OUTPUT: join(root, "output"),
  });
  assert.equal(scope.status, 0, scope.stderr);
  assert.equal(scope.stdout.trim(), "cloud_changed=true", "cloud change followed by a desktop-only commit");
});

it("preserves every push run while cancelling superseded pull request runs", () => {
  assert.match(cloudWorkflow, /group: opengame-checks-\$\{\{ github\.event\.pull_request\.number \|\| github\.run_id \}\}/);
  assert.match(cloudWorkflow, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
});
