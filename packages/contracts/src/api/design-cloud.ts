import { z } from 'zod';
import { isWorkspaceLifecycleReadable, type WorkspaceCollabContext } from './collab.js';

// Cloud Design v1 is separate from local daemon project metadata and sync.
export const DESIGN_CLOUD_API_PREFIX = '/api/design/v1/workspaces';
export const DESIGN_CLOUD_FORMATS = ['html', 'react', 'deck', 'markdown'] as const;
export const DESIGN_CLOUD_LIMITS = { fileBytes: 20 * 1024 ** 2, revisionBytes: 100 * 1024 ** 2, files: 500 };
const id = z.string().min(1).max(128).refine((value) => !/[^A-Za-z0-9_-]/.test(value));
const mutationId = z.string().uuid().transform((value) => value.toLowerCase());
export const designCloudDigestSchema = z.string().length(64).regex(/^[a-f0-9]{64}$/);
const path = z.string().min(1).max(512).refine((value) =>
  value.split('/').every((part) => part.length <= 255 && /^[A-Za-z0-9_]/.test(part) && !/[^A-Za-z0-9_.-]/.test(part) &&
    !part.endsWith('.') && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)),
);
const file = z.object({
  path,
  sha256: designCloudDigestSchema,
  bytes: z.number().int().min(0).max(DESIGN_CLOUD_LIMITS.fileBytes),
}).strict();

export const designCloudSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  format: z.enum(DESIGN_CLOUD_FORMATS),
  entry: path,
  files: z.array(file).min(1).max(DESIGN_CLOUD_LIMITS.files),
}).strict().superRefine((snapshot, ctx) => {
  const names = snapshot.files.map((f) => f.path.toLowerCase());
  const unique = new Set(names);
  const directories = new Map<string, string>();
  for (const f of snapshot.files) {
    const parts = f.path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      const folded = dir.toLowerCase();
      if (directories.has(folded) && directories.get(folded) !== dir) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['files'], message: 'Conflicting directory paths' });
      }
      directories.set(folded, dir);
    }
  }
  if (unique.size !== names.length || names.some((name) =>
    name.split('/').slice(0, -1).some((_, i) => unique.has(name.split('/').slice(0, i + 1).join('/'))))) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['files'], message: 'Conflicting file paths' });
  }
  if (!snapshot.files.some((f) => f.path === snapshot.entry)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['entry'], message: 'Entry must be a manifest file' });
  }
  if (snapshot.files.reduce((sum, f) => sum + f.bytes, 0) > DESIGN_CLOUD_LIMITS.revisionBytes) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['files'], message: 'Revision too large' });
  }
});

export const designCloudCreateSchema = z.object({ mutationId, name: z.string().trim().min(1).max(200) }).strict();
export const designCloudSaveSchema = z.object({
  mutationId,
  baseRevisionId: id.nullable(),
  snapshot: designCloudSnapshotSchema,
}).strict();
export const designCloudRestoreSchema = z.object({
  mutationId,
  baseRevisionId: id,
  sourceRevisionId: id,
}).strict();

// Response envelopes may gain additive metadata. Persisted snapshots may not.
export const designCloudProjectSchema = z.object({
  workspaceId: id,
  projectId: id,
  ownerActorId: id,
  name: z.string(),
  createdAt: z.string().datetime(),
  headRevisionId: id.nullable(),
});
export const designCloudRevisionSchema = z.object({
  workspaceId: id,
  projectId: id,
  revisionId: id,
  actorId: id,
  committedAt: z.string().datetime(),
  parentRevisionId: id.nullable(),
  restoredFromRevisionId: id.nullable(),
  snapshot: designCloudSnapshotSchema,
});
export const designCloudProjectPageSchema = z.object({
  projects: z.array(designCloudProjectSchema),
  nextCursor: z.string().nullable(),
});
export const designCloudRevisionPageSchema = z.object({
  revisions: z.array(designCloudRevisionSchema.omit({ snapshot: true })),
  nextCursor: z.string().nullable(),
});
export const designCloudPreviewStartSchema = z.object({}).strict();
export const designCloudPreviewSchema = z.object({
  workspaceId: id,
  projectId: id,
  revisionId: id,
  status: z.literal('ready'),
  url: z.string().url().refine((value) => {
    try {
      const parsed = new URL(value);
      return value.startsWith('https://') && !/[?#\\\s]/.test(value) &&
        !parsed.username && !parsed.password;
    } catch { return false; }
  }),
  expiresAt: z.string().datetime(),
});
export const designCloudPreviewStatusSchema = z.discriminatedUnion('status', [
  designCloudPreviewSchema,
  z.object({ workspaceId: id, projectId: id, revisionId: id, status: z.literal('pending') }),
]);
export type DesignCloudPreviewStatus = z.infer<typeof designCloudPreviewStatusSchema>;
export type DesignCloudSnapshot = z.infer<typeof designCloudSnapshotSchema>;
export type DesignCloudCreate = z.infer<typeof designCloudCreateSchema>;
export type DesignCloudSave = z.infer<typeof designCloudSaveSchema>;
export type DesignCloudRestore = z.infer<typeof designCloudRestoreSchema>;
export type DesignCloudProject = z.infer<typeof designCloudProjectSchema>;
export type DesignCloudRevision = z.infer<typeof designCloudRevisionSchema>;
export type DesignCloudProjectPage = z.infer<typeof designCloudProjectPageSchema>;
export type DesignCloudRevisionPage = z.infer<typeof designCloudRevisionPageSchema>;
export type DesignCloudPreview = z.infer<typeof designCloudPreviewSchema>;

/** Only call with current membership resolved by the server for the authenticated actor.
 * This is a scope/lifecycle gate, not authentication or a resource lookup.
 */
export function designCloudWorkspaceAccess(
  membership: Pick<WorkspaceCollabContext, 'workspaceId' | 'workspaceMemberId' | 'memberStatus' | 'lifecycleState' | 'permissions'> | null,
  workspaceId: string,
  write: boolean,
): 200 | 403 | 404 {
  if (!membership || !workspaceId || membership.workspaceId !== workspaceId ||
      !membership.workspaceMemberId.trim() || membership.memberStatus !== 'active' ||
      !isWorkspaceLifecycleReadable(membership.lifecycleState)) return 404;
  if (write && (membership.lifecycleState !== 'active' || !membership.permissions.canWriteSyncedFiles)) return 403;
  return 200;
}

/** Both actor IDs must be server-resolved: authenticated subject and persisted owner. */
export function designCloudProjectAccess(
  membership: Parameters<typeof designCloudWorkspaceAccess>[0],
  workspaceId: string, actorId: string, ownerActorId: string, write: boolean,
): 200 | 403 | 404 {
  if (!actorId.trim() || actorId !== ownerActorId) return 404;
  return designCloudWorkspaceAccess(membership, workspaceId, write);
}
