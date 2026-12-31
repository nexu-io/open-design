import { readCloudCommentAnchorMeta, type CloudCommentBox, type DesignCommentBatchHandoff } from '../comments/cloud-comment-handoff';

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

export interface CompanionScreenshotPayload {
  projectId: string;
  revision: string;
  filePath: string;
  title: string;
  dataUrl: string;
  viewport: { width: number; height: number };
  /** Studio window coordinates for the local attachment animation only. */
  origin?: CloudCommentBox;
}

export type CompanionEvent =
  | { type: 'prompt'; prompt: string; attachments?: ReturnType<typeof designAttachments>; scenario: string; templateId?: string; designSystemId?: string }
  | { type: 'layout'; fullscreen: boolean; collapseNavigation: boolean }
  | { type: 'attachments'; attachments: ReturnType<typeof designAttachments> }
  | { type: 'screenshot'; screenshot: CompanionScreenshotPayload };
