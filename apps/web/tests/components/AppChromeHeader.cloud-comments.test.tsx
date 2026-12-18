// @vitest-environment jsdom
import { act, renderHook, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppChromeHeader } from '../../src/components/AppChromeHeader';
import { CloudProjectActions } from '../../src/collab/CloudProjectActions';
import { cloudProjectAccess } from '../../src/collab/cloud-project';
import { useCloudComments, type CloudCommentScope } from '../../src/comments/useCloudComments';
import { canEditComment, canDeleteComment } from '../../src/comments/comment-authority';
import { CloudComments } from '../../src/comments/CloudComments';
import { I18nProvider } from '../../src/i18n';
import { createDesignCloudClient, DesignCloudApiError, type DesignProjectDetail, type DesignCommentRecord } from '../../src/providers/design-cloud-client';

afterEach(cleanup);
const project: DesignProjectDetail = {
  projectId: 'p', workspaceId: 'w', ownerMemberId: 'me', isOwner: true, visibility: 'private',
  projectMode: 'editable', currentVersionId: 'v1', headRevision: 'r', title: 'Design',
  description: '', templateId: null, entryPath: 'index.html', filesManifest: [], createdAt: '', updatedAt: '',
  capabilities: {
    canFork: true, canComment: true, canWrite: false, canExport: true, canRestoreVersion: false,
    canPublish: false, canStopShare: false, canManageProject: false,
  },
};

