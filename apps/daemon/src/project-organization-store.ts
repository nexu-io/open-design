import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  PROJECT_GROUP_COLORS,
  PROJECT_TASK_STATES,
  type ProjectGroup,
  type ProjectGroupColor,
  type ProjectOrgItem,
  type ProjectOrganizationResponse,
  type ProjectTaskState,
} from '@open-design/contracts';

type SqliteDb = Database.Database;
type DbRow = Record<string, any>;

export const DEFAULT_PROJECT_ORG_SCOPE_KEY = 'local';
const MAX_SCOPE_KEY_LENGTH = 200;
const MAX_GROUP_NAME_LENGTH = 80;

const VALID_COLORS = new Set<string>(PROJECT_GROUP_COLORS);
const VALID_TASK_STATES = new Set<string>(PROJECT_TASK_STATES);

export function normalizeProjectOrgScopeKey(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_PROJECT_ORG_SCOPE_KEY;
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_PROJECT_ORG_SCOPE_KEY;
  return trimmed.slice(0, MAX_SCOPE_KEY_LENGTH);
}

export function isProjectGroupColor(raw: unknown): raw is ProjectGroupColor {
  return typeof raw === 'string' && VALID_COLORS.has(raw);
}

export function isProjectTaskState(raw: unknown): raw is ProjectTaskState {
  return typeof raw === 'string' && VALID_TASK_STATES.has(raw);
}

