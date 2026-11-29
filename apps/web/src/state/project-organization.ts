import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PROJECT_GROUP_COLORS,
  type ProjectDisplayStatus,
  type ProjectGroup,
  type ProjectGroupColor,
  type ProjectGroupResponse,
  type ProjectGroupsResponse,
  type ProjectOrgItem,
  type ProjectOrgItemResponse,
  type ProjectOrgItemsResponse,
  type ProjectOrganizationResponse,
  type ProjectTaskState,
  type WorkspaceCollabContext,
} from '@open-design/contracts';
import { compareRecentProjects } from '../lib/project-order';
import type { Project } from '../types';

export const PROJECT_GROUP_COLOR_SWATCH: Record<ProjectGroupColor, string> = {
  slate: '#8b949e',
  blue: '#3b82f6',
  violet: '#8b5cf6',
  emerald: '#10b981',
  amber: '#f59e0b',
  rose: '#f43f5e',
  cyan: '#06b6d4',
};

export const PROJECT_TASK_STATE_COLOR: Record<Exclude<ProjectTaskState, 'none'>, string> = {
  todo: '#f59e0b',
  doing: '#3b82f6',
  done: '#10b981',
};

export function projectOrgScopeKey(context: WorkspaceCollabContext | null | undefined): string {
  if (!context?.workspaceId) return 'local';
  const memberId = context.workspaceMemberId?.trim();
  return memberId ? `${context.workspaceId}:${memberId}` : context.workspaceId;
}

function isLiveFocusStatus(status: ProjectDisplayStatus | undefined): boolean {
  return status === 'running' || status === 'queued' || status === 'awaiting_input';
}

export function sortProjectsInContainer(
  projects: readonly Project[],
  itemsById: ReadonlyMap<string, ProjectOrgItem>,
): Project[] {
  return [...projects].sort((a, b) => {
    const orderA = itemsById.get(a.id)?.sortOrder;
    const orderB = itemsById.get(b.id)?.sortOrder;
    const hasA = typeof orderA === 'number' && Number.isFinite(orderA);
    const hasB = typeof orderB === 'number' && Number.isFinite(orderB);
    if (hasA && hasB && orderA !== orderB) return orderA - orderB;
    if (hasA !== hasB) return hasA ? -1 : 1;
    return compareRecentProjects(a, b);
  });
}

export interface ProjectGroupBucket {
  group: ProjectGroup;
  projects: Project[];
  liveActiveCount: number;
}

export interface PartitionedProjectsByOrg {
  focused: Project[];
  groupBuckets: ProjectGroupBucket[];
  ungrouped: Project[];
  archived: Project[];
}

export function partitionProjectsByOrg(input: {
  projects: readonly Project[];
  groups: readonly ProjectGroup[];
  itemsById: ReadonlyMap<string, ProjectOrgItem>;
  runStatusByProjectId?: ReadonlyMap<string, ProjectDisplayStatus>;
}): PartitionedProjectsByOrg {
  const { projects, groups, itemsById, runStatusByProjectId } = input;
  const validGroupIds = new Set(groups.map((g) => g.id));
  const byGroup = new Map<string, Project[]>();
  for (const g of groups) byGroup.set(g.id, []);

  const ungroupedRaw: Project[] = [];
  const archivedRaw: Project[] = [];
  const focusedRaw: Project[] = [];

  for (const project of projects) {
    const item = itemsById.get(project.id);
    if (item?.archivedAt != null) {
      archivedRaw.push(project);
      continue;
    }

    // Pinned projects move up into the top Pinned section and are NOT
    // duplicated in their original group/ungrouped list below. Their `groupId`
    // stays intact so the Pinned card displays its origin folder and unpinning
    // restores it right back to its group.
    if (item?.pinned === true) {
      focusedRaw.push(project);
      continue;
    }

    if (item?.groupId && validGroupIds.has(item.groupId)) {
      byGroup.get(item.groupId)!.push(project);
    } else {
      ungroupedRaw.push(project);
    }
  }

  const focused = [...focusedRaw].sort((a, b) => {
    const statusA = runStatusByProjectId?.get(a.id);
    const statusB = runStatusByProjectId?.get(b.id);
    const liveA = isLiveFocusStatus(statusA) ? 1 : 0;
    const liveB = isLiveFocusStatus(statusB) ? 1 : 0;
    if (liveA !== liveB) return liveB - liveA;
    return compareRecentProjects(a, b);
  });

  const sortedGroups = [...groups].sort((a, b) =>
    a.sortOrder !== b.sortOrder ? a.sortOrder - b.sortOrder : a.createdAt - b.createdAt,
  );

  const groupBuckets: ProjectGroupBucket[] = sortedGroups.map((group) => {
    const members = sortProjectsInContainer(byGroup.get(group.id) ?? [], itemsById);
    const liveActiveCount = members.reduce(
      (count, p) => count + (isLiveFocusStatus(runStatusByProjectId?.get(p.id)) ? 1 : 0),
      0,
    );
    return { group, projects: members, liveActiveCount };
  });

  const ungrouped = sortProjectsInContainer(ungroupedRaw, itemsById);

  const archived = [...archivedRaw].sort((a, b) => {
    const atA = itemsById.get(a.id)?.archivedAt ?? 0;
    const atB = itemsById.get(b.id)?.archivedAt ?? 0;
    if (atA !== atB) return atB - atA;
    return compareRecentProjects(a, b);
  });

  return { focused, groupBuckets, ungrouped, archived };
}

