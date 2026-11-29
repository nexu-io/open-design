import type { Express } from 'express';
import {
  createApiError,
  type ProjectGroupColor,
  type ProjectGroupResponse,
  type ProjectGroupsResponse,
  type ProjectOrgItemResponse,
  type ProjectOrgItemsResponse,
  type ProjectOrganizationResponse,
  type ProjectTaskState,
  type ReorderProjectGroupsRequest,
  type ReorderProjectOrgItemsRequest,
} from '@open-design/contracts';
import type { RouteDeps } from '../server-context.js';
import { defineJsonRoute, err, mountJsonRoute, ok, type RouteInputContext } from '../http/index.js';
import {
  batchUpdateProjectOrgItems,
  createProjectGroup,
  deleteProjectGroup,
  getProjectOrganization,
  isProjectGroupColor,
  isProjectTaskState,
  normalizeProjectOrgScopeKey,
  reorderProjectGroups,
  reorderProjectOrgItems,
  updateProjectGroup,
  upsertProjectOrgItem,
} from '../project-organization-store.js';

export interface RegisterProjectOrganizationRoutesDeps extends RouteDeps<'db' | 'http'> {}

function resolveScopeKey(raw: RouteInputContext, bodyScope?: unknown): string {
  if (typeof bodyScope === 'string' && bodyScope.trim()) {
    return normalizeProjectOrgScopeKey(bodyScope);
  }
  const queryScope = raw.query.scopeKey;
  if (typeof queryScope === 'string' && queryScope.trim()) {
    return normalizeProjectOrgScopeKey(queryScope);
  }
  return normalizeProjectOrgScopeKey(undefined);
}

interface OrgDomainDeps {
  db: RegisterProjectOrganizationRoutesDeps['db'];
}

