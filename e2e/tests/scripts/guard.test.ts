import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, test, vi } from "vitest";

import {
  checkCloudApiMigrations,
  checkRootPackageManagerLockfiles,
  isScriptTestFile,
} from "../../../scripts/guard.ts";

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

describe("cloud-api migration sequence guard", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(
      temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
    );
  });

  test("accepts unique four-digit snake_case SQL migrations", async () => {
    const repository = await temporaryRepository();
    const migrations = path.join(repository, "apps", "cloud-api", "migrations");
    await mkdir(migrations, { recursive: true });
    await writeFile(path.join(migrations, "0001_init.sql"), "SELECT 1;\n");
    await writeFile(path.join(migrations, "0002_auth_sessions.sql"), "SELECT 2;\n");
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    await expect(checkCloudApiMigrations(repository)).resolves.toBe(true);
  });

  test("rejects duplicate numeric migration prefixes", async () => {
    const repository = await temporaryRepository();
    const migrations = path.join(repository, "apps", "cloud-api", "migrations");
    await mkdir(migrations, { recursive: true });
    await writeFile(path.join(migrations, "0004_archive_upload_tokens.sql"), "SELECT 1;\n");
    await writeFile(path.join(migrations, "0004_design_project_moves.sql"), "SELECT 2;\n");
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(checkCloudApiMigrations(repository)).resolves.toBe(false);
  });

  test("rejects malformed filenames and empty migration files", async () => {
    const repository = await temporaryRepository();
    const migrations = path.join(repository, "apps", "cloud-api", "migrations");
    await mkdir(migrations, { recursive: true });
    await writeFile(path.join(migrations, "bad-name.sql"), "SELECT 1;\n");
    await writeFile(path.join(migrations, "0001_empty.sql"), "   \n");
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(checkCloudApiMigrations(repository)).resolves.toBe(false);
  });
});
