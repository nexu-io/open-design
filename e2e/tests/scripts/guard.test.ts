import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, test, vi } from "vitest";

import { checkRootPackageManagerLockfiles, checkToolsLayout, isScriptTestFile } from "../../../scripts/guard.ts";

const execFileAsync = promisify(execFile);
const temporaryDirectories: string[] = [];

async function temporaryRepository(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "open-design-guard-"));
  temporaryDirectories.push(directory);
  return directory;
}

describe("scripts test-free boundary", () => {
  test.each(["scripts/example.test.ts", "scripts/example.test.mts"])("recognizes %s as a test file", (file) => {
    expect(isScriptTestFile(file)).toBe(true);
  });

  test("does not classify a non-test filename as a test file", () => {
    expect(isScriptTestFile("scripts/example.ts")).toBe(false);
  });
});

describe("root package-manager lockfile boundary", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(
      temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
    );
  });

  test("accepts a repository without a Bun lockfile", async () => {
    const repository = await temporaryRepository();
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    await expect(checkRootPackageManagerLockfiles(repository)).resolves.toBe(true);
  });

  test("rejects a root bun.lock", async () => {
    const repository = await temporaryRepository();
    await writeFile(path.join(repository, "bun.lock"), "");
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(checkRootPackageManagerLockfiles(repository)).resolves.toBe(false);
  });
});

describe("tools layout boundary", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(
      temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
    );
  });

  /** A committed tools/ tree that satisfies the allowlist. */
  async function toolsRepository(): Promise<string> {
    const repository = await temporaryRepository();
    const toolsRoot = path.join(repository, "tools");
    await mkdir(toolsRoot, { recursive: true });
    await writeFile(path.join(toolsRoot, "AGENTS.md"), "", "utf8");
    for (const name of ["dev", "pack", "release", "serve"]) {
      await mkdir(path.join(toolsRoot, name), { recursive: true });
      await writeFile(path.join(toolsRoot, name, "package.json"), "{}", "utf8");
    }
    await execFileAsync("git", ["init", "-q"], { cwd: repository });
    await execFileAsync("git", ["add", "-A"], { cwd: repository });
    return repository;
  }

  test("skips an untracked leftover directory and names it", async () => {
    const repository = await toolsRepository();
    // An ignored build tree outlives the upstream removal of its package.
    await mkdir(path.join(repository, "tools", "pr", "dist"), { recursive: true });
    await writeFile(path.join(repository, "tools", "pr", "dist", "index.js"), "", "utf8");
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await expect(checkToolsLayout(repository)).resolves.toBe(true);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("Skipped untracked leftover directories: tools/pr/."),
    );
  });

  test("still rejects a tracked directory outside the allowlist", async () => {
    const repository = await toolsRepository();
    await mkdir(path.join(repository, "tools", "pr"));
    await writeFile(path.join(repository, "tools", "pr", "package.json"), "{}", "utf8");
    await execFileAsync("git", ["add", "-A"], { cwd: repository });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(checkToolsLayout(repository)).resolves.toBe(false);
    expect(error).toHaveBeenCalledWith(
      "- tools/pr/ -> tools/ top-level entries are allowlisted; expected only AGENTS.md, dev/, pack/, release/, and serve/",
    );
  });
});
