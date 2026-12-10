import { describe, expect, it } from 'vitest';
import {
  DESIGN_CLOUD_FORMATS, DESIGN_CLOUD_LIMITS, designCloudCreateSchema, designCloudPreviewSchema, designCloudPreviewStatusSchema, designCloudProjectAccess, designCloudProjectSchema,
  designCloudRestoreSchema, designCloudRevisionSchema, designCloudSaveSchema,
  designCloudSnapshotSchema, designCloudWorkspaceAccess,
} from '../src/api/design-cloud.js';
import { buildWorkspacePermissions, type WorkspaceCollabContext } from '../src/api/collab.js';

const mutationId = 'b324a795-6052-4c6d-a95c-5dfd23511492';
const saveKey = (n: number) => mutationId.slice(0, -1) + n;
const now = '2026-12-10T08:00:00Z';
const commitFacts = { actorId: 'actor-A', committedAt: now };
const file = { path: 'index.html', sha256: 'a'.repeat(64), bytes: 1024 };
const snapshot = { schemaVersion: 1, format: 'html', entry: file.path, files: [file] };
const member = (workspaceId: string, lifecycleState: WorkspaceCollabContext['lifecycleState'] = 'active',
  memberStatus: WorkspaceCollabContext['memberStatus'] = 'active') => ({
  workspaceId, workspaceMemberId: 'member-' + workspaceId, lifecycleState, memberStatus,
  permissions: buildWorkspacePermissions({ role: 'member', lifecycleState, memberStatus }),
});

