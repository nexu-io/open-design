// @vitest-environment jsdom
import { useEffect, useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudCommentStream } from '../../src/comments/CloudCommentStream';
import { CloudComments } from '../../src/comments/CloudComments';
import { useCloudComments } from '../../src/comments/useCloudComments';
import { I18nProvider } from '../../src/i18n';
import type { DesignCommentRecord } from '../../src/providers/design-cloud-client';

afterEach(cleanup);

function makeRow(overrides: Partial<DesignCommentRecord> = {}): DesignCommentRecord {
  const commentId = overrides.commentId ?? 'c-1';
  return {
    projectId: 'proj-1',
    commentId,
    authorMemberId: 'm-1',
    authorAppUserId: 'u-1',
    authorDisplayName: 'Ada',
    filePath: 'index.html',
    anchor: {
      selector: '#hero',
      elementId: 'hero',
      label: 'Hero Heading',
      text: 'Hello',
      htmlHint: 'text',
      position: { x: 10, y: 20, width: 200, height: 40 },
    },
    body: 'Make hero bolder',
    status: 'open',
    shelfRevision: '2',
    sourceRevision: '2',
    hasPreview: true,
    previewUrl: `/api/design/projects/proj-1/comments/${commentId}/preview?workspaceId=ws-1`,
    isStale: false,
    createdAt: '2026-12-17T08:00:00Z',
    updatedAt: '2026-12-17T08:00:00Z',
    canManage: true,
    ...overrides,
  };
}

