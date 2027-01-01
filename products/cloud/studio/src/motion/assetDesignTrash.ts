import { useLayoutEffect, useMemo, useReducer, useSyncExternalStore } from 'react';
import type { DesignProject } from '../../../shared/design-project';
import {
  createDesignCloudClient, DesignCloudApiError, resolveDesignCloudRuntime,
  type DesignTrashedProjectSummary,
} from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import { DesignApiError, designClient } from '../design/designClient';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch, subscribePrivateCacheInvalidation } from './swrCache';

export type AssetDesignProject = Omit<DesignProject, 'scenario'> & { scenario: DesignProject['scenario'] | undefined };
export type TrashedDesign = DesignTrashedProjectSummary & { id: string };
export type AssetDesignTrash = ReturnType<typeof useAssetDesignTrash>;

export const designTrashWarning = 'Published public links will stop working. Restoring a design project will not restore its links. Publish again to create new links.';

export class UnconfirmedDesignChange extends Error {
  constructor() {
    super('Could not confirm the change. Check the refreshed list before trying again.');
  }
}

function workspaceRows<T extends { workspaceId: string; projectId: string }>(rows: T[], workspaceId: string) {
  const seen = new Set<string>();
  return rows.filter(row => {
    if (row.workspaceId !== workspaceId) return false;
    if (!row.projectId || seen.has(row.projectId)) throw new Error('Invalid design project list.');
    seen.add(row.projectId);
    return true;
  });
}

export function useAssetDesignTrash(workspaceId: string, userId: string, readOnly: boolean, localId: string) {
  const cloudDiskless = useCloudDisklessMode();
  const designEnabled = useCloudFeatureEnabled('designStudio');
  const remoteEnabled = useCloudFeatureEnabled('opendesignCloud');
  const remote = cloudDiskless && remoteEnabled;
  const [membershipVersion, resetMembership] = useReducer(version => version + 1, 0);
  const epoch = useSyncExternalStore(subscribePrivateCacheInvalidation, getPrivateStorageEpoch, getPrivateStorageEpoch);
  const key = JSON.stringify([localId, workspaceId, userId, readOnly, epoch, designEnabled, remote, membershipVersion]);
  const scope = useMemo(() => {
    let mounted = false;
    const isCurrent = () => mounted && isCurrentPrivateStorageEpoch(epoch);
    // Bind each rendered object to its original operation and deletion generation.
    // Reusing an id across scopes cannot transfer permission.
    const allowed = new WeakMap<AssetDesignProject | TrashedDesign, string | null>();
    const scenarios = new Map<string, DesignProject['scenario']>();
    const pending = new Set<string>();
    let client: ReturnType<typeof createDesignCloudClient> | undefined;

    async function connect() {
      const runtime = await resolveDesignCloudRuntime({ expectedUserId: userId });
      if (!isCurrent() || !userId || !workspaceId || runtime?.workspaceId !== workspaceId || !runtime.workspaceMemberId) {
        throw new Error('Design workspace changed. Reload the library.');
      }
      if (client && client.workspaceMemberId !== runtime.workspaceMemberId) {
        // Retire callbacks immediately. A new scope reloads both catalogs and clears selections.
        mounted = false;
        resetMembership();
        throw new Error('Design workspace changed. Reload the library.');
      }
      client ??= createDesignCloudClient(workspaceId, undefined, runtime.workspaceMemberId);
      return client;
    }

    async function listActive(): Promise<AssetDesignProject[]> {
      if (!designEnabled) return [];
      if (!remote) {
        const { projects } = await designClient.listProjects();
        for (const project of projects) {
          if (project.isOwner !== false && project.canManageProject !== false) allowed.set(project, null);
        }
        return projects;
      }
      if (!workspaceId || !userId) return [];
      const api = await connect();
      // The card catalog supplies scenarios, creator profiles and signed thumbnail URLs.
      const [rows, catalog] = await Promise.all([
        api.listWorkspaceProjects(),
        designClient.listProjects().catch(() => ({ projects: [] })),
      ]);
      const cards = new Map(catalog.projects.map(card => [card.id, card]));
      return workspaceRows(rows, workspaceId).map(row => {
        const card = cards.get(row.projectId);
        const isOwner = row.isOwner && row.ownerMemberId === api.workspaceMemberId;
        if (card) scenarios.set(row.projectId, card.scenario);
        const project: AssetDesignProject = {
          scenario: scenarios.get(row.projectId), source: 'blank', designSystemId: null, versionLabel: null,
          ...card, id: row.projectId, title: row.title, visibility: row.visibility,
          entry: row.entryPath, templateId: row.templateId, revision: row.headRevision, versionId: row.currentVersionId,
          createdAt: Date.parse(row.createdAt), updatedAt: Date.parse(row.updatedAt), trashedAt: null,
          isOwner, writable: row.capabilities.canWrite,
          canManageProject: isOwner && row.capabilities.canManageProject === true,
        };
        if (project.canManageProject) allowed.set(project, null);
        return project;
      });
    }

    async function listTrash(): Promise<TrashedDesign[]> {
      if (!designEnabled) return [];
      if (!remote) {
        const { projects } = await designClient.listProjects({ trashed: true });
        return projects.map(({ id, title, trashedAt, isOwner, canManageProject }) => {
          const deletedAt = trashedAt == null ? '' : new Date(trashedAt).toISOString();
          const project = {
            id, projectId: id, workspaceId, title, deletedAt,
            canManageProject: isOwner !== false && canManageProject !== false && Boolean(deletedAt),
          };
          if (project.canManageProject) allowed.set(project, deletedAt);
          return project;
        });
      }
      if (!workspaceId || !userId) return [];
      const rows = await (await connect()).listTrashedProjects();
      return workspaceRows(rows, workspaceId).map(row => {
        const canManageProject = row.canManageProject === true && Boolean(row.deletedAt?.trim());
        const project = { ...row, id: row.projectId, canManageProject };
        if (canManageProject) allowed.set(project, row.deletedAt);
        return project;
      });
    }

    async function change(project: AssetDesignProject | TrashedDesign | undefined) {
      const deletedAt = project && allowed.get(project);
      if (!isCurrent() || readOnly || !project || deletedAt === undefined || pending.has(project.id)) {
        throw new Error('Project unavailable or already being updated. Refresh the library.');
      }
      const id = project.id;
      pending.add(id);
      allowed.delete(project);
      try {
        const restore = deletedAt !== null;
        if (!remote) {
          if (restore) await designClient.restoreProject(id);
          else await designClient.trashProject(id);
          return;
        }
        if (!client) throw new UnconfirmedDesignChange();
        const signal = AbortSignal.timeout(30_000);
        const result = restore ? await client.restoreProject(id, deletedAt, signal) : await client.trashProject(id, signal);
        if (result.workspaceId !== workspaceId || result.projectId !== id ||
            (restore ? result.action !== 'restore' || result.deletedAt !== null : result.action !== 'trash' || !result.deletedAt?.trim())) {
          throw new UnconfirmedDesignChange();
        }
      } catch (error) {
        if ((error instanceof DesignApiError || (error instanceof DesignCloudApiError && !error.applied)) &&
            error.status < 500 && error.status !== 408) throw error;
        throw new UnconfirmedDesignChange();
      } finally {
        pending.delete(id);
      }
    }

    function mount() {
      mounted = true;
      return () => { mounted = false; };
    }
    return { key, remote, isCurrent, listActive, listTrash, change, mount };
  }, [key, workspaceId, userId, readOnly, epoch, designEnabled, remote]);
  useLayoutEffect(() => scope.mount(), [scope]);
  return scope;
}
