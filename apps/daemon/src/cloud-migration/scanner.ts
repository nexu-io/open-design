import { mimeFor } from '../projects.js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  LocalMigrationItem, MigrationApprovalRequest, MigrationApprovalResponse, MigrationManifestRequest,
  MigrationManifestResponse, MigrationScanRequest, MigrationScanResponse,
} from '@open-design/contracts';
import { check, digest, inspectRoot, MiB, strings, verifiedBytes, type Candidate } from './policy.js';

export interface Source {
  id: string;
  title: string;
  directory: string;
  external: boolean;
  deck?: boolean;
}

function classify(source: Source, files: Candidate[]) {
  const names = files.map(f => f.name);
  const html = names.filter(n => /\.html$/i.test(n));
  const entry = html.find(n => n === 'index.html') ??
    (!source.external && (html.length === 1 || source.deck) ? html[0] : undefined);
  const projectMode = entry ? 'editable' as const : 'archived' as const;
  const entryPath = entry ?? names.find(n => n === 'README.md') ?? names.find(n => n === 'package.json') ?? names[0]!;
  let formatLabel = 'Design Archive';
  if (entry) formatLabel = source.deck || /deck|slides/i.test(entry) ? 'Web Deck' : 'HTML Prototype';
  else if (names.some(n => /\.[jt]sx$/i.test(n))) formatLabel = 'React Component';
  else if (names.some(n => /\.svg$/i.test(n))) formatLabel = 'SVG Asset Pack';
  return { projectMode, formatLabel, entryPath };
}

interface Project {
  source: Source;
  files: Candidate[];
}
interface Snapshot {
  projects: Map<string, Project>;
  approvals: Map<string, Project>;
  blobs: Map<string, Candidate>;
  expires: number;
}

export function createScanner(getSources: () => Source[], allowExternal: boolean, dataDir: string) {
  const snapshots = new Map<string, Snapshot>();

  function lookup(id: string) {
    const snapshot = snapshots.get(id);
    check(snapshot && snapshot.expires > Date.now(), 404, 'Unknown or expired scan');
    return snapshot;
  }

  async function scan({ externalDirs = [] }: MigrationScanRequest): Promise<Omit<MigrationScanResponse,
    'desktopEmail' | 'softHidden' | 'softHiddenIds' | 'receipts'>> {
    check(strings(externalDirs) && externalDirs.every(dir => path.isAbsolute(dir)));
    const configured = (process.env.OPEN_DESIGN_MIGRATION_EXTERNAL_DIRS ?? '').split(path.delimiter).filter(Boolean);
    const sources = [...getSources()];
    for (const directory of new Set([...configured, ...externalDirs])) {
      if (!path.isAbsolute(directory)) continue;
      sources.push({ directory, title: path.basename(directory), external: true, id: 'external-' + digest(path.resolve(directory)) });
    }
    const counters = { excludedSecretsCount: 0, excludedSecretExamples: [] as string[], oversizedSkippedCount: 0 };
    const projects = new Map<string, Project>();
    const items: LocalMigrationItem[] = [];
    for (const source of sources) {
      if (projects.has(source.id) || (source.external && !allowExternal)) continue;
      const result = await inspectRoot(source.directory, counters, source.external ? dataDir : undefined)
        .catch((error: NodeJS.ErrnoException) => {
          // Projects can be offline or disappear during discovery.
          if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'].includes(error.code ?? '')) return;
          throw error;
        });
      if (!result) continue;
      const { root, files, total, skippedSensitiveFiles } = result;
      const details = classify(source, files);
      projects.set(source.id, { source: { ...source }, files });
      items.push({
        id: source.id, title: source.title, sizeMb: total / MiB, skippedSensitiveFiles, ...details,
        bucket: source.external ? 'external_dir' : details.projectMode, defaultSelected: !source.external,
        ...(source.external ? {
          externalPath: root,
          externalFiles: files.map(f => ({ name: f.name, sizeMb: f.sizeBytes / MiB, included: true })),
        } : {}),
      });
    }
    const snapshotId = randomUUID();
    const ttl = 30 * 60_000;
    snapshots.set(snapshotId, { projects, approvals: new Map(), blobs: new Map(), expires: Date.now() + ttl });
    setTimeout(() => snapshots.delete(snapshotId), ttl).unref();
    return { snapshotId, items, ...counters };
  }

  function approveExternalFiles({ snapshotId, sourceProjectId, includedPaths }: MigrationApprovalRequest): MigrationApprovalResponse {
    const snapshot = lookup(snapshotId);
    const project = snapshot.projects.get(sourceProjectId);
    check(project?.source.external && strings(includedPaths) && includedPaths.length);
    const included = new Set(includedPaths);
    const files = project.files.filter(file => included.has(file.name));
    check(files.length === included.size);
    const consentId = randomUUID();
    snapshot.approvals.set(consentId, { source: project.source, files });
    return { consentId, approvedFileCount: files.length };
  }

  async function buildApprovedManifest({ snapshotId, sourceProjectId, consentId }: MigrationManifestRequest): Promise<MigrationManifestResponse> {
    const snapshot = lookup(snapshotId);
    const project = snapshot.projects.get(sourceProjectId);
    check(project, 404, 'Unknown project');
    const approved = project.source.external ? snapshot.approvals.get(consentId ?? '') : project;
    check(approved && approved.source.id === sourceProjectId, 403, 'External file approval required');
    const files: MigrationManifestResponse['files'] = [];
    const pending = new Map<string, Candidate>();
    for (const file of approved.files) {
      const blobSha256 = digest(await verifiedBytes(file));
      const contentType = mimeFor(file.name).split(';')[0]!;
      files.push({ path: file.name, sizeBytes: file.sizeBytes, blobSha256, contentType });
      pending.set(blobSha256, file);
    }
    for (const [hash, file] of pending) snapshot.blobs.set(hash, file);
    return { snapshotId, sourceProjectId, title: project.source.title, ...classify(project.source, approved.files), files };
  }

  async function readApprovedBlob({ snapshotId, sha256 }: { snapshotId: string; sha256: string }) {
    const file = lookup(snapshotId).blobs.get(sha256);
    check(file, 404, 'Unknown blob');
    const bytes = await verifiedBytes(file);
    check(digest(bytes) === sha256, 409, 'Blob changed. Scan again.');
    return bytes;
  }

  return { scan, approveExternalFiles, buildApprovedManifest, readApprovedBlob };
}