function rowToGroup(row: DbRow): ProjectGroup {
  return {
    id: String(row.id),
    scopeKey: String(row.scope_key),
    name: String(row.name),
    color: isProjectGroupColor(row.color) ? row.color : 'slate',
    sortOrder: Number(row.sort_order ?? 0),
    collapsed: Boolean(row.collapsed),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function rowToItem(row: DbRow): ProjectOrgItem {
  return {
    scopeKey: String(row.scope_key),
    projectId: String(row.project_id),
    groupId: typeof row.group_id === 'string' && row.group_id.length > 0 ? row.group_id : null,
    sortOrder: row.sort_order == null ? null : Number(row.sort_order),
    pinned: Boolean(row.pinned),
    taskState: isProjectTaskState(row.task_state) ? row.task_state : 'none',
    archivedAt: row.archived_at == null ? null : Number(row.archived_at),
    updatedAt: Number(row.updated_at),
  };
}

export function getProjectOrganization(
  db: SqliteDb,
  scopeKey: string,
): ProjectOrganizationResponse {
  const normalizedScope = normalizeProjectOrgScopeKey(scopeKey);
  const groupRows = db
    .prepare(
      `SELECT id, scope_key, name, color, sort_order, collapsed, created_at, updated_at
       FROM project_groups
       WHERE scope_key = ?
       ORDER BY sort_order ASC, created_at ASC`,
    )
    .all(normalizedScope) as DbRow[];

  const itemRows = db
    .prepare(
      `SELECT scope_key, project_id, group_id, sort_order, pinned, task_state, archived_at, updated_at
       FROM project_org_items
       WHERE scope_key = ?
       ORDER BY COALESCE(sort_order, 2147483647) ASC, updated_at DESC`,
    )
    .all(normalizedScope) as DbRow[];

  return {
    scopeKey: normalizedScope,
    groups: groupRows.map(rowToGroup),
    items: itemRows.map(rowToItem),
  };
}

export function getProjectGroup(
  db: SqliteDb,
  scopeKey: string,
  groupId: string,
): ProjectGroup | null {
  const normalizedScope = normalizeProjectOrgScopeKey(scopeKey);
  const row = db
    .prepare(
      `SELECT id, scope_key, name, color, sort_order, collapsed, created_at, updated_at
       FROM project_groups
       WHERE scope_key = ? AND id = ?`,
    )
    .get(normalizedScope, groupId) as DbRow | undefined;
  return row ? rowToGroup(row) : null;
}

export function createProjectGroup(
  db: SqliteDb,
  input: {
    scopeKey: string;
    name: string;
    color?: ProjectGroupColor;
    now?: () => number;
  },
): ProjectGroup {
  const normalizedScope = normalizeProjectOrgScopeKey(input.scopeKey);
  const name = input.name.trim().slice(0, MAX_GROUP_NAME_LENGTH);
  if (!name) throw new Error('group name is required');
  const color: ProjectGroupColor = input.color && isProjectGroupColor(input.color)
    ? input.color
    : 'slate';
  const ts = (input.now ?? Date.now)();
  const id = `grp_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

  const maxRow = db
    .prepare(`SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM project_groups WHERE scope_key = ?`)
    .get(normalizedScope) as DbRow | undefined;
  const nextOrder = Number(maxRow?.max_order ?? -1) + 1;

  db.prepare(
    `INSERT INTO project_groups (id, scope_key, name, color, sort_order, collapsed, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
  ).run(id, normalizedScope, name, color, nextOrder, ts, ts);

  return {
    id,
    scopeKey: normalizedScope,
    name,
    color,
    sortOrder: nextOrder,
    collapsed: false,
    createdAt: ts,
    updatedAt: ts,
  };
}

export function updateProjectGroup(
  db: SqliteDb,
  input: {
    scopeKey: string;
    groupId: string;
    name?: string;
    color?: ProjectGroupColor;
    collapsed?: boolean;
    now?: () => number;
  },
): ProjectGroup | null {
  const normalizedScope = normalizeProjectOrgScopeKey(input.scopeKey);
  const existing = getProjectGroup(db, normalizedScope, input.groupId);
  if (!existing) return null;

  const nextName = input.name !== undefined
    ? input.name.trim().slice(0, MAX_GROUP_NAME_LENGTH)
    : existing.name;
  if (!nextName) throw new Error('group name cannot be empty');

  const nextColor: ProjectGroupColor =
    input.color !== undefined && isProjectGroupColor(input.color)
      ? input.color
      : existing.color;
  const nextCollapsed = input.collapsed !== undefined ? Boolean(input.collapsed) : existing.collapsed;
  const ts = (input.now ?? Date.now)();

  db.prepare(
    `UPDATE project_groups
     SET name = ?, color = ?, collapsed = ?, updated_at = ?
     WHERE scope_key = ? AND id = ?`,
  ).run(nextName, nextColor, nextCollapsed ? 1 : 0, ts, normalizedScope, input.groupId);

  return {
    ...existing,
    name: nextName,
    color: nextColor,
    collapsed: nextCollapsed,
    updatedAt: ts,
  };
}

export function deleteProjectGroup(
  db: SqliteDb,
  scopeKey: string,
  groupId: string,
  now: () => number = Date.now,
): boolean {
  const normalizedScope = normalizeProjectOrgScopeKey(scopeKey);
  const ts = now();
  const tx = db.transaction(() => {
    // Move member projects cleanly back to ungrouped; never delete projects.
    db.prepare(
      `UPDATE project_org_items
       SET group_id = NULL, sort_order = NULL, updated_at = ?
       WHERE scope_key = ? AND group_id = ?`,
    ).run(ts, normalizedScope, groupId);
    const info = db
      .prepare(`DELETE FROM project_groups WHERE scope_key = ? AND id = ?`)
      .run(normalizedScope, groupId);
    return info.changes > 0;
  });
  return tx();
}

export function reorderProjectGroups(
  db: SqliteDb,
  scopeKey: string,
  groupIds: readonly string[],
  now: () => number = Date.now,
): ProjectGroup[] {
  const normalizedScope = normalizeProjectOrgScopeKey(scopeKey);
  const ts = now();
  const existing = getProjectOrganization(db, normalizedScope).groups;
  const existingIds = new Set(existing.map((g) => g.id));
  const seen = new Set<string>();
  const orderedIds: string[] = [];
  for (const id of groupIds) {
    if (existingIds.has(id) && !seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }
  for (const g of existing) {
    if (!seen.has(g.id)) orderedIds.push(g.id);
  }

  const updateStmt = db.prepare(
    `UPDATE project_groups SET sort_order = ?, updated_at = ? WHERE scope_key = ? AND id = ?`,
  );
  const tx = db.transaction(() => {
    orderedIds.forEach((id, index) => {
      updateStmt.run(index, ts, normalizedScope, id);
    });
  });
  tx();

  return getProjectOrganization(db, normalizedScope).groups;
}

export function getProjectOrgItem(
  db: SqliteDb,
  scopeKey: string,
  projectId: string,
): ProjectOrgItem | null {
  const normalizedScope = normalizeProjectOrgScopeKey(scopeKey);
  const row = db
    .prepare(
      `SELECT scope_key, project_id, group_id, sort_order, pinned, task_state, archived_at, updated_at
       FROM project_org_items
       WHERE scope_key = ? AND project_id = ?`,
    )
    .get(normalizedScope, projectId) as DbRow | undefined;
  return row ? rowToItem(row) : null;
}

export function upsertProjectOrgItem(
  db: SqliteDb,
  input: {
    scopeKey: string;
    projectId: string;
    groupId?: string | null;
    sortOrder?: number | null;
    pinned?: boolean;
    taskState?: ProjectTaskState;
    archived?: boolean;
    now?: () => number;
  },
): ProjectOrgItem {
  const normalizedScope = normalizeProjectOrgScopeKey(input.scopeKey);
  const projectId = input.projectId.trim();
  if (!projectId) throw new Error('projectId is required');
  const ts = (input.now ?? Date.now)();

  const existing = getProjectOrgItem(db, normalizedScope, projectId);

  let nextGroupId = input.groupId !== undefined ? input.groupId : (existing?.groupId ?? null);
  if (nextGroupId !== null) {
    const group = getProjectGroup(db, normalizedScope, nextGroupId);
    if (!group) {
      throw new Error('target group not found');
    }
  }

  let nextArchivedAt = existing?.archivedAt ?? null;
  if (input.archived === true) {
    nextArchivedAt = existing?.archivedAt ?? ts;
  } else if (input.archived === false) {
    nextArchivedAt = null;
  }

  let nextPinned = input.pinned !== undefined ? Boolean(input.pinned) : (existing?.pinned ?? false);
  // Archiving a project clears its pinned focus mark (so archived rows never
  // remain stuck in the active focus zone). Pinning an archived project
  // automatically unarchives it.
  if (input.archived === true) {
    nextPinned = false;
  } else if (input.pinned === true && nextArchivedAt !== null) {
    nextArchivedAt = null;
  }

  const nextTaskState: ProjectTaskState =
    input.taskState !== undefined && isProjectTaskState(input.taskState)
      ? input.taskState
      : (existing?.taskState ?? 'none');

  let nextSortOrder =
    input.sortOrder !== undefined ? input.sortOrder : (existing?.sortOrder ?? null);
  // Moving into a different group without specifying sortOrder puts the item at
  // the top or appends cleanly after existing ordered items in that group.
  if (
    input.groupId !== undefined &&
    input.groupId !== (existing?.groupId ?? null) &&
    input.sortOrder === undefined
  ) {
    const maxRow =
      nextGroupId === null
        ? (db
            .prepare(
              `SELECT COALESCE(MAX(sort_order), -1) AS max_order
               FROM project_org_items
               WHERE scope_key = ? AND group_id IS NULL`,
            )
            .get(normalizedScope) as DbRow | undefined)
        : (db
            .prepare(
              `SELECT COALESCE(MAX(sort_order), -1) AS max_order
               FROM project_org_items
               WHERE scope_key = ? AND group_id = ?`,
            )
            .get(normalizedScope, nextGroupId) as DbRow | undefined);
    nextSortOrder = Number(maxRow?.max_order ?? -1) + 1;
  }

  db.prepare(
    `INSERT INTO project_org_items (
       scope_key, project_id, group_id, sort_order, pinned, task_state, archived_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(scope_key, project_id) DO UPDATE SET
       group_id = excluded.group_id,
       sort_order = excluded.sort_order,
       pinned = excluded.pinned,
       task_state = excluded.task_state,
       archived_at = excluded.archived_at,
       updated_at = excluded.updated_at`,
  ).run(
    normalizedScope,
    projectId,
    nextGroupId,
    nextSortOrder,
    nextPinned ? 1 : 0,
    nextTaskState,
    nextArchivedAt,
    ts,
  );

  return {
    scopeKey: normalizedScope,
    projectId,
    groupId: nextGroupId,
    sortOrder: nextSortOrder,
    pinned: nextPinned,
    taskState: nextTaskState,
    archivedAt: nextArchivedAt,
    updatedAt: ts,
  };
}

export function reorderProjectOrgItems(
  db: SqliteDb,
  input: {
    scopeKey: string;
    groupId: string | null;
    projectIds: readonly string[];
    now?: () => number;
  },
): ProjectOrgItem[] {
  const normalizedScope = normalizeProjectOrgScopeKey(input.scopeKey);
  const ts = (input.now ?? Date.now)();
  if (input.groupId !== null) {
    const group = getProjectGroup(db, normalizedScope, input.groupId);
    if (!group) throw new Error('target group not found');
  }

  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const rawId of input.projectIds) {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (id && !seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
    }
  }

  const tx = db.transaction(() => {
    uniqueIds.forEach((projectId, index) => {
      const existing = getProjectOrgItem(db, normalizedScope, projectId);
      // Dropping a project into an active group/ungrouped container also
      // unarchives it if it was previously archived.
      db.prepare(
        `INSERT INTO project_org_items (
           scope_key, project_id, group_id, sort_order, pinned, task_state, archived_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
         ON CONFLICT(scope_key, project_id) DO UPDATE SET
           group_id = excluded.group_id,
           sort_order = excluded.sort_order,
           archived_at = NULL,
           updated_at = excluded.updated_at`,
      ).run(
        normalizedScope,
        projectId,
        input.groupId,
        index,
        existing?.pinned ? 1 : 0,
        existing?.taskState ?? 'none',
        ts,
      );
    });
  });
  tx();

  return getProjectOrganization(db, normalizedScope).items;
}

export function batchUpdateProjectOrgItems(
  db: SqliteDb,
  input: {
    scopeKey: string;
    projectIds: readonly string[];
    groupId?: string | null;
    pinned?: boolean;
    taskState?: ProjectTaskState;
    archived?: boolean;
    now?: () => number;
  },
): ProjectOrgItem[] {
  const normalizedScope = normalizeProjectOrgScopeKey(input.scopeKey);
  if (input.groupId !== undefined && input.groupId !== null) {
    const group = getProjectGroup(db, normalizedScope, input.groupId);
    if (!group) throw new Error('target group not found');
  }
  const tx = db.transaction(() => {
    for (const rawId of input.projectIds) {
      const projectId = typeof rawId === 'string' ? rawId.trim() : '';
      if (!projectId) continue;
      upsertProjectOrgItem(db, {
        scopeKey: normalizedScope,
        projectId,
        ...(input.groupId !== undefined ? { groupId: input.groupId } : {}),
        ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
        ...(input.taskState !== undefined ? { taskState: input.taskState } : {}),
        ...(input.archived !== undefined ? { archived: input.archived } : {}),
        ...(input.now !== undefined ? { now: input.now } : {}),
      });
    }
  });
  tx();
  return getProjectOrganization(db, normalizedScope).items;
}
