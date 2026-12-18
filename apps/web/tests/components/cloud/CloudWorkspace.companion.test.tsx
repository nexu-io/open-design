// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as runtime from '../../../src/platform/hosted-runtime';
import type { CompanionCommand, CompanionEvent } from '../../../src/platform/design-companion';
import { CloudWorkspace } from '../../../src/components/cloud/CloudWorkspace';
import { I18nProvider } from '../../../src/i18n';
import { workspaceContextFixture } from '../../helpers/workspace-context';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

it('emits live companion project context and handles host refresh, select-file and open-project commands', async () => {
  let href = '/projects/p1';
  let revision = 1;
  const routeListeners = new Set<(snapshot: runtime.WorkbenchSnapshot) => void>();
  const commandListeners = new Set<(command: CompanionCommand) => void>();
  const events: CompanionEvent[] = [];
  const navigate = vi.fn(async (next: string) => {
    href = next;
    for (const listener of routeListeners) listener({ href, theme: 'dark' } as runtime.WorkbenchSnapshot);
    return true;
  });
  const host: Partial<runtime.WorkbenchHost> = {
    embedded: true,
    theme: 'dark',
    apiPrefix: '',
    snapshot: () => ({ href, theme: 'dark' } as runtime.WorkbenchSnapshot),
    subscribe: listener => {
      routeListeners.add(listener);
      return () => { routeListeners.delete(listener); };
    },
    navigate,
    setLeaveGuard: vi.fn(),
    onCompanionEvent: event => {
      events.push(event);
      return true;
    },
    subscribeCompanionCommand: listener => {
      commandListeners.add(listener);
      return () => { commandListeners.delete(listener); };
    },
    fetch: (input, init) => fetch(input, init),
  };
  vi.spyOn(runtime, 'workbenchHost').mockReturnValue(host as runtime.WorkbenchHost);
  vi.spyOn(runtime, 'workbenchPathname').mockImplementation(() => href);

  const statePolls: string[] = [];
  const fileHtml = (rev: number, path: string) => `rev-${rev}:${path}`;
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, location.origin);
    const id = url.pathname.includes('/p2') ? 'p2' : 'p1';
    if (url.pathname === `/api/design/projects/${id}`) {
      return Response.json({
        projectId: id, workspaceId: 'w', projectMode: 'editable', title: id === 'p2' ? 'Second' : 'First',
        entryPath: 'index.html', headRevision: String(revision), currentVersionId: 'v' + revision,
        capabilities: { canWrite: true, canComment: true, canExport: true, canManageProject: true },
        filesManifest: [
          { path: 'index.html', contentType: 'text/html', blobSha256: 'a' + revision, sizeBytes: 12 },
          { path: 'notes.md', contentType: 'text/markdown', blobSha256: 'b' + revision, sizeBytes: 12 },
        ],
      });
    }
    if (url.pathname === `/api/design/projects/${id}/state`) {
      statePolls.push(`${id}@${revision}`);
      return Response.json({
        projectId: id, headRevision: String(revision), currentVersionId: 'v' + revision,
        updatedAt: 'now', versionCount: revision, openCommentCount: 0,
        capabilities: { canWrite: true, canComment: true, canExport: true, canManageProject: true },
      });
    }
    if (url.pathname === `/api/design/projects/${id}/comments`) return Response.json([]);
    if (url.pathname === `/api/design/projects/${id}/file`) {
      return new Response(fileHtml(revision, url.searchParams.get('filePath') ?? 'index.html'));
    }
    return Response.json([]);
  });

  const emitCommand = async (command: CompanionCommand) => {
    await act(async () => {
      for (const listener of [...commandListeners]) listener(command);
    });
  };

  const context = workspaceContextFixture({ workspaceId: 'w', workspaceMemberId: 'm' });
  const { unmount } = render(
    <I18nProvider initial="en">
      <CloudWorkspace context={context} workspaceMemberId="m" pilotEnabled
        select={vi.fn()} logout={vi.fn()} refreshSession={vi.fn()} />
    </I18nProvider>,
  );

  // Initial load publishes active project context to the outer host.
  await waitFor(() => {
    expect(events).toContainEqual({
      type: 'context',
      project: {
        projectId: 'p1', workspaceId: 'w', title: 'First', entryPath: 'index.html',
        headRevision: '1', currentVersionId: 'v1', activeFile: 'index.html', canWrite: true,
      },
    });
  });

  // Host refresh triggers immediate pollNow() and updates published headRevision.
  revision = 2;
  await emitCommand({ type: 'refresh', projectId: 'p1', revision: '2' });
  await waitFor(() => {
    expect(statePolls).toContain('p1@2');
    expect(events).toContainEqual(expect.objectContaining({
      type: 'context',
      project: expect.objectContaining({ projectId: 'p1', headRevision: '2', currentVersionId: 'v2' }),
    }));
  });

  // Unknown manifest file is ignored without navigating.
  await emitCommand({ type: 'select-file', projectId: 'p1', filePath: 'missing.html' });
  expect(navigate).not.toHaveBeenCalled();

  // Unsaved draft blocks select-file when the user cancels the navigation guard.
  fireEvent.click(screen.getByRole('tab', { name: 'Code' }));
  const codeBox = await screen.findByRole('textbox', { name: 'Code' }) as HTMLTextAreaElement;
  fireEvent.change(codeBox, { target: { value: 'unsaved companion edit' } });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  await emitCommand({ type: 'select-file', projectId: 'p1', filePath: 'notes.md' });
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  expect(navigate).not.toHaveBeenCalled();
  expect(codeBox.value).toBe('unsaved companion edit');

  // Confirming the guard commits select-file, clears dirty state, and publishes updated context.
  await emitCommand({ type: 'select-file', projectId: 'p1', filePath: 'notes.md' });
  await waitFor(() => {
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenCalledWith('/projects/p1/files/notes.md', undefined);
    expect(events).toContainEqual(expect.objectContaining({
      type: 'context',
      project: expect.objectContaining({ projectId: 'p1', activeFile: 'notes.md' }),
    }));
  });

  // Host open-project navigates without re-prompting because dirty state was cleared on commit.
  await emitCommand({ type: 'open-project', projectId: 'p2', filePath: null });
  await waitFor(() => {
    expect(navigate).toHaveBeenCalledWith('/projects/p2', undefined);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Second')).toBeTruthy();
    expect(events).toContainEqual(expect.objectContaining({
      type: 'context',
      project: expect.objectContaining({ projectId: 'p2', title: 'Second' }),
    }));
  });

  const beforeUnmount = events.length;
  unmount();
  expect(events.slice(beforeUnmount)).toContainEqual({ type: 'context', project: null });
});