describe('Design cloud v1 contract', () => {
  it.each(['personal-A', 'team-B'])('supports a %s project lifecycle wire shape', (workspaceId) => {
    const project = { workspaceId, projectId: 'p1', ownerActorId: 'actor-' + workspaceId, name: 'Design', createdAt: now, headRevisionId: null };
    expect(designCloudCreateSchema.parse({ mutationId, name: project.name }).name).toBe(project.name);
    expect(designCloudProjectSchema.parse(project)).toEqual(project);
    const scope = { workspaceId, projectId: project.projectId };
    const first = designCloudSaveSchema.parse({ mutationId: saveKey(3), baseRevisionId: null, snapshot });
    const r1 = designCloudRevisionSchema.parse({
      ...commitFacts, ...scope, actorId: project.ownerActorId, revisionId: 'r1', parentRevisionId: first.baseRevisionId,
      restoredFromRevisionId: null, snapshot: first.snapshot,
    });
    const changed = { ...snapshot, files: [{ ...file, sha256: 'b'.repeat(64) }] };
    const second = designCloudSaveSchema.parse({ mutationId: saveKey(4), baseRevisionId: r1.revisionId, snapshot: changed });
    const r2 = designCloudRevisionSchema.parse({
      ...commitFacts, ...scope, actorId: project.ownerActorId, revisionId: 'r2', parentRevisionId: second.baseRevisionId,
      restoredFromRevisionId: null, snapshot: second.snapshot,
    });
    expect(r2.snapshot.files).not.toEqual(r1.snapshot.files);
    expect(designCloudProjectSchema.parse({ ...project, headRevisionId: r2.revisionId }).headRevisionId).toBe('r2');
    expect(designCloudPreviewSchema.parse({
      ...scope, revisionId: r2.revisionId, status: 'ready', url: 'https://lease.preview.example/', expiresAt: '2026-12-10T08:00:00Z',
    }).revisionId).toBe(r2.revisionId);
    const restore = designCloudRestoreSchema.parse({ mutationId: saveKey(5), baseRevisionId: 'r2', sourceRevisionId: 'r1' });
    expect(designCloudRevisionSchema.parse({
      ...commitFacts, ...scope, actorId: project.ownerActorId, revisionId: 'r3', parentRevisionId: restore.baseRevisionId,
      restoredFromRevisionId: restore.sourceRevisionId, snapshot: r1.snapshot,
    }).snapshot).toEqual(r1.snapshot);
  });

  it('requires a verified current membership in the requested workspace', () => {
    const a = member('personal-A');
    const b = member('team-B');
    for (const write of [false, true]) {
      expect(designCloudWorkspaceAccess(a, 'personal-A', write)).toBe(200);
      expect(designCloudWorkspaceAccess(b, 'team-B', write)).toBe(200);
      expect(designCloudWorkspaceAccess(a, 'team-B', write)).toBe(404);
      expect(designCloudWorkspaceAccess(b, 'personal-A', write)).toBe(404);
      expect(designCloudWorkspaceAccess(null, 'team-B', write)).toBe(404);
      expect(designCloudWorkspaceAccess(member('team-B', 'active', 'removed'), 'team-B', write)).toBe(404);
    }
    expect(designCloudWorkspaceAccess(member('team-B', 'locked'), 'team-B', false)).toBe(200);
    for (const lifecycle of ['locked', 'billing_past_due', 'deleting'] as const) {
      expect(designCloudWorkspaceAccess(member('team-B', lifecycle), 'team-B', true)).toBe(403);
    }
    expect(designCloudWorkspaceAccess(member('team-B', 'deleted'), 'team-B', false)).toBe(404);
    expect(designCloudProjectAccess(b, 'team-B', 'owner-B', 'owner-B', true)).toBe(200);
    expect(designCloudProjectAccess(b, 'team-B', 'other-member', 'owner-B', false)).toBe(404);
  });

  it.each(DESIGN_CLOUD_FORMATS)('reads the v1 %s snapshot with additive envelope fields', (format) => {
    const revision = {
      ...commitFacts, workspaceId: 'w', projectId: 'p', revisionId: 'r', parentRevisionId: null,
      restoredFromRevisionId: null, snapshot: { ...snapshot, format },
    };
    expect(designCloudRevisionSchema.parse({ ...revision, newServerMetadata: true })).toEqual(revision);
  });

  it('does not accept unsupported persisted versions, formats, client scopes or blind writes', () => {
    expect(designCloudSnapshotSchema.safeParse({ ...snapshot, schemaVersion: 2 }).success).toBe(false);
    expect(designCloudSnapshotSchema.safeParse({ ...snapshot, format: 'unknown' }).success).toBe(false);
    expect(designCloudSnapshotSchema.safeParse({ ...snapshot, unknownField: true }).success).toBe(false);
    expect(designCloudCreateSchema.safeParse({ mutationId, name: 'Design', workspaceId: 'w' }).success).toBe(false);
    expect(designCloudSaveSchema.safeParse({ mutationId, snapshot }).success).toBe(false);
    expect(designCloudRestoreSchema.safeParse({ mutationId, baseRevisionId: null, sourceRevisionId: 'r' }).success).toBe(false);
  });

  it('admits only scoped HTTPS preview identifiers without query or credentials', () => {
    expect(designCloudPreviewStatusSchema.parse({ workspaceId: 'w', projectId: 'p', revisionId: 'r', status: 'pending' }).status).toBe('pending');
    const preview = { workspaceId: 'w', projectId: 'p', revisionId: 'r', status: 'ready', expiresAt: '2026-12-10T08:00:00Z' };
    expect(designCloudPreviewSchema.safeParse({ ...preview, url: 'https://lease.preview.example/' }).success).toBe(true);
    for (const url of ['http://lease.preview.example/', 'https://lease.preview.example/?extra=1']) {
      expect(designCloudPreviewSchema.safeParse({ ...preview, url }).success).toBe(false);
    }
  });

  it.each([
    { ...snapshot, entry: 'missing.html' },
    { ...snapshot, files: [file, { ...file, path: 'INDEX.html' }] },
    { ...snapshot, files: [file, { ...file, path: 'index.html/asset.png' }] },
    { ...snapshot, files: [file, { ...file, path: 'a/b.js' }, { ...file, path: 'A/c.js' }] },
    { ...snapshot, files: [file, { ...file, path: '../outside.html' }] },
    { ...snapshot, files: [file, { ...file, path: '/absolute.html' }] },
    { ...snapshot, files: [{ ...file, sha256: 'invalid' }] },
    { ...snapshot, files: [{ ...file, sha256: 'a'.repeat(63) + '\n' }] },
    { ...snapshot, files: [{ ...file, path: 'index.html\n' }] },
    { ...snapshot, files: [{ ...file, bytes: DESIGN_CLOUD_LIMITS.fileBytes + 1 }] },
    { ...snapshot, files: [{ ...file, bytes: DESIGN_CLOUD_LIMITS.fileBytes },
      ...Array.from({ length: 5 }, (_, i) => ({ ...file, path: `asset-${i}`, bytes: DESIGN_CLOUD_LIMITS.fileBytes }))] },
  ])('rejects an inconsistent file manifest %#', (invalid) => {
    expect(designCloudSnapshotSchema.safeParse(invalid).success).toBe(false);
  });
});
