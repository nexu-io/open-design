import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { SafeJsonFile } from "./safe-json-file.js";

export interface DataLayoutManifest {
  readonly layoutVersion: number;
  readonly profileDir: string;
  readonly draftsRootDir: string;
  readonly cacheDir: string;
  readonly l2aPacksDir: string;
}

const DataLayoutManifestSchema: z.ZodType<DataLayoutManifest> = z.strictObject({
  layoutVersion: z.number().int().min(1),
  profileDir: z.string().min(1),
  draftsRootDir: z.string().min(1),
  cacheDir: z.string().min(1),
  l2aPacksDir: z.string().min(1),
});

export function deriveAccountKey(accountId: string): string {
  return createHash("sha256").update(accountId).digest("hex").slice(0, 24);
}

export interface DesktopStoragePaths {
  readonly rootDir: string;
  readonly dataLayoutFile: string;
  readonly profileDir: string;
  readonly draftsRootDir: string;
  readonly cacheDir: string;
  readonly l2aPacksDir: string;
  readonly shellStateDbPath: string;
}

export function initializeDesktopDataLayout(
  rootDir: string,
  readerVersion = 1,
  writerVersion = 1,
): { readonly paths: DesktopStoragePaths; readonly manifest: DataLayoutManifest } {
  const paths: DesktopStoragePaths = {
    rootDir,
    dataLayoutFile: join(rootDir, "data-layout.json"),
    profileDir: join(rootDir, "profile"),
    draftsRootDir: join(rootDir, "drafts"),
    cacheDir: join(rootDir, "cache"),
    l2aPacksDir: join(rootDir, "plugins", "l2a-packs"),
    shellStateDbPath: join(rootDir, "shell-state.sqlite"),
  };

  mkdirSync(paths.profileDir, { recursive: true });
  mkdirSync(paths.draftsRootDir, { recursive: true });
  mkdirSync(paths.cacheDir, { recursive: true });
  mkdirSync(paths.l2aPacksDir, { recursive: true });

  const layoutFile = new SafeJsonFile<DataLayoutManifest>({
    filePath: paths.dataLayoutFile,
    schema: DataLayoutManifestSchema,
    currentReaderVersion: readerVersion,
    currentWriterVersion: writerVersion,
  });

  const existing = layoutFile.read();
  if (existing !== null) {
    return { paths, manifest: existing.data };
  }

  const manifest: DataLayoutManifest = {
    layoutVersion: 1,
    profileDir: "profile",
    draftsRootDir: "drafts",
    cacheDir: "cache",
    l2aPacksDir: "plugins/l2a-packs",
  };
  const created = layoutFile.writeIfMissing(manifest, 1);
  return { paths, manifest: created.data };
}

export function resolveAccountDbPath(rootDir: string, accountId: string): string {
  const accountDir = join(rootDir, "drafts", deriveAccountKey(accountId));
  mkdirSync(accountDir, { recursive: true });
  return join(accountDir, "account-state.sqlite");
}