describe('CloudCommentStream & container-scoped CloudComments (WP3)', () => {
  it('keeps card actions usable with single and multiple AI selections, including edits during annotation', async () => {
    const rows = [makeRow(), makeRow({ commentId: 'c-2', status: 'pending_review' })];
    const client = {
      workspaceId: 'ws-1', listComments: vi.fn().mockResolvedValue(rows), createComment: vi.fn(),
      updateComment: vi.fn().mockResolvedValue({ ...rows[0], body: 'Edited' }), deleteComment: vi.fn(),
    };
    function Harness({ annotateMode = false }: { annotateMode?: boolean }) {
      const comments = useCloudComments({ client, projectId: 'proj-1', canComment: true });
      return <I18nProvider initial="en"><CloudCommentStream comments={comments} workspaceId="ws-1"
        projectId="proj-1" headRevision="2" canWrite annotateMode={annotateMode} /></I18nProvider>;
    }
    const { rerender } = render(<Harness />);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Unsent draft' } });
    rerender(<Harness annotateMode />);
    expect(screen.queryByRole('textbox')).toBeNull();
    const first = within(screen.getByTestId('cloud-comment-card-c-1'));
    const second = within(screen.getByTestId('cloud-comment-card-c-2'));
    for (const card of [first, second]) {
      fireEvent.click(card.getByRole('checkbox'));
      expect(card.getByRole('checkbox')).toBeChecked();
      for (const name of ['Edit', 'Resolve', 'Delete']) {
        expect(card.getByRole('button', { name })).toBeEnabled();
      }
    }
    expect(second.getByRole('button', { name: 'Reopen' })).toBeEnabled();
    fireEvent.click(first.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Edited' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Edited');
    expect(client.updateComment).toHaveBeenCalledWith('proj-1', 'c-1', { body: 'Edited' });
    expect(screen.queryByRole('textbox')).toBeNull();
    rerender(<Harness />);
    expect(screen.getByRole('textbox')).toHaveValue('Unsent draft');
  });

  it('renders preview thumbnails, stale/broken-anchor badges, Close button, filter switching without lockout, and batch AI handoff', async () => {
    const row1 = makeRow({ commentId: 'c-1', body: 'Make hero bolder' });
    const row2 = makeRow({
      commentId: 'c-2',
      body: 'Fix old card alignment',
      sourceRevision: '1',
      shelfRevision: '1',
      isStale: true,
    });
    const row3 = makeRow({
      commentId: 'c-3',
      body: 'Already resolved tweak',
      status: 'resolved',
    });

    const client = {
      workspaceId: 'ws-1',
      listComments: vi.fn().mockResolvedValue([row1, row2, row3]),
      createComment: vi.fn(),
      updateComment: vi.fn().mockImplementation(async (_pid: string, cid: string, patch: { status?: string; body?: string }) => {
        const base = [row1, row2, row3].find(r => r.commentId === cid)!;
        return { ...base, ...patch };
      }),
      deleteComment: vi.fn().mockResolvedValue({ commentId: 'c-1' }),
      batchUpdateCommentsStatus: vi.fn().mockResolvedValue({
        updatedIds: ['c-1', 'c-2'],
        comments: [
          { ...row1, status: 'pending_review' },
          { ...row2, status: 'pending_review' },
        ],
      }),
      buildCommentPreviewUrl: (pid: string, cid: string) =>
        `/api/design/projects/${pid}/comments/${cid}/preview?workspaceId=ws-1`,
    };

    const onSendBatchToAi = vi.fn().mockResolvedValue({ handled: true, markPendingReview: true });
    const onLocateComment = vi.fn();
    const onClose = vi.fn();
    const observedDomEvents: Event[] = [];

    function Harness() {
      const [focused, setFocused] = useState<string | null>(null);
      const hostRef = useRef<HTMLDivElement>(null);
      const comments = useCloudComments({ client, projectId: 'proj-1', canComment: true });
      useEffect(() => {
        const el = hostRef.current;
        if (!el) return;
        const handler = (e: Event) => observedDomEvents.push(e);
        el.addEventListener('od:design-comment-batch-handoff', handler);
        return () => el.removeEventListener('od:design-comment-batch-handoff', handler);
      }, []);
      return (
        <I18nProvider initial="en">
          <div ref={hostRef}>
            <CloudCommentStream
              comments={comments}
              workspaceId="ws-1"
              projectId="proj-1"
              headRevision="3"
              currentFilePath="index.html"
              canWrite={true}
              focusedCommentId={focused}
              brokenAnchorIds={new Set(['c-2'])}
              onFocusComment={setFocused}
              onLocateComment={onLocateComment}
              onSendBatchToAi={onSendBatchToAi}
              onClose={onClose}
            />
          </div>
        </I18nProvider>
      );
    }

    const { container } = render(<Harness />);
    expect(container.querySelector('[data-testid="cloud-comment-stream"]')).not.toBeNull();

    await screen.findByText('Make hero bolder');
    expect(screen.getByText('Fix old card alignment')).toBeTruthy();
    expect(screen.queryByText('Already resolved tweak')).toBeNull();

    // Stale / broken anchor comment keeps its preview thumbnail and shows Earlier version badge + hint
    expect(screen.getAllByTestId('comment-stale-badge')).toHaveLength(2);
    expect(screen.getByText(/Element missing/)).toBeTruthy();
    const thumbs = screen.getAllByAltText('Comment snapshot preview') as HTMLImageElement[];
    expect(thumbs).toHaveLength(2);
    expect(thumbs[1]!.getAttribute('src')).toBe('/api/design/projects/proj-1/comments/c-2/preview?workspaceId=ws-1');

    fireEvent.click(thumbs[1]!);
    const snapshot = await screen.findByRole('dialog', { name: 'Comment snapshot preview' });
    expect(snapshot.closest('[data-testid="cloud-comment-stream"]')).toBeTruthy();
    expect(snapshot.querySelector('img')?.src).toBe(thumbs[1]!.src);
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Locate button only shown for non-broken element anchor (c-1)
    const locateBtns = screen.getAllByRole('button', { name: 'Locate' });
    expect(locateBtns).toHaveLength(1);
    fireEvent.click(locateBtns[0]!);
    expect(onLocateComment).toHaveBeenCalledWith(expect.objectContaining({ commentId: 'c-1' }));

    // Select all open & click Send to AI -> calls onSendBatchToAi ONLY (no duplicate DOM event!)
    fireEvent.click(screen.getByLabelText('Select all open'));
    const sendBtn = screen.getByTestId('cloud-comments-send-to-ai');
    expect(sendBtn.textContent).toBe('Send to AI (2)');
    fireEvent.click(sendBtn);

    await waitFor(() => expect(onSendBatchToAi).toHaveBeenCalledTimes(1));
    expect(observedDomEvents).toHaveLength(0);
    await waitFor(() => expect(client.batchUpdateCommentsStatus).toHaveBeenCalledWith('proj-1', {
      commentIds: ['c-1', 'c-2'],
      status: 'pending_review',
    }));

    // Both cards display Pending review badge and Reopen action
    expect(await screen.findAllByTestId('comment-pending-review-badge')).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Reopen' })[0]!);
    await waitFor(() => expect(client.updateComment).toHaveBeenCalledWith('proj-1', 'c-1', { status: 'open' }));

    // Clicking a resolved comment and then clicking back to Open tab works without lockout (P1-3)
    fireEvent.click(screen.getByRole('tab', { name: /Resolved/i }));
    const resolvedCard = await screen.findByText('Already resolved tweak');
    fireEvent.click(resolvedCard);
    fireEvent.click(screen.getByRole('tab', { name: /Open/i }));
    expect(await screen.findByText('Make hero bolder')).toBeTruthy();
    expect(screen.queryByText('Already resolved tweak')).toBeNull();

    // Close button invokes onClose
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('preserves selection on batchSetStatus failure, recovers from deleted-while-editing, and enforces read-only / agentBusy locks', async () => {
    const row1 = makeRow({ commentId: 'c-1', body: 'Polish spacing' });
    const client = {
      workspaceId: 'ws-1',
      listComments: vi.fn()
        .mockResolvedValueOnce([row1])
        .mockResolvedValueOnce([]),
      createComment: vi.fn(),
      updateComment: vi.fn(),
      deleteComment: vi.fn(),
      batchUpdateCommentsStatus: vi.fn().mockRejectedValueOnce(new Error('500 Server Error')),
    };

    const onSendBatchToAi = vi.fn().mockResolvedValue({ handled: true, markPendingReview: true });

    function Harness({ canWrite = true, agentBusy = false }: { canWrite?: boolean; agentBusy?: boolean }) {
      const comments = useCloudComments({ client, projectId: 'proj-1', canComment: true });
      return (
        <I18nProvider initial="en">
          <CloudCommentStream
            comments={comments}
            workspaceId="ws-1"
            projectId="proj-1"
            headRevision="2"
            canWrite={canWrite}
            agentBusy={agentBusy}
            onSendBatchToAi={onSendBatchToAi}
          />
          <button type="button" onClick={() => void comments.refresh()}>ForceRefresh</button>
        </I18nProvider>
      );
    }

    const { rerender } = render(<Harness />);
    await screen.findByText('Polish spacing');

    // Failed batchSetStatus preserves selection & exposes retry handoff card
    fireEvent.click(screen.getByLabelText('Select all open'));
    fireEvent.click(screen.getByTestId('cloud-comments-send-to-ai'));
    expect(await screen.findByTestId('cloud-comment-handoff-card')).toBeTruthy();
    expect(screen.getByTestId('cloud-comments-send-to-ai').textContent).toBe('Send to AI (1)');
    expect(screen.getByRole('alert')).toHaveTextContent('500 Server Error');

    // Thumbnail load failure displays previewUnavailable fallback
    const thumb = screen.getByAltText('Comment snapshot preview');
    fireEvent.error(thumb);
    expect(await screen.findByText('Snapshot unavailable')).toBeTruthy();

    // agentBusy disables Send to AI and displays notice
    rerender(<Harness canWrite={true} agentBusy={true} />);
    expect(screen.getByText(/AI is editing/i)).toBeTruthy();
    expect(screen.getByTestId('cloud-comments-send-to-ai').hasAttribute('disabled')).toBe(true);

    // Read-only viewer hides checkboxes and Send to AI button
    rerender(<Harness canWrite={false} agentBusy={false} />);
    expect(screen.queryByTestId('cloud-comments-send-to-ai')).toBeNull();
    expect(screen.queryByTestId('cloud-comment-handoff-card')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send to AI' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();

    // Deleted-while-editing recovers cleanly instead of locking UI
    rerender(<Harness canWrite={true} agentBusy={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByDisplayValue('Polish spacing')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ForceRefresh' }));
    await waitFor(() => expect(screen.queryByDisplayValue('Polish spacing')).toBeNull());
    // Composer returns cleanly to empty create mode
    expect((screen.getByRole('textbox', { name: 'Comments' }) as HTMLTextAreaElement).value).toBe('');
  });

  it('shows Handoff Ready card when no AI handler runs and allows DOM event preventDefault suppression', async () => {
    const row1 = makeRow({ commentId: 'c-1', body: 'Polish spacing' });
    const client = {
      workspaceId: 'ws-1',
      listComments: vi.fn().mockResolvedValue([row1]),
      createComment: vi.fn(),
      updateComment: vi.fn(),
      deleteComment: vi.fn(),
      batchUpdateCommentsStatus: vi.fn().mockResolvedValue({
        updatedIds: ['c-1'],
        comments: [{ ...row1, status: 'pending_review' }],
      }),
    };

    const observedEvents: CustomEvent[] = [];
    function Harness() {
      const hostRef = useRef<HTMLDivElement>(null);
      const comments = useCloudComments({ client, projectId: 'proj-1', canComment: true });
      useEffect(() => {
        const el = hostRef.current;
        if (!el) return;
        const handler = (e: Event) => observedEvents.push(e as CustomEvent);
        el.addEventListener('od:design-comment-batch-handoff', handler);
        return () => el.removeEventListener('od:design-comment-batch-handoff', handler);
      }, []);
      return (
        <I18nProvider initial="en">
          <div ref={hostRef}>
            <CloudCommentStream
              comments={comments}
              workspaceId="ws-1"
              projectId="proj-1"
              headRevision="2"
              canWrite={true}
            />
          </div>
        </I18nProvider>
      );
    }

    render(<Harness />);
    await screen.findByText('Polish spacing');
    fireEvent.click(screen.getByLabelText('Select all open'));
    fireEvent.click(screen.getByTestId('cloud-comments-send-to-ai'));

    expect(await screen.findByTestId('cloud-comment-handoff-card')).toBeTruthy();
    expect(client.batchUpdateCommentsStatus).not.toHaveBeenCalled();
    expect(observedEvents).toHaveLength(1);
    expect(observedEvents[0]!.detail.commentIds).toEqual(['c-1']);

    fireEvent.click(screen.getByRole('button', { name: 'Mark pending review' }));
    await waitFor(() => expect(client.batchUpdateCommentsStatus).toHaveBeenCalledWith('proj-1', {
      commentIds: ['c-1'],
      status: 'pending_review',
    }));
  });

  it('hands off one open comment directly and keeps the prompt accessible if clipboard access fails', async () => {
    const client = {
      listComments: vi.fn().mockResolvedValue([makeRow({ commentId: 'a' }), makeRow({ commentId: 'b' })]),
      createComment: vi.fn(), updateComment: vi.fn(), deleteComment: vi.fn(),
    };
    const { result } = renderHook(() => useCloudComments({ client, projectId: 'proj-1', canComment: true }));
    await waitFor(() => expect(result.current.comments).toHaveLength(2));
    const onSendBatchToAi = vi.fn().mockResolvedValue({ handled: false });
    render(<I18nProvider initial="en">
      <CloudCommentStream comments={result.current} workspaceId="ws-1" projectId="proj-1"
        headRevision="2" canWrite onSendBatchToAi={onSendBatchToAi} />
    </I18nProvider>);
    fireEvent.click(screen.getAllByRole('button', { name: 'Send to AI' })[1]!);
    const copy = await screen.findByRole('button', { name: 'Copy prompt' });
    expect(onSendBatchToAi).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ commentIds: ['b'] }));
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    try {
      fireEvent.click(copy);
      const fallback = await screen.findByRole('textbox', { name: 'Copy prompt' }) as HTMLTextAreaElement;
      expect(fallback.readOnly).toBe(true);
      expect(fallback.value).toBe(onSendBatchToAi.mock.calls[0]![0].prompt);
      expect(writeText).toHaveBeenCalledExactlyOnceWith(fallback.value);
      expect(client.updateComment).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('CloudComments avoids document.body Portal and keeps accessible name Comments while showing count', async () => {
    const row1 = makeRow({ commentId: 'c-1' });
    const client = {
      listComments: vi.fn().mockResolvedValue([row1]),
      createComment: vi.fn(),
      updateComment: vi.fn(),
      deleteComment: vi.fn(),
    };
    const { result } = renderHook(() => useCloudComments({ client, projectId: 'proj-1', canComment: true }));
    await waitFor(() => expect(result.current.comments).toHaveLength(1));

    const onOpenStream = vi.fn();
    render(
      <I18nProvider initial="en">
        <CloudComments {...result.current} onOpenStream={onOpenStream} streamOpen={false} />
      </I18nProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Comments' });
    expect(trigger.textContent).toBe('1');
    fireEvent.click(trigger);
    expect(onOpenStream).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('dialog')).toBeNull();
  });

  it('useCloudComments tolerates null anchor, passes previewDataUrl, and supports sequential fallback batchSetStatus', async () => {
    const nullAnchorRow = makeRow({ commentId: 'c-null', anchor: null as unknown as Record<string, unknown> });
    const created = makeRow({ commentId: 'c-new', hasPreview: true });
    const client = {
      listComments: vi.fn().mockResolvedValue([nullAnchorRow]),
      createComment: vi.fn().mockResolvedValue(created),
      updateComment: vi.fn().mockResolvedValue({ ...nullAnchorRow, status: 'pending_review' }),
      deleteComment: vi.fn(),
    };
    const { result } = renderHook(() => useCloudComments({ client, projectId: 'proj-1', canComment: true }));
    await waitFor(() => expect(result.current.comments).toHaveLength(1));
    expect(result.current.previews).toEqual([]);

    const target = {
      filePath: 'index.html',
      elementId: 'hero',
      selector: '#hero',
      label: 'Hero',
      text: 'Hello',
      htmlHint: 'text',
      position: { x: 1, y: 2, width: 30, height: 10 },
    };
    await act(async () => {
      await result.current.save(target, 'Add shadow', false, undefined, undefined, {
        previewDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        anchorExtra: { viewport: { width: 1280, height: 800 } },
      });
    });

    expect(client.createComment).toHaveBeenCalledWith('proj-1', {
      body: 'Add shadow',
      filePath: 'index.html',
      anchor: { ...target, viewport: { width: 1280, height: 800 } },
      previewDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });

    // Sequential fallback when batchUpdateCommentsStatus is absent on client
    await act(async () => {
      await result.current.batchSetStatus(['c-null'], 'pending_review');
    });
    expect(client.updateComment).toHaveBeenCalledWith('proj-1', 'c-null', { status: 'pending_review' });
  });
});