export async function fetchProjectOrganization(
  scopeKey: string,
): Promise<ProjectOrganizationResponse | null> {
  try {
    const resp = await fetch(`/api/project-org?scopeKey=${encodeURIComponent(scopeKey)}`);
    if (!resp.ok) return null;
    const json = (await resp.json()) as Partial<ProjectOrganizationResponse>;
    return {
      scopeKey: typeof json.scopeKey === 'string' ? json.scopeKey : scopeKey,
      groups: Array.isArray(json.groups) ? json.groups : [],
      items: Array.isArray(json.items) ? json.items : [],
    };
  } catch {
    return null;
  }
}

export interface ProjectOrganizationController {
  scopeKey: string;
  loaded: boolean;
  lastError: string | null;
  clearError: () => void;
  groups: ProjectGroup[];
  groupsById: ReadonlyMap<string, ProjectGroup>;
  itemsById: ReadonlyMap<string, ProjectOrgItem>;
  createGroup: (name: string, color?: ProjectGroupColor) => Promise<ProjectGroup | null>;
  renameGroup: (groupId: string, name: string) => Promise<void>;
  setGroupColor: (groupId: string, color: ProjectGroupColor) => Promise<void>;
  setGroupCollapsed: (groupId: string, collapsed: boolean) => Promise<void>;
  toggleGroupCollapsed: (groupId: string) => Promise<void>;
  deleteGroup: (groupId: string) => Promise<void>;
  reorderGroups: (groupIds: string[]) => Promise<void>;
  moveProjectToGroup: (projectId: string, groupId: string | null) => Promise<void>;
  reorderProjectsInContainer: (groupId: string | null, projectIds: string[]) => Promise<void>;
  setProjectPinned: (projectId: string, pinned: boolean) => Promise<void>;
  setProjectTaskState: (projectId: string, taskState: ProjectTaskState) => Promise<void>;
  archiveProject: (projectId: string) => Promise<void>;
  unarchiveProject: (projectId: string) => Promise<void>;
  batchArchive: (projectIds: string[]) => Promise<void>;
  batchUnarchive: (projectIds: string[]) => Promise<void>;
  batchMoveToGroup: (projectIds: string[], groupId: string | null) => Promise<void>;
}

function makeDefaultItem(scopeKey: string, projectId: string): ProjectOrgItem {
  return {
    scopeKey,
    projectId,
    groupId: null,
    sortOrder: null,
    pinned: false,
    taskState: 'none',
    archivedAt: null,
    updatedAt: Date.now(),
  };
}

interface CachedProjectOrgSnapshot {
  groups: ProjectGroup[];
  items: ProjectOrgItem[];
}

const ORG_STORAGE_PREFIX = 'od.projectOrg.v1:';
const orgMemoryCache = new Map<string, CachedProjectOrgSnapshot>();

export function resetProjectOrgCache(): void {
  orgMemoryCache.clear();
}

