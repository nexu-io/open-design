import { expect, it } from 'vitest';
import { designAttachments } from '../../src/platform/design-companion';
import type { DesignCommentBatchHandoff } from '../../src/comments/cloud-comment-handoff';

it('projects selected elements and saved preview references without forwarding private metadata', () => {
  const item = {
    commentId: 'n1', filePath: 'index.html', authorDisplayName: 'PRIVATE', body: 'Move left',
    status: 'open' as const, sourceRevision: '2', isStale: false, hasPreview: true,
    previewUrl: 'https://example.org/preview?token=PRIVATE',
    anchor: { selector: '#hero', elementId: 'e1', htmlHint: 'PRIVATE', text: 'PRIVATE',
      position: { x: 1, y: 2, width: 3, height: 4, extra: 'PRIVATE' } },
  };
  const batch: DesignCommentBatchHandoff = {
    kind: 'design_comment_batch_handoff', workspaceId: 'w', projectId: 'p', projectRevision: '2',
    commentIds: ['n1', 'n2'], prompt: 'PRIVATE',
    items: [item, { ...item, commentId: 'n2', anchor: {}, hasPreview: false }],
  };
  const result = designAttachments(batch, '/studio/api/design');
  const url = '/studio/api/design/api/design/projects/p/comments/n1/preview?workspaceId=w';
  expect(result[0]).toMatchObject({
    kind: 'browser-annotation', title: 'Move left', previewUrl: url,
    annotation: {
      mode: 'design-comment', projectId: 'p', filePath: 'index.html', commentId: 'n1', comment: 'Move left',
      artifactId: 'design:p', artifactKind: 'design-project', screenshotUrl: url,
      element: { selector: '#hero', id: 'e1', sourceFile: 'index.html' },
    },
  });
  expect(result[1]?.previewUrl).toBeUndefined();
  expect(result[1]?.annotation.element).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  expect(designAttachments({ ...batch, projectId: '../other' }, '/api/design')[0]?.previewUrl).toBeUndefined();
});
