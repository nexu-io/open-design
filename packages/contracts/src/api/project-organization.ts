export type ProjectTaskState = 'none' | 'todo' | 'doing' | 'done';

export const PROJECT_TASK_STATES = ['none', 'todo', 'doing', 'done'] as const;

export const PROJECT_GROUP_COLORS = [
  'slate',
  'blue',
  'violet',
  'emerald',
  'amber',
  'rose',
  'cyan',
] as const;

export type ProjectGroupColor = (typeof PROJECT_GROUP_COLORS)[number];

export interface ProjectGroup {
  id: string;
  scopeKey: string;
  name: string;
  color: ProjectGroupColor;
  sortOrder: number;
  collapsed: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectOrgItem {
  scopeKey: string;
  projectId: string;
  groupId: string | null;
  sortOrder: number | null;
  pinned: boolean;
  taskState: ProjectTaskState;
  archivedAt: number | null;
  updatedAt: number;
}

export interface ProjectOrganizationResponse {
  scopeKey: string;
  groups: ProjectGroup[];
  items: ProjectOrgItem[];
}

export interface ProjectGroupResponse {
  group: ProjectGroup;
}

export interface ProjectGroupsResponse {
  groups: ProjectGroup[];
}

export interface ProjectOrgItemResponse {
  item: ProjectOrgItem;
}

export interface ProjectOrgItemsResponse {
  items: ProjectOrgItem[];
}

export interface CreateProjectGroupRequest {
  scopeKey?: string;
  name: string;
  color?: ProjectGroupColor;
}

export interface UpdateProjectGroupRequest {
  scopeKey?: string;
  name?: string;
  color?: ProjectGroupColor;
  collapsed?: boolean;
}

export interface ReorderProjectGroupsRequest {
  scopeKey?: string;
  groupIds: string[];
}

export interface UpdateProjectOrgItemRequest {
  scopeKey?: string;
  groupId?: string | null;
  sortOrder?: number | null;
  pinned?: boolean;
  taskState?: ProjectTaskState;
  archived?: boolean;
}

export interface ReorderProjectOrgItemsRequest {
  scopeKey?: string;
  /** Target container: group id, or null for ungrouped. */
  groupId: string | null;
  /** Ordered project IDs inside this container. */
  projectIds: string[];
}

export interface BatchUpdateProjectOrgRequest {
  scopeKey?: string;
  projectIds: string[];
  groupId?: string | null;
  pinned?: boolean;
  taskState?: ProjectTaskState;
  archived?: boolean;
}