function readCachedProjectOrg(scopeKey: string): CachedProjectOrgSnapshot | null {
  const mem = orgMemoryCache.get(scopeKey);
  if (mem) return mem;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${ORG_STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedProjectOrgSnapshot>;
    if (!Array.isArray(parsed.groups) || !Array.isArray(parsed.items)) return null;
    const snapshot: CachedProjectOrgSnapshot = {
      groups: parsed.groups,
      items: parsed.items,
    };
    orgMemoryCache.set(scopeKey, snapshot);
    return snapshot;
  } catch {
    return null;
  }
}

function writeCachedProjectOrg(scopeKey: string, snapshot: CachedProjectOrgSnapshot): void {
  orgMemoryCache.set(scopeKey, snapshot);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${ORG_STORAGE_PREFIX}${scopeKey}`, JSON.stringify(snapshot));
  } catch {
    // Private mode / quota exceeded: memory cache still prevents unmount flicker.
  }
}

export function useProjectOrganization(
  workspaceContext: WorkspaceCollabContext | null | undefined,
): ProjectOrganizationController {
  const scopeKey = projectOrgScopeKey(workspaceContext);
  const [groups, setGroups] = useState<ProjectGroup[]>(
    () => readCachedProjectOrg(scopeKey)?.groups ?? [],
  );
  const [items, setItems] = useState<ProjectOrgItem[]>(
    () => readCachedProjectOrg(scopeKey)?.items ?? [],
  );
  const [loadedScope, setLoadedScope] = useState<string | null>(
    () => (readCachedProjectOrg(scopeKey) ? scopeKey : null),
  );
  const [lastError, setLastError] = useState<string | null>(null);
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const latestStateRef = useRef<CachedProjectOrgSnapshot>({ groups, items });
  latestStateRef.current = { groups, items };

  const commitGroups = useCallback((updater: (prev: ProjectGroup[]) => ProjectGroup[]) => {
    setGroups((prev) => {
      const next = updater(prev);
      latestStateRef.current = { groups: next, items: latestStateRef.current.items };
      writeCachedProjectOrg(scopeRef.current, latestStateRef.current);
      return next;
    });
  }, []);

  const commitItems = useCallback((updater: (prev: ProjectOrgItem[]) => ProjectOrgItem[]) => {
    setItems((prev) => {
      const next = updater(prev);
      latestStateRef.current = { groups: latestStateRef.current.groups, items: next };
      writeCachedProjectOrg(scopeRef.current, latestStateRef.current);
      return next;
    });
  }, []);

  const clearError = useCallback(() => setLastError(null), []);

  const reportWriteFailure = useCallback((op: string, status?: number, detail?: string) => {
    const message =
      status === 404
        ? `${op} failed (404): daemon needs restart to enable /api/project-org`
        : `${op} failed${status ? ` (${status})` : ''}${detail ? `: ${detail}` : ''}`;
    console.error('[project-org]', message);
    setLastError(message);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const cached = readCachedProjectOrg(scopeKey);
    if (cached) {
      setGroups(cached.groups);
      setItems(cached.items);
      latestStateRef.current = cached;
      setLoadedScope(scopeKey);
    } else {
      setGroups([]);
      setItems([]);
      latestStateRef.current = { groups: [], items: [] };
    }
    setLastError(null);
    void fetchProjectOrganization(scopeKey).then((data) => {
      if (!data || cancelled || scopeRef.current !== scopeKey) return;
      const snapshot: CachedProjectOrgSnapshot = { groups: data.groups, items: data.items };
      writeCachedProjectOrg(scopeKey, snapshot);
      latestStateRef.current = snapshot;
      setGroups(data.groups);
      setItems(data.items);
      setLoadedScope(scopeKey);
    });
    return () => {
      cancelled = true;
    };
  }, [scopeKey]);

  const groupsById = useMemo(
    () => new Map(groups.map((g) => [g.id, g] as const)),
    [groups],
  );
  const itemsById = useMemo(
    () => new Map(items.map((item) => [item.projectId, item] as const)),
    [items],
  );

  const upsertLocalItem = useCallback(
    (projectId: string, updater: (prev: ProjectOrgItem) => ProjectOrgItem) => {
      commitItems((prev) => {
        const idx = prev.findIndex((i) => i.projectId === projectId);
        const base = idx >= 0 ? prev[idx]! : makeDefaultItem(scopeRef.current, projectId);
        const next = updater(base);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = next;
          return copy;
        }
        return [...prev, next];
      });
    },
    [commitItems],
  );

  const refreshFromServer = useCallback(async (targetScope: string) => {
    const data = await fetchProjectOrganization(targetScope);
    if (!data || scopeRef.current !== targetScope) return;
    const snapshot: CachedProjectOrgSnapshot = { groups: data.groups, items: data.items };
    writeCachedProjectOrg(targetScope, snapshot);
    latestStateRef.current = snapshot;
    setGroups(data.groups);
    setItems(data.items);
  }, []);

  const createGroup = useCallback(
    async (name: string, color?: ProjectGroupColor): Promise<ProjectGroup | null> => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const activeScope = scopeRef.current;
      const chosenColor: ProjectGroupColor =
        color && (PROJECT_GROUP_COLORS as readonly string[]).includes(color)
          ? color
          : PROJECT_GROUP_COLORS[groups.length % PROJECT_GROUP_COLORS.length] ?? 'slate';
      try {
        const resp = await fetch('/api/project-org/groups', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scopeKey: activeScope, name: trimmed, color: chosenColor }),
        });
        if (!resp.ok) {
          reportWriteFailure('createGroup', resp.status);
          return null;
        }
        const json = (await resp.json()) as ProjectGroupResponse;
        if (json.group && scopeRef.current === activeScope) {
          setLastError(null);
          commitGroups((prev) => [...prev, json.group]);
          return json.group;
        }
        reportWriteFailure('createGroup', resp.status, 'empty response');
        return null;
      } catch (err) {
        reportWriteFailure('createGroup', undefined, err instanceof Error ? err.message : String(err));
        return null;
      }
    },
    [commitGroups, groups.length, reportWriteFailure],
  );

  const patchGroup = useCallback(
    async (
      groupId: string,
      patch: { name?: string; color?: ProjectGroupColor; collapsed?: boolean },
    ) => {
      const activeScope = scopeRef.current;
      commitGroups((prev) =>
        prev.map((g) => (g.id === groupId ? { ...g, ...patch, updatedAt: Date.now() } : g)),
      );
      try {
        const resp = await fetch(`/api/project-org/groups/${encodeURIComponent(groupId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scopeKey: activeScope, ...patch }),
        });
        if (resp.ok) {
          const json = (await resp.json()) as ProjectGroupResponse;
          if (json.group && scopeRef.current === activeScope) {
            commitGroups((prev) => prev.map((g) => (g.id === groupId ? json.group : g)));
          }
        } else {
          await refreshFromServer(activeScope);
        }
      } catch {
        await refreshFromServer(activeScope);
      }
    },
    [commitGroups, refreshFromServer],
  );

  const renameGroup = useCallback(
    async (groupId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      await patchGroup(groupId, { name: trimmed });
    },
    [patchGroup],
  );

  const setGroupColor = useCallback(
    async (groupId: string, color: ProjectGroupColor) => {
      await patchGroup(groupId, { color });
    },
    [patchGroup],
  );

  const setGroupCollapsed = useCallback(
    async (groupId: string, collapsed: boolean) => {
      await patchGroup(groupId, { collapsed });
    },
    [patchGroup],
  );

  const toggleGroupCollapsed = useCallback(
    async (groupId: string) => {
      const existing = groupsById.get(groupId);
      if (!existing) return;
      await patchGroup(groupId, { collapsed: !existing.collapsed });
    },
    [groupsById, patchGroup],
  );

  const deleteGroup = useCallback(
    async (groupId: string) => {
      const activeScope = scopeRef.current;
      commitGroups((prev) => prev.filter((g) => g.id !== groupId));
      commitItems((prev) =>
        prev.map((item) =>
          item.groupId === groupId ? { ...item, groupId: null, sortOrder: null } : item,
        ),
      );
      try {
        const resp = await fetch(
          `/api/project-org/groups/${encodeURIComponent(groupId)}?scopeKey=${encodeURIComponent(activeScope)}`,
          { method: 'DELETE' },
        );
        if (!resp.ok) await refreshFromServer(activeScope);
      } catch {
        await refreshFromServer(activeScope);
      }
    },
    [commitGroups, commitItems, refreshFromServer],
  );

  const reorderGroups = useCallback(
    async (groupIds: string[]) => {
      const activeScope = scopeRef.current;
      commitGroups((prev) => {
        const byId = new Map(prev.map((g) => [g.id, g]));
        const next: ProjectGroup[] = [];
        const seen = new Set<string>();
        groupIds.forEach((id) => {
          const g = byId.get(id);
          if (g && !seen.has(id)) {
            seen.add(id);
            next.push({ ...g, sortOrder: next.length });
          }
        });
        prev.forEach((g) => {
          if (!seen.has(g.id)) next.push({ ...g, sortOrder: next.length });
        });
        return next;
      });
      try {
        const resp = await fetch('/api/project-org/groups/reorder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scopeKey: activeScope, groupIds }),
        });
        if (resp.ok) {
          const json = (await resp.json()) as ProjectGroupsResponse;
          if (Array.isArray(json.groups) && scopeRef.current === activeScope) {
            commitGroups(() => json.groups);
          }
        } else {
          await refreshFromServer(activeScope);
        }
      } catch {
        await refreshFromServer(activeScope);
      }
    },
    [commitGroups, refreshFromServer],
  );

  const patchItem = useCallback(
    async (
      projectId: string,
      patch: {
        groupId?: string | null;
        sortOrder?: number | null;
        pinned?: boolean;
        taskState?: ProjectTaskState;
        archived?: boolean;
      },
    ) => {
      const activeScope = scopeRef.current;
      const now = Date.now();
      upsertLocalItem(projectId, (prev) => {
        let archivedAt = prev.archivedAt;
        if (patch.archived === true) archivedAt = prev.archivedAt ?? now;
        else if (patch.archived === false) archivedAt = null;

        let pinned = patch.pinned !== undefined ? patch.pinned : prev.pinned;
        if (patch.archived === true) pinned = false;
        else if (patch.pinned === true && archivedAt !== null) archivedAt = null;

        return {
          ...prev,
          ...(patch.groupId !== undefined ? { groupId: patch.groupId } : {}),
          ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
          pinned,
          taskState: patch.taskState !== undefined ? patch.taskState : prev.taskState,
          archivedAt,
          updatedAt: now,
        };
      });

      try {
        const resp = await fetch(`/api/project-org/items/${encodeURIComponent(projectId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scopeKey: activeScope, ...patch }),
        });
        if (resp.ok) {
          const json = (await resp.json()) as ProjectOrgItemResponse;
          if (json.item && scopeRef.current === activeScope) {
            setLastError(null);
            upsertLocalItem(projectId, () => json.item);
          }
        } else {
          reportWriteFailure('updateItem', resp.status);
          await refreshFromServer(activeScope);
        }
      } catch (err) {
        reportWriteFailure('updateItem', undefined, err instanceof Error ? err.message : String(err));
        await refreshFromServer(activeScope);
      }
    },
    [refreshFromServer, reportWriteFailure, upsertLocalItem],
  );

  const moveProjectToGroup = useCallback(
    async (projectId: string, groupId: string | null) => {
      await patchItem(projectId, { groupId, archived: false });
    },
    [patchItem],
  );

  const reorderProjectsInContainer = useCallback(
    async (groupId: string | null, projectIds: string[]) => {
      const activeScope = scopeRef.current;
      const now = Date.now();
      commitItems((prev) => {
        const map = new Map(prev.map((i) => [i.projectId, i]));
        projectIds.forEach((projectId, index) => {
          const existing = map.get(projectId) ?? makeDefaultItem(activeScope, projectId);
          map.set(projectId, {
            ...existing,
            groupId,
            sortOrder: index,
            archivedAt: null,
            updatedAt: now,
          });
        });
        return [...map.values()];
      });
      try {
        const resp = await fetch('/api/project-org/items/reorder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scopeKey: activeScope, groupId, projectIds }),
        });
        if (resp.ok) {
          const json = (await resp.json()) as ProjectOrgItemsResponse;
          if (Array.isArray(json.items) && scopeRef.current === activeScope) {
            setLastError(null);
            commitItems(() => json.items);
          }
        } else {
          reportWriteFailure('reorderItems', resp.status);
          await refreshFromServer(activeScope);
        }
      } catch (err) {
        reportWriteFailure('reorderItems', undefined, err instanceof Error ? err.message : String(err));
        await refreshFromServer(activeScope);
      }
    },
    [commitItems, refreshFromServer, reportWriteFailure],
  );

  const setProjectPinned = useCallback(
    async (projectId: string, pinned: boolean) => {
      await patchItem(projectId, { pinned });
    },
    [patchItem],
  );

  const setProjectTaskState = useCallback(
    async (projectId: string, taskState: ProjectTaskState) => {
      await patchItem(projectId, { taskState });
    },
    [patchItem],
  );

  const archiveProject = useCallback(
    async (projectId: string) => {
      await patchItem(projectId, { archived: true });
    },
    [patchItem],
  );

  const unarchiveProject = useCallback(
    async (projectId: string) => {
      await patchItem(projectId, { archived: false });
    },
    [patchItem],
  );

  const batchPatch = useCallback(
    async (
      projectIds: string[],
      patch: {
        groupId?: string | null;
        pinned?: boolean;
        taskState?: ProjectTaskState;
        archived?: boolean;
      },
    ) => {
      if (projectIds.length === 0) return;
      const activeScope = scopeRef.current;
      const now = Date.now();
      commitItems((prev) => {
        const map = new Map(prev.map((i) => [i.projectId, i]));
        for (const projectId of projectIds) {
          const base = map.get(projectId) ?? makeDefaultItem(activeScope, projectId);
          let archivedAt = base.archivedAt;
          if (patch.archived === true) archivedAt = base.archivedAt ?? now;
          else if (patch.archived === false) archivedAt = null;
          let pinned = patch.pinned !== undefined ? patch.pinned : base.pinned;
          if (patch.archived === true) pinned = false;
          map.set(projectId, {
            ...base,
            ...(patch.groupId !== undefined ? { groupId: patch.groupId } : {}),
            pinned,
            taskState: patch.taskState !== undefined ? patch.taskState : base.taskState,
            archivedAt,
            updatedAt: now,
          });
        }
        return [...map.values()];
      });
      try {
        const resp = await fetch('/api/project-org/items/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scopeKey: activeScope, projectIds, ...patch }),
        });
        if (resp.ok) {
          const json = (await resp.json()) as ProjectOrgItemsResponse;
          if (Array.isArray(json.items) && scopeRef.current === activeScope) {
            setLastError(null);
            commitItems(() => json.items);
          }
        } else {
          reportWriteFailure('batchUpdate', resp.status);
          await refreshFromServer(activeScope);
        }
      } catch (err) {
        reportWriteFailure('batchUpdate', undefined, err instanceof Error ? err.message : String(err));
        await refreshFromServer(activeScope);
      }
    },
    [commitItems, refreshFromServer, reportWriteFailure],
  );

  const batchArchive = useCallback(
    async (projectIds: string[]) => {
      await batchPatch(projectIds, { archived: true });
    },
    [batchPatch],
  );

  const batchUnarchive = useCallback(
    async (projectIds: string[]) => {
      await batchPatch(projectIds, { archived: false });
    },
    [batchPatch],
  );

  const batchMoveToGroup = useCallback(
    async (projectIds: string[], groupId: string | null) => {
      await batchPatch(projectIds, { groupId, archived: false });
    },
    [batchPatch],
  );

  return useMemo(
    () => ({
      scopeKey,
      loaded: loadedScope === scopeKey,
      lastError,
      clearError,
      groups,
      groupsById,
      itemsById,
      createGroup,
      renameGroup,
      setGroupColor,
      setGroupCollapsed,
      toggleGroupCollapsed,
      deleteGroup,
      reorderGroups,
      moveProjectToGroup,
      reorderProjectsInContainer,
      setProjectPinned,
      setProjectTaskState,
      archiveProject,
      unarchiveProject,
      batchArchive,
      batchUnarchive,
      batchMoveToGroup,
    }),
    [
      scopeKey,
      loadedScope,
      lastError,
      clearError,
      groups,
      groupsById,
      itemsById,
      createGroup,
      renameGroup,
      setGroupColor,
      setGroupCollapsed,
      toggleGroupCollapsed,
      deleteGroup,
      reorderGroups,
      moveProjectToGroup,
      reorderProjectsInContainer,
      setProjectPinned,
      setProjectTaskState,
      archiveProject,
      unarchiveProject,
      batchArchive,
      batchUnarchive,
      batchMoveToGroup,
    ],
  );
}
