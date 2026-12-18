import { readCloudCommentAnchorMeta, type DesignCommentBatchHandoff } from '../comments/cloud-comment-handoff';

// Project only the fields needed by Super Agent. Never copy the handoff prompt,
// arbitrary anchor JSON, author identity or signed preview addresses into chat.
export function designAttachments(batch: DesignCommentBatchHandoff, apiPrefix: string) {
  const { projectId, projectRevision: revision } = batch;
  const pageUrl = '/projects/' + encodeURIComponent(projectId);
  return batch.items.map(item => {
    const { commentId, body, filePath } = item;
    const { selector, elementId, position, region, viewport } = readCloudCommentAnchorMeta(item);
    // Rebuild the saved preview_png reference with the same scope as the cloud API.
    const screenshotUrl = item.hasPreview && /^[\w-]+$/.test(commentId) && /^[\w-]+$/.test(projectId)
      ? apiPrefix + '/api/design/projects/' + projectId + '/comments/' + commentId
        + '/preview?' + new URLSearchParams({ workspaceId: batch.workspaceId })
      : undefined;
    return {
      id: 'design-annot-' + projectId + '-' + commentId,
      kind: 'browser-annotation' as const,
      title: body.trim().slice(0, 48) || selector || filePath,
      subtitle: selector || filePath,
      previewUrl: screenshotUrl,
      annotation: {
        mode: 'design-comment' as const, projectId, revision, commentId, filePath, pageUrl,
        artifactId: 'design:' + projectId, artifactKind: 'design-project' as const,
        comment: body, region, viewport, screenshotUrl,
        screenshotSource: screenshotUrl ? 'saved-design-comment' as const : undefined,
        element: selector ? {
          selector, id: elementId, label: selector, sourceFile: filePath, pageUrl,
          tagName: selector.match(/^[a-z][\w-]*/i)?.[0] ?? '', htmlPreview: '', styles: {},
          rect: position ?? { x: 0, y: 0, width: 0, height: 0 },
          viewport: viewport ?? { width: 1, height: 1 },
        } : undefined,
      },
    };
  });
}

export interface CompanionProjectContext {
  projectId: string;
  workspaceId: string;
  title: string;
  entryPath: string;
  headRevision: string;
  currentVersionId: string | null;
  activeFile: string | null;
  canWrite: boolean;
}

export type CompanionEvent =
  | { type: 'prompt'; prompt: string; scenario: string; templateId?: string; designSystemId?: string }
  | { type: 'layout'; fullscreen: boolean; collapseNavigation: boolean }
  | { type: 'attachments'; attachments: ReturnType<typeof designAttachments> }
  | { type: 'context'; project: CompanionProjectContext | null };

export type CompanionCommand =
  | { type: 'refresh'; projectId?: string; revision?: string }
  | { type: 'open-project'; projectId: string; filePath?: string | null }
  | { type: 'select-file'; projectId?: string; filePath: string };

function safeId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed && !/[/\\\x00-\x1f\x7f]/.test(trimmed) && trimmed !== '.' && trimmed !== '..' && trimmed.length <= 256
    ? trimmed : undefined;
}

function safeFilePath(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 512 || trimmed.startsWith('/') || /[\\\x00-\x1f\x7f]/.test(trimmed) || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return undefined;
  }
  if (trimmed.split('/').some(part => !part.trim() || part !== part.trim() || part === '.' || part === '..')) return undefined;
  return trimmed;
}

/** Validate host-to-Design companion commands from DOM events before entering workbench state. */
export function parseCompanionCommand(value: unknown): CompanionCommand | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.type === 'refresh') {
    const projectId = record.projectId === undefined ? undefined : safeId(record.projectId);
    if (record.projectId !== undefined && !projectId) return null;
    const revision = typeof record.revision === 'string' && /^(?:0|[1-9]\d{0,18})$/.test(record.revision)
      ? record.revision : undefined;
    return { type: 'refresh', ...(projectId && { projectId }), ...(revision && { revision }) };
  }
  if (record.type === 'open-project') {
    const projectId = safeId(record.projectId);
    if (!projectId) return null;
    if (record.filePath === null || record.filePath === undefined) {
      return { type: 'open-project', projectId, ...(record.filePath === null && { filePath: null }) };
    }
    const filePath = safeFilePath(record.filePath);
    return filePath ? { type: 'open-project', projectId, filePath } : null;
  }
  if (record.type === 'select-file') {
    const filePath = safeFilePath(record.filePath);
    if (!filePath) return null;
    const projectId = record.projectId === undefined ? undefined : safeId(record.projectId);
    if (record.projectId !== undefined && !projectId) return null;
    return { type: 'select-file', ...(projectId && { projectId }), filePath };
  }
  return null;
}
