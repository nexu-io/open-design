/**
 * Where Design Studio keeps projects (OPEND-6489). The desktop keeps them in its design folder; the cloud keeps records,
 * versions and request receipts in PostgreSQL and project files in Shelf, so every API replica serves the same projects.
 */
import type { DesignComment, DesignExportFormat, DesignFile, DesignProject, DesignVersion } from '../../shared/design-project.ts';

/** A design project's record: its metadata, without the content identity that comes from its files. */
export type StoredDesignProject = Omit<DesignProject, 'revision' | 'versionId' | 'versionLabel' | 'previewBase'> & {
  /** The Shelf project that holds the files, in the cloud (OPEND-6489). */
  shelfProjectId?: string;
  /** The Shelf project that holds the project's saved exports, created with its first export (OPEND-6489). */
  exportsShelfProjectId?: string;
  /** Whether the requesting actor may edit this project in-place (false for non-owner team shared projects). */
  writable?: boolean;
};
export type DesignVersionLog = { currentVersionId: string | null; versions: DesignVersion[] };
export type DesignReceipt = { inputHash: string; result: unknown };
/** A project's files and the revision that identifies them. */
export type DesignSnapshot = { revision: string; files: DesignFile[] };

/**
 * Where design project records, version history and request receipts are kept: files in the design folder on the
 * desktop, PostgreSQL in the cloud, so every API replica serves the same projects (OPEND-6489).
 */
export interface DesignRecordStore {
  list(): Promise<StoredDesignProject[]>;
  read(id: string): Promise<StoredDesignProject | null>;
  /** Adds the record, or replaces the one with its ID. */
  save(project: StoredDesignProject): Promise<void>;
  /** Updates project visibility ('private' | 'team') directly when backed by a remote service. */
  updateVisibility?(id: string, visibility: 'private' | 'team'): Promise<StoredDesignProject | null>;
  /** Removes the record and its version history. */
  remove(id: string): Promise<void>;
  versions(id: string): Promise<DesignVersionLog>;
  /** Records a version and makes it the current one. */
  addVersion(id: string, version: DesignVersion, pilotTurnKey?: string): Promise<string | void>;
  setCurrentVersion(id: string, versionId: string): Promise<void>;
  /** The project's review comments; empty when it has none. */
  comments(id: string): Promise<DesignComment[]>;
  /** Only the cloud adapter has a pending-review state. */
  reviewSavedComments?(projectId: string, versionId: string, comments: readonly { id: string; body: string }[]): Promise<void>;
  /** Snapshot stores replace the list. Row stores can apply only the requested change. */
  setComments(id: string, comments: DesignComment[], change?:
    | { kind: 'create' | 'delete'; id: string }
    | { kind: 'update'; id: string; text?: string; status?: DesignComment['status'] }
  ): Promise<void>;
  readReceipt(key: string): Promise<DesignReceipt | null>;
  writeReceipt(key: string, receipt: DesignReceipt): Promise<void>;
  /** Runs `work` while no other request changes this person's design projects. */
  withLock<T>(work: () => Promise<T>): Promise<T>;
}

/** Where design project files are kept: one folder per project on the desktop, one Shelf project in the cloud. */
export interface DesignFileStore {
  snapshot(project: StoredDesignProject, options?: { agentHead?: boolean }): Promise<DesignSnapshot>;
  /** The revision of the current files, which may be cheaper to learn than the files themselves. */
  revision(project: StoredDesignProject): Promise<string>;
  /** A file of the current files, or of `version`; null when there is no such file. */
  read(project: StoredDesignProject, filePath: string, version?: DesignVersion): Promise<Buffer | null>;
  /** Stores the first files of a new project and returns the record fields that locate them. */
  create(project: StoredDesignProject, files: ReadonlyMap<string, Buffer>): Promise<Partial<StoredDesignProject>>;
  /**
   * Replaces the `puts` files and deletes `deletes` on top of revision `basis`, which the caller checked under the
   * record lock; refuses with `VERSION_CONFLICT` when the files moved since. `requestKey` names the change, so a
   * retried change is applied once.
   */
  commit(project: StoredDesignProject, change: { basis: string; puts: ReadonlyMap<string, Buffer>; deletes: readonly string[]; requestKey: string }): Promise<DesignSnapshot>;
  /** Keeps what reading `snapshot` back as a version needs, and returns the version fields to record. */
  retain(project: StoredDesignProject, snapshot: DesignSnapshot): Promise<Partial<DesignVersion>>;
  remove(project: StoredDesignProject): Promise<void>;
  /** The project's folder, for desktop features that work on disk (export, open in, deploy); undefined in the cloud. */
  directory(project: StoredDesignProject): string | undefined;
}

/** A saved export of a design project, which its download serves. */
export type DesignExportRecord = {
  exportId: string;
  projectId: string;
  format: DesignExportFormat;
  filename: string;
  mime: string;
  sizeBytes: number;
  createdAt: number;
  versionId: string | null;
  projectRevision?: string | null;
  filePath: string | null;
};

/**
 * Where saved exports are kept: files beside the design folder on the desktop; one Shelf project per design project
 * and a PostgreSQL row per export in the cloud (OPEND-6489), so any API replica serves the download.
 */
export interface DesignExportStore {
  /** Keeps the export's bytes and record, and returns the project record fields that locate its exports. */
  save(project: StoredDesignProject, record: DesignExportRecord, data: Buffer): Promise<Partial<StoredDesignProject>>;
  /** The export and its bytes; null when there is no such export or its bytes are gone. */
  read(exportId: string): Promise<{ record: DesignExportRecord; data: Buffer } | null>;
  /** The project's newest export of `format`, with its bytes. */
  latest(projectId: string, format: DesignExportFormat): Promise<{ record: DesignExportRecord; data: Buffer } | null>;
  /** Forgets every export of a deleted project. */
  removeProject(project: StoredDesignProject): Promise<void>;
}

/** The person design projects belong to in the cloud. */
export interface DesignOwner {
  workspaceId: string;
  userId: string;
}

/** A cloud export: its record, and the Shelf file that holds its bytes at the revision it was saved at. */
export type StoredDesignExport = {
  record: DesignExportRecord;
  shelf: { projectId: string; path: string; revision: string };
};

/** Where the cloud indexes a person's saved exports (OPEND-6489); their bytes are in Shelf. */
export interface DesignExportIndex {
  add(entry: StoredDesignExport): Promise<void>;
  read(exportId: string): Promise<StoredDesignExport | null>;
  latest(projectId: string, format: DesignExportFormat): Promise<StoredDesignExport | null>;
  removeProject(projectId: string): Promise<void>;
}

/** The design records of every person. */
export interface DesignRecordsByOwner {
  forOwner(owner: DesignOwner): DesignRecordStore;
  exportsForOwner(owner: DesignOwner): DesignExportIndex;
}
