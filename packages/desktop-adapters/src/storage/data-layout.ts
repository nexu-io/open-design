import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { JsonStorageError, SafeJsonFile } from "./safe-json-file.js";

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

export const layoutPath = (root: string): string => join(root, "data-layout.json");

function layout(root: string, reader: number, writer: number, allowCompatibleWriter = false) {
  const filePath = layoutPath(root);
  return new SafeJsonFile({
    filePath, allowCompatibleWriter,
    schema: z.preprocess(value => {
      if (value && typeof value === "object" && "layoutVersion" in value &&
          typeof value.layoutVersion === "number" && value.layoutVersion > 1) throw new JsonStorageError("future", filePath);
      return value;
    }, DataLayoutManifestSchema),
    currentReaderVersion: reader, currentWriterVersion: writer,
  });
}

export function repairDesktopDataLayout(root: string): void {
  layout(root, 1, 1).quarantineCorrupt();
  initializeDesktopDataLayout(root);
}

export function initializeDesktopDataLayout(
  rootDir: string,
  readerVersion = 1,
  writerVersion = 1,
  requireCurrentWriter = false,
): { readonly paths: DesktopStoragePaths; readonly manifest: DataLayoutManifest } {
  const paths: DesktopStoragePaths = {
    rootDir,
    dataLayoutFile: layoutPath(rootDir),
    profileDir: join(rootDir, "profile"),
    draftsRootDir: join(rootDir, "drafts"),
    cacheDir: join(rootDir, "cache"),
    l2aPacksDir: join(rootDir, "plugins", "l2a-packs"),
    shellStateDbPath: join(rootDir, "shell-state.sqlite"),
  };

  const layoutFile = layout(rootDir, readerVersion, writerVersion, !requireCurrentWriter);
  const manifest: DataLayoutManifest = {
    layoutVersion: 1,
    profileDir: "profile",
    draftsRootDir: "drafts",
    cacheDir: "cache",
    l2aPacksDir: "plugins/l2a-packs",
  };
  const created = layoutFile.read() ?? layoutFile.writeIfMissing(manifest, 1);
  mkdirSync(paths.profileDir, { recursive: true });
  mkdirSync(paths.draftsRootDir, { recursive: true });
  mkdirSync(paths.cacheDir, { recursive: true });
  mkdirSync(paths.l2aPacksDir, { recursive: true });

  return { paths, manifest: created.data };
}

export function resolveAccountDbPath(rootDir: string, accountId: string): string {
  const accountDir = join(rootDir, "drafts", deriveAccountKey(accountId));
  mkdirSync(accountDir, { recursive: true });
  return join(accountDir, "account-state.sqlite");
}
