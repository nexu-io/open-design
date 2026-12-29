import { createHash } from 'node:crypto';
import type {
  InternalDesignCommitResponse,
  InternalDesignCreateResponse,
  InternalDesignGetResponse,
  InternalDesignProjectDto,
  InternalDesignReadFileResponse,
  InternalDesignSnapshotResponse,
} from '../../packages/opendesign-contracts/src/index.ts';
import type { DesignReceipt } from '../../src/contracts/design-store.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import type { ExternalDesignClientPort } from '../../src/services/external-design-projects.ts';

export function makeFakeDesignClient() {
  const projects = new Map<string, InternalDesignProjectDto>();
  const revisions = new Map<string, Map<string, Map<string, Buffer>>>();
  const versions = new Map<string, Array<{ id: string; revision: string; summary?: string; files: Array<{ path: string; sha256: string; size: number }> }>>();
  const commitKeys = new Map<string, { revision: string; files: Array<{ path: string; size: number }> }>();
  const receipts = new Map<string, DesignReceipt>();

  const client: ExternalDesignClientPort = {
    async listExternalProjects() {
      return [...projects.values()];
    },
    async getExternalProjectDetail(_owner, projectId, commitRequestKeys): Promise<InternalDesignGetResponse> {
      const project = projects.get(projectId) ?? null;
      if (!project) {
        return { project: null, currentVersionId: null, versions: [], comments: [] };
      }
      const verList = versions.get(projectId) ?? [];
      return {
        project,
        currentVersionId: project.currentVersionId ?? null,
        commitVersionIds: commitRequestKeys && Object.fromEntries(commitRequestKeys.map(key => {
          const match = commitKeys.get(`${projectId}:${key}`);
          return [key, match ? `ver-${match.revision}` : null];
        })),
        versions: verList.map((v, idx) => ({
          id: v.id,
          number: idx + 1,
          label: `v${idx + 1}`,
          source: 'agent',
          createdAt: project.createdAt,
          summary: v.summary ?? null,
          prompt: null,
          restoredFrom: null,
          entry: project.entry,
          revision: v.revision,
          files: v.files,
        })),
        comments: [],
      };
    },
    async createExternalProject(_owner, input): Promise<InternalDesignCreateResponse> {
      const existing = projects.get(input.project.id);
      if (existing) {
        return {
          project: existing,
          revision: String(existing.headRevision ?? '1'),
          versionId: existing.currentVersionId ?? 'ver-1',
        };
      }
      const fileMap = new Map<string, Buffer>();
      const manifest: Array<{ path: string; sha256: string; size: number }> = [];
      for (const f of input.files) {
        const buf = Buffer.from(f.contentBase64, 'base64');
        fileMap.set(f.path, buf);
        manifest.push({ path: f.path, sha256: createHash('sha256').update(buf).digest('hex'), size: buf.byteLength });
      }
      const stored: InternalDesignProjectDto = {
        ...input.project,
        headRevision: '1',
        currentVersionId: 'ver-1',
        writable: true,
      };
      projects.set(stored.id, stored);
      revisions.set(stored.id, new Map([['1', fileMap]]));
      versions.set(stored.id, [{ id: 'ver-1', revision: '1', files: manifest }]);
      return { project: stored, revision: '1', versionId: 'ver-1' };
    },
    async snapshotExternalProjectFiles(_owner, projectId): Promise<InternalDesignSnapshotResponse> {
      const project = projects.get(projectId);
      if (!project) throw new CloudError('PROJECT_NOT_FOUND', 'Project not found', { status: 404 });
      const rev = String(project.headRevision ?? '1');
      const files = revisions.get(projectId)?.get(rev) ?? new Map<string, Buffer>();
      return {
        revision: rev,
        files: [...files.entries()].map(([p, buf]) => ({ path: p, sha256: createHash('sha256').update(buf).digest('hex'), size: buf.byteLength, mime: 'text/plain' })),
      };
    },
    async readExternalProjectFile(_owner, projectId, filePath, revision): Promise<InternalDesignReadFileResponse> {
      const project = projects.get(projectId);
      if (!project) throw new CloudError('PROJECT_NOT_FOUND', 'Project not found', { status: 404 });
      const rev = revision ?? String(project.headRevision ?? '1');
      const buf = revisions.get(projectId)?.get(rev)?.get(filePath);
      if (!buf) return { found: false };
      return { found: true, contentBase64: buf.toString('base64'), contentType: 'text/plain' };
    },
    async commitExternalProjectFiles(_owner, input): Promise<InternalDesignCommitResponse> {
      const project = projects.get(input.projectId);
      if (!project) throw new CloudError('PROJECT_NOT_FOUND', 'Project not found', { status: 404 });
      const replay = commitKeys.get(`${input.projectId}:${input.requestKey}`);
      if (replay) {
        return {
          revision: replay.revision,
          files: replay.files.map(f => ({ path: f.path, sha256: 'sha-' + f.path, size: f.size, mime: 'text/plain' })),
          versionId: `ver-${replay.revision}`,
        };
      }
      const head = String(project.headRevision ?? '1');
      if (input.basis !== head) {
        const err = new Error('Project revision changed') as Error & { code: string; status: number };
        err.code = 'VERSION_CONFLICT';
        err.status = 409;
        throw err;
      }
      const nextRev = String(Number(head) + 1);
      const prevMap = revisions.get(input.projectId)?.get(head) ?? new Map<string, Buffer>();
      const nextMap = new Map(prevMap);
      for (const put of input.puts) {
        nextMap.set(put.path, Buffer.from(put.contentBase64, 'base64'));
      }
      revisions.get(input.projectId)!.set(nextRev, nextMap);
      const manifest = [...nextMap.entries()].map(([p, buf]) => ({ path: p, sha256: createHash('sha256').update(buf).digest('hex'), size: buf.byteLength, mime: 'text/plain' }));
      versions.get(input.projectId)!.push({ id: `ver-${nextRev}`, revision: nextRev, summary: input.summary, files: manifest.map(({ path, sha256, size }) => ({ path, sha256, size })) });
      projects.set(input.projectId, {
        ...project,
        headRevision: nextRev,
        currentVersionId: `ver-${nextRev}`,
        updatedAt: Date.now(),
      });
      commitKeys.set(`${input.projectId}:${input.requestKey}`, {
        revision: nextRev,
        files: manifest.map(f => ({ path: f.path, size: f.size })),
      });
      return { revision: nextRev, files: manifest, versionId: `ver-${nextRev}` };
    },
    async readExternalReceipt(_owner, key) {
      return receipts.get(key) ?? null;
    },
    async writeExternalReceipt(_owner, key, receipt) {
      if (!receipts.has(key)) receipts.set(key, receipt);
    },
  };

  return { client, projects, revisions };
}
