import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { readFile } from 'node:fs/promises';
import type { AssetItem, CanvasDocument, ProjectMetadata } from '../../../../packages/opentv-shared/types.ts';

export const PROJECT_SCHEMA_VERSION = 1;

export class ProjectSchemaError extends Error {}
export class MalformedProjectFileError extends ProjectSchemaError {}

type ProjectFiles = {
  project: ProjectMetadata;
  canvas: CanvasDocument;
  assets: Record<string, AssetItem>;
};

type Migration = (kind: keyof ProjectFiles, data: Record<string, unknown>) => Record<string, unknown>;

// Key each step by its source version. Unversioned documents already use v1.
const migrations: Partial<Record<number, Migration>> = {};

function migrateProjectFile(kind: keyof ProjectFiles, data: Record<string, unknown>) {
  let version = Object.hasOwn(data, 'schemaVersion') ? data.schemaVersion : 1;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new ProjectSchemaError(
      '项目文件已损坏，schemaVersion 必须为正整数。Corrupt project file. schemaVersion must be a positive integer.',
    );
  }
  if (version > PROJECT_SCHEMA_VERSION) {
    throw new ProjectSchemaError(
      `该项目由更新版本的 ${BRAND.displayName} 创建，请升级后打开。This project was created with a newer version of ${BRAND.displayName}. Please upgrade before opening it.`,
    );
  }
  while (version < PROJECT_SCHEMA_VERSION) {
    const migrate = migrations[version];
    if (!migrate) throw new ProjectSchemaError(`Missing project migration from v${version}`);
    data = migrate(kind, data);
    version += 1;
  }
  data.schemaVersion = version;
  return data;
}

export function parseProjectFile<K extends keyof ProjectFiles>(
  kind: K,
  raw: string,
): ProjectFiles[K] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new MalformedProjectFileError('项目文件已损坏。Corrupt project file. Invalid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new MalformedProjectFileError('项目文件已损坏。Corrupt project file. Expected a JSON object.');
  }
  const data = migrateProjectFile(kind, parsed as Record<string, unknown>);
  // The index stays a flat path map on disk. Never enumerate its version as an asset.
  if (kind === 'assets') delete data.schemaVersion;
  return data as ProjectFiles[K];
}

export async function readProjectFile<K extends keyof ProjectFiles>(kind: K, file: string) {
  return parseProjectFile(kind, await readFile(file, 'utf8'));
}

export function assetIndexDocument(index: Record<string, AssetItem>) {
  return { ...index, schemaVersion: PROJECT_SCHEMA_VERSION };
}
