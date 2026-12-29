/**
 * The cloud workspace's Motion projects as conversation code sees them (OPEND-6673, OPEND-6781).
 *
 * Cloud Motion projects live in the api's database, not in the person's data directory. The cloud bridge registers
 * lookup and listing callbacks per workspace store directory, already bound to that store's workspace, so a cloud
 * turn can check an attached Motion project before it starts and the resource catalog can list attachable Motion
 * projects. Listing follows the request's Motion project scope (OPEND-6781), so an OAuth agent does not see another
 * person's projects of the same workspace. Without a registration (the local app) nothing is looked up here.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { isUuid } from '../../shared/project-validation.ts';
import type { SuperAgentChat } from '../../shared/super-agent.ts';
import type { ChatProjectRecord } from '../../src/contracts/agent-chat-projects.ts';

/** Summary of a non-trashed Motion project in a cloud workspace. */
export type CloudMotionProjectSummary = {
  id: string;
  title: string;
  templateId?: string;
};

/**
 * What the caller of one request may see of the workspace's Motion projects (OPEND-6781): an OAuth agent only reaches
 * its own projects and legacy ownerless ones, while a signed-in browser session sees the workspace.
 */
export type CloudMotionProjectScope = { restrictToOwnerUserId?: string };

/** A Motion project of the workspace that is not in the trash, by its ID; null when there is none. */
export type MotionProjectLookup = (projectId: string) => Promise<{ title: string } | null>;

/** Lists the non-trashed Motion projects of the workspace that `scope` allows; every project of it without a scope. */
export type MotionProjectLister = (scope?: CloudMotionProjectScope) => Promise<CloudMotionProjectSummary[]>;

const registeredLookups = new Map<string, MotionProjectLookup>();
const registeredListers = new Map<string, MotionProjectLister>();
const requestScopeStorage = new AsyncLocalStorage<CloudMotionProjectScope | undefined>();

/**
 * Carries the caller's Motion project scope through one request so the lister registered per workspace store
 * directory can narrow what it lists without knowing the caller (OPEND-6781).
 */
export function runWithMotionProjectScope<T>(
  scope: CloudMotionProjectScope | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  return requestScopeStorage.run(scope, fn);
}

/** The Motion project scope of the request being served, or undefined when the caller sees the whole workspace. */
export function currentMotionProjectScope(): CloudMotionProjectScope | undefined {
  return requestScopeStorage.getStore();
}

export function setMotionProjectLookup(directory: string, lookup: MotionProjectLookup | undefined): void {
  if (lookup) registeredLookups.set(directory, lookup);
  else registeredLookups.delete(directory);
}

export function motionProjectLookupFor(directory: string): MotionProjectLookup | undefined {
  return registeredLookups.get(directory);
}

// Agent-created projects may never have been attached. Resolve the selection only for this turn,
// without granting lasting access or overriding an existing read-only record.
export async function withSelectedMotionProject(
  directory: string, chat: SuperAgentChat, projects: ChatProjectRecord[],
): Promise<ChatProjectRecord[]> {
  const selected = chat.activeArtifactId ? chat.artifacts.find(item => item.id === chat.activeArtifactId) : undefined;
  if (selected?.kind !== 'motion-project' && selected?.kind !== 'motion-export') return projects;
  const { projectId } = selected;
  const matches = (p: ChatProjectRecord) => p.studio === 'motion' && p.projectId === projectId;
  if (!isUuid(projectId) || !await motionProjectLookupFor(directory)?.(projectId)) return projects.filter(p => !matches(p));
  if (projects.some(matches)) return projects;
  return [...projects, { studio: 'motion', projectId, access: 'rw', addedAt: selected.createdAt }];
}

export function setMotionProjectLister(directory: string, lister: MotionProjectLister | undefined): void {
  if (lister) registeredListers.set(directory, lister);
  else registeredListers.delete(directory);
}

export function motionProjectListerFor(directory: string): MotionProjectLister | undefined {
  return registeredListers.get(directory);
}
