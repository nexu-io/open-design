import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '../src/db.js';
import {
  batchUpdateProjectOrgItems,
  createProjectGroup,
  deleteProjectGroup,
  getProjectOrganization,
  reorderProjectGroups,
  reorderProjectOrgItems,
  updateProjectGroup,
  upsertProjectOrgItem,
} from '../src/project-organization-store.js';

describe('project organization store (SQLite)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'od-project-org-'));
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('creates, updates, reorders, and deletes groups while moving members back to ungrouped', () => {
    const db = openDatabase(tmpDir);
    const scope = 'ws-team:member-1';

    const g1 = createProjectGroup(db, { scopeKey: scope, name: '橱窗方案', color: 'blue' });
    const g2 = createProjectGroup(db, { scopeKey: scope, name: '视频实验', color: 'rose' });

    expect(g1.sortOrder).toBe(0);
    expect(g2.sortOrder).toBe(1);

    // Organize a project that does NOT exist in local `projects` table (e.g. remote team project)
    const item = upsertProjectOrgItem(db, {
      scopeKey: scope,
      projectId: 'remote-team-proj-1',
      groupId: g1.id,
      taskState: 'doing',
      pinned: true,
    });
    expect(item.groupId).toBe(g1.id);
    expect(item.taskState).toBe('doing');
    expect(item.pinned).toBe(true);

    // Rename, recolor, collapse
    const updated = updateProjectGroup(db, {
      scopeKey: scope,
      groupId: g1.id,
      name: '橱窗设计 V2',
      color: 'violet',
      collapsed: true,
    });
    expect(updated).toMatchObject({ name: '橱窗设计 V2', color: 'violet', collapsed: true });

    // Reorder groups
    const reordered = reorderProjectGroups(db, scope, [g2.id, g1.id]);
    expect(reordered.map((g) => g.id)).toEqual([g2.id, g1.id]);

    // Delete g1 -> member item moves to ungrouped (groupId = null), not deleted
    expect(deleteProjectGroup(db, scope, g1.id)).toBe(true);
    const org = getProjectOrganization(db, scope);
    expect(org.groups.map((g) => g.id)).toEqual([g2.id]);
    expect(org.items).toHaveLength(1);
    expect(org.items[0]).toMatchObject({
      projectId: 'remote-team-proj-1',
      groupId: null,
      pinned: true,
      taskState: 'doing',
    });
  });

  it('enforces archive/pin exclusivity and unarchives when reordered into an active group', () => {
    const db = openDatabase(tmpDir);
    const scope = 'local';
    const g = createProjectGroup(db, { scopeKey: scope, name: 'Design', color: 'emerald' });

    // Pin then archive -> pin is cleared automatically
    upsertProjectOrgItem(db, { scopeKey: scope, projectId: 'p1', groupId: g.id, pinned: true });
    const archived = upsertProjectOrgItem(db, { scopeKey: scope, projectId: 'p1', archived: true });
    expect(archived.archivedAt).not.toBeNull();
    expect(archived.pinned).toBe(false);

    // Pinning an archived item automatically unarchives it
    const repinned = upsertProjectOrgItem(db, { scopeKey: scope, projectId: 'p1', pinned: true });
    expect(repinned.pinned).toBe(true);
    expect(repinned.archivedAt).toBeNull();

    // Archive again, then drop into group via reorder -> unarchives and sets sort order
    upsertProjectOrgItem(db, { scopeKey: scope, projectId: 'p1', archived: true });
    const items = reorderProjectOrgItems(db, {
      scopeKey: scope,
      groupId: g.id,
      projectIds: ['p2', 'p1'],
    });
    const byId = new Map(items.map((i) => [i.projectId, i]));
    expect(byId.get('p2')).toMatchObject({ groupId: g.id, sortOrder: 0, archivedAt: null });
    expect(byId.get('p1')).toMatchObject({ groupId: g.id, sortOrder: 1, archivedAt: null });
  });

  it('isolates personal organization strictly by scopeKey and supports batch archive/restore', () => {
    const db = openDatabase(tmpDir);
    createProjectGroup(db, { scopeKey: 'ws-1:m1', name: 'Personal A', color: 'blue' });
    createProjectGroup(db, { scopeKey: 'ws-1:m2', name: 'Personal B', color: 'amber' });

    expect(getProjectOrganization(db, 'ws-1:m1').groups.map((g) => g.name)).toEqual(['Personal A']);
    expect(getProjectOrganization(db, 'ws-1:m2').groups.map((g) => g.name)).toEqual(['Personal B']);

    const archived = batchUpdateProjectOrgItems(db, {
      scopeKey: 'ws-1:m1',
      projectIds: ['p1', 'p2'],
      archived: true,
    });
    expect(archived.every((i) => i.archivedAt != null)).toBe(true);

    const restored = batchUpdateProjectOrgItems(db, {
      scopeKey: 'ws-1:m1',
      projectIds: ['p1'],
      archived: false,
    });
    const map = new Map(restored.map((i) => [i.projectId, i]));
    expect(map.get('p1')?.archivedAt).toBeNull();
    expect(map.get('p2')?.archivedAt).not.toBeNull();
  });
});