describe('AppChromeHeader cloud Fork', () => {
  function props() {
    return {
      projectId: 'p', sourceVersionId: 'v1', canFork: true, canWrite: false,
      client: { forkProject: vi.fn().mockResolvedValue({ ...project, projectId: 'copy' }) },
      onForkSuccess: vi.fn(),
    };
  }

  it('hides denied actions and leaves a writer a secondary action', () => {
    const fork = props();
    const { rerender } = render(<AppChromeHeader fork={{ ...fork, canFork: false }} />);
    expect(screen.queryByTestId('cloud-fork-project-cta')).toBeNull();
    rerender(<AppChromeHeader fork={{ ...fork, canWrite: true }} />);
    expect(screen.getByTestId('cloud-fork-project-cta').dataset.prominent).toBe('false');
  });

  it('highlights a localized viewer CTA and opens exactly one server copy', async () => {
    const fork = props();
    render(<I18nProvider initial="zh-CN"><AppChromeHeader fork={fork} /></I18nProvider>);
    const button = screen.getByRole('button', { name: 'Fork 到我的项目' });
    expect(button.dataset.prominent).toBe('true');
    fireEvent.click(button);
    expect(button.hasAttribute('disabled')).toBe(true);
    fireEvent.click(button);
    await waitFor(() => expect(fork.onForkSuccess).toHaveBeenCalledWith({ ...project, projectId: 'copy' }));
    expect(fork.client.forkProject).toHaveBeenCalledExactlyOnceWith('p', {
      requestId: expect.stringMatching(/^[a-f0-9-]{36}$/), sourceVersionId: 'v1',
    });
  });

  it('shows the API error and allows retry', async () => {
    const fork = props();
    fork.client.forkProject.mockRejectedValueOnce(new DesignCloudApiError(403, 'DENIED', 'Access denied', false, false));
    render(<AppChromeHeader fork={fork} />);
    fireEvent.click(screen.getByRole('button'));
    expect((await screen.findByRole('alert')).textContent).toBe('Access denied');
    expect(fork.onForkSuccess).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(fork.onForkSuccess).toHaveBeenCalledOnce());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('cloud project permissions', () => {
  it.each([['editable', false, true], ['archived', true, true], ['editable', true, false]] as const)(
    '%s with canWrite=%s', (projectMode, canWrite, viewerOnly) => {
      expect(cloudProjectAccess({ projectMode, capabilities: { ...project.capabilities, canWrite } }))
        .toMatchObject({
          viewerOnly, canComment: projectMode === 'editable', canFork: projectMode === 'editable', canExport: true,
        });
    },
  );

  it('allows viewer export independently and restricts both visibility transitions to managers', async () => {
    const client = createDesignCloudClient('w');
    const { result } = renderHook(() => useCloudComments(undefined));
    const change = vi.spyOn(client, 'updateProjectVisibility')
      .mockResolvedValueOnce({ ...project, visibility: 'team' }).mockResolvedValueOnce(project);
    const { rerender } = render(<CloudProjectActions comments={result.current} client={client} project={project} onForkSuccess={vi.fn()} />);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByRole('link').getAttribute('href')).toContain('versionId=v1');
    rerender(<CloudProjectActions comments={result.current} client={client} project={{ ...project,
      capabilities: { ...project.capabilities, canManageProject: true, canExport: false },
    }} onForkSuccess={vi.fn()} />);
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() => expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() => expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false'));
    expect(change.mock.calls).toEqual([['p', 'team'], ['p', 'private']]);
  });
});

describe('signed project comments', () => {
  beforeAll(() => {
    // jsdom does not implement the native dialog top layer.
    const original = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    return () => { HTMLDialogElement.prototype.showModal = original; };
  });
  const row: DesignCommentRecord = {
    projectId: 'p', commentId: 'a', body: 'First', filePath: '', anchor: {}, authorMemberId: 'me',
    authorAppUserId: 'u', authorDisplayName: 'Ada', status: 'open', shelfRevision: null,
    createdAt: '', updatedAt: '', canManage: false,
  };
  it('shares signed pins with the preview and denies local owner overrides', async () => {
    const target = {
      filePath: 'index.html', elementId: 'pin-1', selector: '#hero', label: 'Hero', text: '', htmlHint: '',
      position: { x: 10, y: 12, width: 1, height: 2 },
    };
    const pin = { ...row, anchor: target, filePath: target.filePath };
    const client = {
      listComments: vi.fn().mockResolvedValue([pin, row]),
      createComment: vi.fn().mockResolvedValue({ ...pin, commentId: 'new', canManage: true }),
      updateComment: vi.fn(), deleteComment: vi.fn(),
    };
    const { result, rerender } = renderHook((canComment: boolean) =>
      useCloudComments({ client, projectId: 'p', canComment }, 'thread'), { initialProps: false });
    await waitFor(() => expect(result.current.previews).toHaveLength(1));
    const preview = result.current.previews[0]!;
    expect(preview).toMatchObject({ authorDisplayName: 'Ada', note: 'First', conversationId: 'thread' });
    const owner = { viewerMemberId: 'me', isProjectOwner: true, collabEnabled: false };
    expect(canEditComment(preview, owner)).toBe(false);
    expect(canDeleteComment(preview, owner)).toBe(false);
    await result.current.save(target, 'Denied', false);
    await result.current.save(target, 'Denied', false, [], 'a');
    await result.current.remove('a');
    await result.current.mutate('a', 'resolve');
    expect(client.createComment).not.toHaveBeenCalled();
    expect(client.updateComment).not.toHaveBeenCalled();
    expect(client.deleteComment).not.toHaveBeenCalled();
    rerender(true);
    await act(async () => { await result.current.save(target, 'First', false); });
    expect(client.createComment).toHaveBeenCalledWith('p', { body: 'First', anchor: target, filePath: target.filePath });
    expect(result.current.previews).toHaveLength(2);
    expect(canEditComment(result.current.previews[1], owner)).toBe(true);
  });

  async function open(canComment: boolean) {
    const managed = { ...row, commentId: 'b', body: 'Second', authorDisplayName: 'Sam', canManage: true };
    const client = {
      listComments: vi.fn().mockResolvedValue([row, managed]),
      createComment: vi.fn().mockResolvedValue({ ...row, commentId: 'c', body: 'New' }),
      updateComment: vi.fn().mockResolvedValueOnce({ ...managed, body: 'Edited' })
        .mockResolvedValueOnce({ ...managed, body: 'Edited', status: 'resolved' }),
      deleteComment: vi.fn().mockResolvedValue({ commentId: 'b' }),
    };
    function Comments(scope: CloudCommentScope) {
      const controller = useCloudComments(scope);
      return <CloudComments {...controller} />;
    }
    render(<Comments client={client} projectId="p" canComment={canComment} />);
    fireEvent.click(screen.getByText('Comments'));
    await screen.findByText('Ada');
    expect(client.listComments).toHaveBeenCalledWith('p');
    return client;
  }

  it('creates only a trimmed body without supplying an author', async () => {
    const client = await open(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' New ' } });
    fireEvent.click(screen.getByText('Save'));
    await screen.findByText('New');
    expect(client.createComment).toHaveBeenCalledExactlyOnceWith('p', { body: 'New' });
  });

  it('allows only server-managed rows to be edited, resolved and deleted even without creation rights', async () => {
    const client = await open(false);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(within(screen.getAllByRole('article')[0]!).queryAllByRole('button')).toHaveLength(0);
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Edited' } });
    fireEvent.click(screen.getByText('Save'));
    await screen.findByText('Edited');
    fireEvent.click(screen.getByText('Resolve'));
    await screen.findByText(/Resolved/);
    expect(client.updateComment.mock.calls).toEqual([['p', 'b', { body: 'Edited' }], ['p', 'b', { status: 'resolved' }]]);
    fireEvent.click(screen.getByText('Delete'));
    await waitFor(() => expect(screen.queryByText('Sam')).toBeNull());
    expect(client.deleteComment).toHaveBeenCalledExactlyOnceWith('p', 'b');
    expect(client.createComment).not.toHaveBeenCalled();
  });

  it('displays pending_review status, maps preview status to needs_review, and keeps Resolve available until resolved', async () => {
    const target = {
      filePath: 'index.html', elementId: 'hero', selector: '#hero', label: 'Hero', text: '', htmlHint: '',
      position: { x: 1, y: 2, width: 3, height: 4 },
    };
    const pendingRow: DesignCommentRecord = {
      ...row, commentId: 'pr-1', body: 'Check AI fix', authorDisplayName: 'Kai',
      filePath: 'index.html', anchor: target, status: 'pending_review', canManage: true,
    };
    const client = {
      listComments: vi.fn().mockResolvedValue([pendingRow]),
      createComment: vi.fn(),
      updateComment: vi.fn().mockResolvedValue({ ...pendingRow, status: 'resolved' }),
      deleteComment: vi.fn(),
    };
    const { result } = renderHook(() => useCloudComments({ client, projectId: 'p', canComment: true }));
    await waitFor(() => expect(result.current.previews).toHaveLength(1));
    expect(result.current.previews[0]!.status).toBe('needs_review');

    function Comments(scope: CloudCommentScope) {
      const controller = useCloudComments(scope);
      return <CloudComments {...controller} />;
    }
    render(<Comments client={client} projectId="p" canComment={true} />);
    fireEvent.click(screen.getByText('Comments'));
    await screen.findByText('Kai');
    expect(screen.getByText(/Pending review/)).toBeTruthy();
    fireEvent.click(screen.getByText('Resolve'));
    await screen.findByText(/Resolved/);
    expect(client.updateComment).toHaveBeenCalledWith('p', 'pr-1', { status: 'resolved' });
  });
});