export function registerProjectOrganizationRoutes(
  app: Express,
  ctx: RegisterProjectOrganizationRoutesDeps,
): void {
  const deps: OrgDomainDeps = { db: ctx.db };

  // GET /api/project-org?scopeKey=...
  mountJsonRoute(
    app,
    defineJsonRoute<{ scopeKey: string }, ProjectOrganizationResponse, OrgDomainDeps>({
      method: 'get',
      path: '/api/project-org',
      requireSameOrigin: true,
      parse: (raw) => ok({ scopeKey: resolveScopeKey(raw) }),
      handle: (input, d) => ok(getProjectOrganization(d.db, input.scopeKey)),
    }),
    deps,
    ctx.http,
  );

  // POST /api/project-org/groups
  mountJsonRoute(
    app,
    defineJsonRoute<
      { scopeKey: string; name: string; color?: ProjectGroupColor },
      ProjectGroupResponse,
      OrgDomainDeps
    >({
      method: 'post',
      path: '/api/project-org/groups',
      requireSameOrigin: true,
      successStatus: 201,
      parse: (raw) => {
        const body = (raw.body ?? {}) as Record<string, unknown>;
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name) return err(createApiError('BAD_REQUEST', 'name is required'));
        if (body.color !== undefined && !isProjectGroupColor(body.color)) {
          return err(createApiError('BAD_REQUEST', 'invalid group color'));
        }
        return ok({
          scopeKey: resolveScopeKey(raw, body.scopeKey),
          name,
          ...(body.color !== undefined ? { color: body.color } : {}),
        });
      },
      handle: (input, d) => ok({ group: createProjectGroup(d.db, input) }),
    }),
    deps,
    ctx.http,
  );

  // POST /api/project-org/groups/reorder
  mountJsonRoute(
    app,
    defineJsonRoute<
      { scopeKey: string; groupIds: string[] },
      ProjectGroupsResponse,
      OrgDomainDeps
    >({
      method: 'post',
      path: '/api/project-org/groups/reorder',
      requireSameOrigin: true,
      parse: (raw) => {
        const body = (raw.body ?? {}) as Partial<ReorderProjectGroupsRequest>;
        if (!Array.isArray(body.groupIds) || !body.groupIds.every((id) => typeof id === 'string')) {
          return err(createApiError('BAD_REQUEST', 'groupIds must be an array of strings'));
        }
        return ok({
          scopeKey: resolveScopeKey(raw, body.scopeKey),
          groupIds: body.groupIds,
        });
      },
      handle: (input, d) => ok({ groups: reorderProjectGroups(d.db, input.scopeKey, input.groupIds) }),
    }),
    deps,
    ctx.http,
  );

  // PATCH /api/project-org/groups/:groupId
  mountJsonRoute(
    app,
    defineJsonRoute<
      {
        scopeKey: string;
        groupId: string;
        name?: string;
        color?: ProjectGroupColor;
        collapsed?: boolean;
      },
      ProjectGroupResponse,
      OrgDomainDeps
    >({
      method: 'patch',
      path: '/api/project-org/groups/:groupId',
      requireSameOrigin: true,
      parse: (raw) => {
        const groupId = String(raw.params.groupId ?? '').trim();
        if (!groupId) return err(createApiError('BAD_REQUEST', 'groupId is required'));
        const body = (raw.body ?? {}) as Record<string, unknown>;
        if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim())) {
          return err(createApiError('BAD_REQUEST', 'name must be a non-empty string'));
        }
        if (body.color !== undefined && !isProjectGroupColor(body.color)) {
          return err(createApiError('BAD_REQUEST', 'invalid group color'));
        }
        if (body.collapsed !== undefined && typeof body.collapsed !== 'boolean') {
          return err(createApiError('BAD_REQUEST', 'collapsed must be a boolean'));
        }
        return ok({
          scopeKey: resolveScopeKey(raw, body.scopeKey),
          groupId,
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.color !== undefined ? { color: body.color } : {}),
          ...(body.collapsed !== undefined ? { collapsed: body.collapsed } : {}),
        });
      },
      handle: (input, d) => {
        const group = updateProjectGroup(d.db, input);
        if (!group) return err(createApiError('NOT_FOUND', 'project group not found'));
        return ok({ group });
      },
    }),
    deps,
    ctx.http,
  );

  // DELETE /api/project-org/groups/:groupId
  mountJsonRoute(
    app,
    defineJsonRoute<{ scopeKey: string; groupId: string }, { deleted: boolean }, OrgDomainDeps>({
      method: 'delete',
      path: '/api/project-org/groups/:groupId',
      requireSameOrigin: true,
      parse: (raw) => {
        const groupId = String(raw.params.groupId ?? '').trim();
        if (!groupId) return err(createApiError('BAD_REQUEST', 'groupId is required'));
        return ok({
          scopeKey: resolveScopeKey(raw),
          groupId,
        });
      },
      handle: (input, d) => {
        const deleted = deleteProjectGroup(d.db, input.scopeKey, input.groupId);
        if (!deleted) return err(createApiError('NOT_FOUND', 'project group not found'));
        return ok({ deleted: true });
      },
    }),
    deps,
    ctx.http,
  );

  // POST /api/project-org/items/reorder
  mountJsonRoute(
    app,
    defineJsonRoute<
      { scopeKey: string; groupId: string | null; projectIds: string[] },
      ProjectOrgItemsResponse,
      OrgDomainDeps
    >({
      method: 'post',
      path: '/api/project-org/items/reorder',
      requireSameOrigin: true,
      parse: (raw) => {
        const body = (raw.body ?? {}) as Partial<ReorderProjectOrgItemsRequest>;
        const groupId =
          body.groupId === null || body.groupId === undefined
            ? null
            : typeof body.groupId === 'string' && body.groupId.trim()
              ? body.groupId.trim()
              : null;
        if (!Array.isArray(body.projectIds) || !body.projectIds.every((id) => typeof id === 'string')) {
          return err(createApiError('BAD_REQUEST', 'projectIds must be an array of strings'));
        }
        return ok({
          scopeKey: resolveScopeKey(raw, body.scopeKey),
          groupId,
          projectIds: body.projectIds,
        });
      },
      handle: (input, d) => {
        try {
          const items = reorderProjectOrgItems(d.db, input);
          return ok({ items });
        } catch (error) {
          return err(
            createApiError('NOT_FOUND', error instanceof Error ? error.message : 'target group not found'),
          );
        }
      },
    }),
    deps,
    ctx.http,
  );

  // POST /api/project-org/items/batch
  mountJsonRoute(
    app,
    defineJsonRoute<
      {
        scopeKey: string;
        projectIds: string[];
        groupId?: string | null;
        pinned?: boolean;
        taskState?: ProjectTaskState;
        archived?: boolean;
      },
      ProjectOrgItemsResponse,
      OrgDomainDeps
    >({
      method: 'post',
      path: '/api/project-org/items/batch',
      requireSameOrigin: true,
      parse: (raw) => {
        const body = (raw.body ?? {}) as Record<string, unknown>;
        if (!Array.isArray(body.projectIds) || !body.projectIds.every((id) => typeof id === 'string')) {
          return err(createApiError('BAD_REQUEST', 'projectIds must be an array of strings'));
        }
        if (body.groupId !== undefined && body.groupId !== null && typeof body.groupId !== 'string') {
          return err(createApiError('BAD_REQUEST', 'groupId must be a string or null'));
        }
        if (body.pinned !== undefined && typeof body.pinned !== 'boolean') {
          return err(createApiError('BAD_REQUEST', 'pinned must be a boolean'));
        }
        if (body.taskState !== undefined && !isProjectTaskState(body.taskState)) {
          return err(createApiError('BAD_REQUEST', 'invalid taskState'));
        }
        if (body.archived !== undefined && typeof body.archived !== 'boolean') {
          return err(createApiError('BAD_REQUEST', 'archived must be a boolean'));
        }
        return ok({
          scopeKey: resolveScopeKey(raw, body.scopeKey),
          projectIds: body.projectIds as string[],
          ...(body.groupId !== undefined ? { groupId: body.groupId as string | null } : {}),
          ...(body.pinned !== undefined ? { pinned: body.pinned } : {}),
          ...(body.taskState !== undefined ? { taskState: body.taskState } : {}),
          ...(body.archived !== undefined ? { archived: body.archived } : {}),
        });
      },
      handle: (input, d) => {
        try {
          const items = batchUpdateProjectOrgItems(d.db, input);
          return ok({ items });
        } catch (error) {
          return err(
            createApiError('NOT_FOUND', error instanceof Error ? error.message : 'target group not found'),
          );
        }
      },
    }),
    deps,
    ctx.http,
  );

  // PATCH /api/project-org/items/:projectId
  mountJsonRoute(
    app,
    defineJsonRoute<
      {
        scopeKey: string;
        projectId: string;
        groupId?: string | null;
        sortOrder?: number | null;
        pinned?: boolean;
        taskState?: ProjectTaskState;
        archived?: boolean;
      },
      ProjectOrgItemResponse,
      OrgDomainDeps
    >({
      method: 'patch',
      path: '/api/project-org/items/:projectId',
      requireSameOrigin: true,
      parse: (raw) => {
        const projectId = String(raw.params.projectId ?? '').trim();
        if (!projectId) return err(createApiError('BAD_REQUEST', 'projectId is required'));
        const body = (raw.body ?? {}) as Record<string, unknown>;
        if (body.groupId !== undefined && body.groupId !== null && typeof body.groupId !== 'string') {
          return err(createApiError('BAD_REQUEST', 'groupId must be a string or null'));
        }
        if (
          body.sortOrder !== undefined &&
          body.sortOrder !== null &&
          (typeof body.sortOrder !== 'number' || !Number.isFinite(body.sortOrder))
        ) {
          return err(createApiError('BAD_REQUEST', 'sortOrder must be a finite number or null'));
        }
        if (body.pinned !== undefined && typeof body.pinned !== 'boolean') {
          return err(createApiError('BAD_REQUEST', 'pinned must be a boolean'));
        }
        if (body.taskState !== undefined && !isProjectTaskState(body.taskState)) {
          return err(createApiError('BAD_REQUEST', 'invalid taskState'));
        }
        if (body.archived !== undefined && typeof body.archived !== 'boolean') {
          return err(createApiError('BAD_REQUEST', 'archived must be a boolean'));
        }
        return ok({
          scopeKey: resolveScopeKey(raw, body.scopeKey),
          projectId,
          ...(body.groupId !== undefined ? { groupId: body.groupId as string | null } : {}),
          ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder as number | null } : {}),
          ...(body.pinned !== undefined ? { pinned: body.pinned } : {}),
          ...(body.taskState !== undefined ? { taskState: body.taskState } : {}),
          ...(body.archived !== undefined ? { archived: body.archived } : {}),
        });
      },
      handle: (input, d) => {
        try {
          const item = upsertProjectOrgItem(d.db, input);
          return ok({ item });
        } catch (error) {
          return err(
            createApiError('NOT_FOUND', error instanceof Error ? error.message : 'target group not found'),
          );
        }
      },
    }),
    deps,
    ctx.http,
  );
}
