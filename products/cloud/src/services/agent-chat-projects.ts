import { and, asc, eq, isNull } from 'drizzle-orm';
import type { ProjectAccess, StudioId } from '../../shared/agent-projects.ts';
import type { ChatProjectOwner, ChatProjectRecord, ChatProjectStore, ChatProjectStores } from '../contracts/agent-chat-projects.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { agentChatProjects } from '../db/schema/agent-conversations.ts';

type Row = typeof agentChatProjects.$inferSelect;

function toRecord(row: Row): ChatProjectRecord {
  return {
    studio: row.studio as StudioId,
    projectId: row.projectId,
    ...(row.shelfProjectId ? { shelfProjectId: row.shelfProjectId } : {}),
    access: row.access as ProjectAccess,
    addedAt: row.createdAt.getTime(),
  };
}

/** Keeps every person's conversation projects in `agent_chat_projects` (OPEND-6489), shared by every API replica. */
export function createPgChatProjectStores(db: Database): ChatProjectStores {
  return {
    forOwner(owner: ChatProjectOwner): ChatProjectStore {
      const ofChat = (chatId: string) => and(
        eq(agentChatProjects.workspaceId, owner.workspaceId),
        eq(agentChatProjects.userId, owner.userId),
        eq(agentChatProjects.chatId, chatId),
      );
      return {
        async list(chatId) {
          const rows = await db.select().from(agentChatProjects).where(ofChat(chatId))
            .orderBy(asc(agentChatProjects.createdAt), asc(agentChatProjects.projectId));
          return rows.map(toRecord);
        },

        async add(chatId, project) {
          await db.insert(agentChatProjects)
            .values(asInsert(agentChatProjects, {
              ...owner,
              chatId,
              studio: project.studio,
              projectId: project.projectId,
              shelfProjectId: project.shelfProjectId ?? null,
              access: project.access,
            }))
            .onConflictDoNothing();
          const ofProject = and(
            ofChat(chatId),
            eq(agentChatProjects.studio, project.studio),
            eq(agentChatProjects.projectId, project.projectId),
          );
          // A project recorded before its Shelf copy existed gets its Shelf project once it has one.
          if (project.shelfProjectId) {
            await db.update(agentChatProjects).set(asUpdate(agentChatProjects, { shelfProjectId: project.shelfProjectId }))
              .where(and(ofProject, isNull(agentChatProjects.shelfProjectId)));
          }
          const [row] = await db.select().from(agentChatProjects).where(ofProject);
          if (!row) throw new Error('CHAT_PROJECT_NOT_RECORDED');
          return toRecord(row);
        },
      };
    },
  };
}
