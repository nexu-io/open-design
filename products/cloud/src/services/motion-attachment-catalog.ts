/**
 * Looks up a Skill or Motion template a cloud Super Agent turn has attached (OPEND-6350).
 *
 * Skills come from the same library `openmotion_get_skill` reads; a Skills page technique card without a library
 * SKILL.md resolves to its technique instead. Templates come from the catalog `openmotion_get_template` reads.
 * Returns null for an ID that is not there; throws a 503 when the catalog is not bound yet or cannot be read.
 * An attached Motion project is looked up in the workspace's projects (OPEND-6673).
 */
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import { loadLibrarySkills, loadSkillCards } from '../../shared/library-skill-catalog.ts';
import { isUuid } from '../../shared/project-validation.ts';
import { CloudError } from '../contracts/errors.ts';
import type { DbExecutor } from '../db/client.ts';
import { projects } from '../db/schema/projects.ts';
import type { CatalogPort } from './catalog-service.ts';
import type { PrismSocialCatalog } from './prism-social-catalog.ts';
import { loadProjectOrThrow } from './project-files-service.ts';

export type MotionAttachmentCatalogSource = {
  catalog: Pick<CatalogPort, 'getTemplate'>;
  socialCatalog?: Pick<PrismSocialCatalog, 'getRecipeTemplate'>;
  runtimeRoot: string;
};

export type MotionAttachmentCatalog = {
  skill(id: string): Promise<{ title: string; technique?: string; repository?: string } | null>;
  template(id: string): Promise<{ title: string } | null>;
  socialTemplate(id: string): Promise<{ title: string } | null>;
};

export function motionAttachmentCatalog(source: () => MotionAttachmentCatalogSource | undefined): MotionAttachmentCatalog {
  const bound = (): MotionAttachmentCatalogSource => {
    const value = source();
    if (!value) throw new CloudError('SERVICE_UNAVAILABLE', 'The Motion catalog is not ready', { status: 503, applied: false });
    return value;
  };
  return {
    async skill(id) {
      const { runtimeRoot } = bound();
      const found = (await loadLibrarySkills(runtimeRoot, false)).find((skill) => skill.id === id);
      if (found) return { title: found.title };
      const card = (await loadSkillCards(runtimeRoot)).get(id);
      return card?.technique
        ? { title: card.title || id, technique: card.technique, ...(card.repository ? { repository: card.repository } : {}) }
        : null;
    },
    async template(id) {
      const { catalog } = bound();
      try {
        return { title: (await catalog.getTemplate(id)).title };
      } catch (error) {
        // An unknown or malformed template ID is not there; any other failure is the catalog's.
        if (error instanceof CloudError && (error.status === 404 || error.status === 400)) return null;
        throw error;
      }
    },
    async socialTemplate(id) {
      const { socialCatalog } = bound();
      if (!socialCatalog) return null;
      try {
        const record = await socialCatalog.getRecipeTemplate(id);
        return record ? { title: record.card.title } : null;
      } catch (error) {
        if (error instanceof CloudError && (error.status === 404 || error.status === 400)) return null;
        throw error;
      }
    },
  };
}

export type AttachableMotionProjectSummary = {
  id: string;
  title: string;
  templateId?: string;
};

/**
 * Narrows the listed projects to the ones the caller may see (OPEND-6781). An OAuth agent only reaches its own
 * projects and legacy ownerless workspace projects, matching `agentProjectFilter`; other callers see the workspace.
 */
export type AttachableMotionProjectVisibility = { restrictToOwnerUserId?: string };

/**
 * Lists non-trashed Motion projects of a workspace that a cloud turn can attach (OPEND-6781).
 * Returns an empty list for an invalid workspace ID; database failures are thrown.
 */
export async function listAttachableMotionProjects(
  db: DbExecutor,
  workspaceId: string,
  visibility?: AttachableMotionProjectVisibility,
): Promise<AttachableMotionProjectSummary[]> {
  if (!isUuid(workspaceId)) return [];
  const ownerUserId = visibility?.restrictToOwnerUserId;
  // A malformed caller ID reaches no project of anyone, only the legacy ownerless ones.
  const ownerFilter = ownerUserId === undefined
    ? undefined
    : isUuid(ownerUserId)
      ? or(isNull(projects.ownerUserId), eq(projects.ownerUserId, ownerUserId))
      : isNull(projects.ownerUserId);
  const rows = await db
    .select({
      id: projects.id,
      title: projects.title,
      templateId: projects.templateId,
    })
    .from(projects)
    .where(and(
      eq(projects.workspaceId, workspaceId),
      eq(projects.trashed, false),
      ...(ownerFilter ? [ownerFilter] : []),
    ))
    .orderBy(desc(projects.createdAt), desc(projects.id));
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    ...(row.templateId ? { templateId: row.templateId } : {}),
  }));
}

/**
 * A Motion project a cloud turn can attach (OPEND-6673): its title when the workspace has it outside the trash, else
 * null. Any other failure is the database's and is thrown.
 */
export async function findAttachableMotionProject(
  db: DbExecutor, workspaceId: string, projectId: string, visibility?: AttachableMotionProjectVisibility,
): Promise<{ title: string } | null> {
  try {
    const project = await loadProjectOrThrow(db, workspaceId, projectId);
    const owner = visibility?.restrictToOwnerUserId;
    if (owner !== undefined && project.ownerUserId && project.ownerUserId !== owner) return null;
    return { title: project.title };
  } catch (error) {
    if (error instanceof CloudError && (error.code === 'PROJECT_NOT_FOUND' || error.code === 'PROJECT_TRASHED' || error.code === 'INVALID_ARGUMENT')) return null;
    throw error;
  }
}
