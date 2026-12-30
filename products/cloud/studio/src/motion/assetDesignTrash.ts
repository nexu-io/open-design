import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import type { DesignProject } from '../../../shared/design-project';
import {
  createDesignCloudClient, DesignCloudApiError, resolveDesignCloudRuntime,
  type DesignTrashedProjectSummary,
} from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import { designClient } from '../design/designClient';
import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch, subscribePrivateCacheInvalidation } from './swrCache';

export type TrashedDesign = DesignTrashedProjectSummary & { id: string };
export type AssetDesignTrash = ReturnType<typeof useAssetDesignTrash>;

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
  const epoch = useSyncExternalStore(subscribePrivateCacheInvalidation, getPrivateStorageEpoch, getPrivateStorageEpoch);
  const key = JSON.stringify([localId, workspaceId, userId, readOnly, epoch]);
  const scope = useMemo(() => {
    let mounted = false;
    const isCurrent = () => mounted && isCurrentPrivateStorageEpoch(epoch);
    // Bind each rendered object to its original operation and deletion generation.
    // Reusing an id across scopes cannot transfer permission.
    const allowed = new WeakMap<DesignProject | TrashedDesign, string | null>();
    const pending = new Set<string>();
    let client: ReturnType<typeof createDesignCloudClient> | undefined;

    async function connect() {
      const runtime = await resolveDesignCloudRuntime({ expectedUserId: userId });
      if (!isCurrent() || !userId || !workspaceId || runtime?.workspaceId !== workspaceId || !runtime.workspaceMemberId ||
          (client && client.workspaceMemberId !== runtime.workspaceMemberId)) {
        throw new Error('Design workspace changed. Reload the library.');
      }
      client ??= createDesignCloudClient(workspaceId, undefined, runtime.workspaceMemberId);
      return client;
    }

    async function listActive(): Promise<DesignProject[]> {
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
        const project: DesignProject = {
          scenario: 'prototype', source: 'blank', designSystemId: null, versionLabel: null,
          ...card, id: row.projectId, title: row.title, visibility: row.visibility,
          entry: row.entryPath, templateId: row.templateId, revision: row.headRevision, versionId: row.currentVersionId,
          createdAt: Date.parse(row.createdAt), updatedAt: Date.parse(row.updatedAt), trashedAt: null,
          isOwner: row.isOwner && row.ownerMemberId === api.workspaceMemberId, writable: row.capabilities.canWrite,
        };
        if (project.isOwner === true && row.capabilities.canManageProject === true) allowed.set(project, null);
        return project;
      });
    }

    async function listTrash(): Promise<TrashedDesign[]> {
      if (!workspaceId || !userId) return [];
      const rows = await (await connect()).listTrashedProjects();
      return workspaceRows(rows, workspaceId).map(row => {
        const canManageProject = row.canManageProject === true && Boolean(row.deletedAt?.trim());
        const project = { ...row, id: row.projectId, canManageProject };
        if (canManageProject) allowed.set(project, row.deletedAt);
        return project;
      });
    }

    async function change(project: DesignProject | TrashedDesign | undefined) {
      const deletedAt = project && allowed.get(project);
      if (!isCurrent() || readOnly || !client || !project || deletedAt === undefined || pending.has(project.id)) {
        throw new Error('Project unavailable or already being updated. Refresh the library.');
      }
      const id = project.id;
      pending.add(id);
      allowed.delete(project);
      try {
        const signal = AbortSignal.timeout(30_000);
        const restore = deletedAt !== null;
        const result = restore ? await client.restoreProject(id, deletedAt, signal) : await client.trashProject(id, signal);
        if (result.workspaceId !== workspaceId || result.projectId !== id ||
            (restore ? result.action !== 'restore' || result.deletedAt !== null : result.action !== 'trash' || !result.deletedAt?.trim())) {
          throw new UnconfirmedDesignChange();
        }
      } catch (error) {
        if (error instanceof DesignCloudApiError && error.status < 500 && error.status !== 408 && !error.applied) throw error;
        throw new UnconfirmedDesignChange();
      } finally {
        pending.delete(id);
      }
    }

    function mount() {
      mounted = true;
      return () => { mounted = false; };
    }
    return { key, isCurrent, listActive, listTrash, change, mount };
  }, [key, workspaceId, userId, readOnly, epoch]);
  useLayoutEffect(scope.mount, [scope]);
  return scope;
}
