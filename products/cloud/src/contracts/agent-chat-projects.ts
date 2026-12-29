import type { ProjectAccess, StudioId } from '../../shared/agent-projects.ts';

/**
 * The projects one cloud Agent conversation works on (OPEND-6489). This record is the only source of truth for
 * which projects the Agent's tool calls in that conversation may touch, and for what its Pilot session mounts.
 */
export interface ChatProjectRecord {
  studio: StudioId;
  projectId: string;
  /** The project's Shelf project; absent for a project kept outside Shelf, which is recorded but never mounted. */
  shelfProjectId?: string;
  access: ProjectAccess;
  /** When the project was first recorded for the conversation, in milliseconds. */
  addedAt: number;
}

export interface ChatProjectStore {
  /** The conversation's projects, in the order they were recorded. */
  list(chatId: string): Promise<ChatProjectRecord[]>;
  /**
   * Records a project for the conversation and returns its record. A project the conversation already has keeps
   * its first record, so repeating the call with the same project changes nothing; the one exception is a record
   * without a Shelf project, which takes the Shelf project given once the project has one.
   */
  add(chatId: string, project: Omit<ChatProjectRecord, 'addedAt'>): Promise<ChatProjectRecord>;
}

export interface ChatProjectOwner {
  workspaceId: string;
  userId: string;
}

/** Every person's conversation project records, for the cloud bridge. */
export interface ChatProjectStores {
  forOwner(owner: ChatProjectOwner): ChatProjectStore;
}
