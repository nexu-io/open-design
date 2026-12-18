// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CloudPilotSession, CloudPilotSlot, useCloudPilotActions } from '../../../src/components/cloud/CloudPilot';
import { I18nProvider, tForLanguageTag } from '../../../src/i18n';
import { LOCALES } from '../../../src/i18n/types';
import { DesignCloudApiError, type DesignCloudClient, type DesignPilotRun } from '../../../src/providers/design-cloud-client';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.useRealTimers();
});

function api() {
  return {
    workspaceId: 'team', workspaceMemberId: 'member',
    startPilotRun: vi.fn<DesignCloudClient['startPilotRun']>(async (_, { requestId }) => ({ requestId, state: 'queued' })),
    getPilotRun: vi.fn<DesignCloudClient['getPilotRun']>(async (_, requestId) => ({ requestId, state: 'running', text: 'In progress' })),
    cancelPilotRun: vi.fn<DesignCloudClient['cancelPilotRun']>(async (_, requestId) => ({ requestId, state: 'cancelled' })),
  };
}

function editor(client: ReturnType<typeof api>, {
  enabled = true, canWrite = true, archived = false, id = 'p', locale = 'en',
}: { enabled?: boolean; canWrite?: boolean; archived?: boolean; id?: string; locale?: 'en' | 'zh-CN' } = {}) {
  const project = {
    projectId: id, workspaceId: client.workspaceId, projectMode: archived ? 'archived' as const : 'editable' as const,
    capabilities: { canWrite, canComment: true, canFork: true, canRestoreVersion: false, canExport: true,
      canPublish: true, canStopShare: true, canManageProject: true },
  };
  return <I18nProvider initial={locale}>
    <CloudPilotSession enabled={enabled} key={JSON.stringify([project.workspaceId, client.workspaceMemberId, id])} client={client} project={project}>
      <CloudPilotSlot />
    </CloudPilotSession>
  </I18nProvider>;
}

const button = (name: string) => screen.getByRole('button', { name });
async function send() {
  fireEvent.click(button('AI · Ask'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  private question  ' } });
  await act(async () => { fireEvent.click(button('Send')); });
}

it('polls serially, renders the response as plain text and stops at completion', async () => {
  vi.useFakeTimers();
  const client = api();
  render(editor(client));
  await send();
  expect(client.startPilotRun).toHaveBeenCalledWith('p', { requestId: expect.any(String), text: 'private question' }, expect.any(AbortSignal));
  expect(screen.getByText('Queued')).toBeTruthy();
  expect(button('Send').hasAttribute('disabled')).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(screen.getByText('In progress')).toBeTruthy();
  client.getPilotRun.mockImplementationOnce(async (_, requestId) => ({ requestId, state: 'completed', text: '<b>Result</b>' }));
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(screen.getByText('<b>Result</b>')).toBeTruthy();
  expect(screen.getByText('Completed')).toBeTruthy();
  expect(client.getPilotRun).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('Cancel')).toBeNull();
});

it('restores by id only, isolates member, workspace and project, then cancels over a late poll', async () => {
  const client = api();
  const first = render(editor(client));
  await send();
  const { requestId } = client.startPilotRun.mock.calls[0]![1];
  expect(Object.values(sessionStorage)).toContain(requestId);
  expect(JSON.stringify(sessionStorage)).not.toContain('private question');
  first.unmount();
  expect(client.cancelPilotRun).not.toHaveBeenCalled();
  render(editor({ ...client, workspaceMemberId: 'other' })).unmount();
  render(editor({ ...client, workspaceId: 'other' })).unmount();
  render(editor(client, { id: 'other' })).unmount();
  expect(client.getPilotRun).not.toHaveBeenCalled();
  let finish!: (run: DesignPilotRun) => void;
  client.getPilotRun.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(editor(client));
  expect(client.getPilotRun).toHaveBeenCalledWith('p', requestId, expect.any(AbortSignal));
  await act(async () => { fireEvent.click(button('Cancel')); });
  expect(client.cancelPilotRun).toHaveBeenCalledWith('p', requestId, expect.any(AbortSignal));
  expect(client.getPilotRun.mock.calls[0]![2]?.aborted).toBe(true);
  await act(async () => { finish({ requestId, state: 'running', text: 'old response' }); });
  expect(screen.getByText('Canceled')).toBeTruthy();
  expect(screen.queryByText('old response')).toBeNull();
  expect(Object.values(sessionStorage)).not.toContain(requestId);
});

it('keeps the original id on ambiguous failure and never automatically resends a prompt', async () => {
  const client = api();
  client.startPilotRun.mockRejectedValueOnce(new TypeError('network'));
  client.getPilotRun.mockImplementationOnce(async (_, requestId) => ({ requestId, state: 'failed' }));
  render(editor(client));
  await send();
  expect(screen.getByRole('alert')).toBeTruthy();
  await act(async () => { fireEvent.click(button('Retry')); });
  expect(client.getPilotRun.mock.calls[0]![1]).toBe(client.startPilotRun.mock.calls[0]![1].requestId);
  expect(client.startPilotRun).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Failed')).toBeTruthy();
});

it('hides the entry on read-only, archive and missing member, and stops polling on permission loss', async () => {
  vi.useFakeTimers();
  const client = api();
  const view = render(editor(client));
  await send();
  view.rerender(editor(client, { canWrite: false }));
  expect(screen.queryByRole('button')).toBeNull();
  view.rerender(editor(client, { archived: true }));
  expect(screen.queryByRole('button')).toBeNull();
  view.rerender(editor({ ...client, workspaceMemberId: '' }));
  expect(screen.queryByRole('button')).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(client.getPilotRun).not.toHaveBeenCalled();
  expect(client.cancelPilotRun).not.toHaveBeenCalled();
});

it('prevents a second request when the service denies access', async () => {
  const client = api();
  client.startPilotRun.mockRejectedValueOnce(new DesignCloudApiError(403, 'FORBIDDEN', 'private detail', false, false));
  render(editor(client));
  await send();
  expect(screen.getByRole('alert').textContent).toBe('No project editing permission');
  expect(button('Send').hasAttribute('disabled')).toBe(true);
  expect(screen.queryByText('private detail')).toBeNull();
});

it('uses the selected locale for the composer and does not submit blank prompts', () => {
  render(editor(api(), { locale: 'zh-CN' }));
  fireEvent.click(button('AI · 提问'));
  expect(screen.queryByText(/只读取已保存的入口文件/)).toBeNull();
  expect(screen.getByRole('textbox').getAttribute('placeholder')).toBe('提问…');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  ' } });
  expect(button('发送').hasAttribute('disabled')).toBe(true);
});

it('localizes the read-only scope in every supported language', () => {
  const copy = LOCALES.map(locale => tForLanguageTag(locale)?.('cloudPilot.scope'));
  expect(copy.every(message => !!message?.trim())).toBe(true);
  expect(new Set(copy).size).toBe(LOCALES.length);
});

it('backs off for a busy run, caps automatic reads and resumes the same request on retry', async () => {
  vi.useFakeTimers();
  const client = api();
  client.getPilotRun.mockRejectedValue(new DesignCloudApiError(423, 'PROJECT_BUSY', 'busy', true, false));
  render(editor(client));
  await send();
  await act(() => vi.advanceTimersByTimeAsync(30000));
  expect(client.getPilotRun).toHaveBeenCalledTimes(4);
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(button('Send').hasAttribute('disabled')).toBe(true);
  const { requestId } = client.startPilotRun.mock.calls[0]![1];
  client.getPilotRun.mockResolvedValueOnce({ requestId, state: 'completed', text: 'Recovered' });
  await act(async () => { fireEvent.click(button('Retry')); });
  expect(screen.getByText('Recovered')).toBeTruthy();
  expect(client.startPilotRun).toHaveBeenCalledTimes(1);
  expect(client.getPilotRun.mock.calls.every(([, id]) => id === requestId)).toBe(true);
});

it('cancels a busy task during backoff without repeating the original POST', async () => {
  vi.useFakeTimers();
  const client = api();
  client.getPilotRun.mockRejectedValueOnce(new DesignCloudApiError(423, 'PROJECT_BUSY', 'busy', true, false));
  render(editor(client));
  await send();
  await act(() => vi.advanceTimersByTimeAsync(1500));
  await act(async () => { fireEvent.click(button('Cancel')); });
  await act(() => vi.advanceTimersByTimeAsync(30000));
  expect(screen.getByText('Canceled')).toBeTruthy();
  expect(client.startPilotRun).toHaveBeenCalledTimes(1);
  expect(client.cancelPilotRun).toHaveBeenCalledTimes(1);
  expect(client.getPilotRun).toHaveBeenCalledTimes(1);
});

it('retries a busy cancellation with the original id without resubmitting the question', async () => {
  vi.useFakeTimers();
  const client = api();
  client.cancelPilotRun.mockRejectedValueOnce(new DesignCloudApiError(423, 'PROJECT_BUSY', 'busy', true, false));
  render(editor(client));
  await send();
  await act(async () => { fireEvent.click(button('Cancel')); });
  await act(() => vi.advanceTimersByTimeAsync(2000));
  const { requestId } = client.startPilotRun.mock.calls[0]![1];
  expect(client.cancelPilotRun.mock.calls.map(([, id]) => id)).toEqual([requestId, requestId]);
  expect(client.startPilotRun).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Canceled')).toBeTruthy();
});

it.each(['start', 'poll', 'read', 'cancel'])('explains a quota refusal on %s without retrying the operation', async stage => {
  vi.useFakeTimers();
  const client = api();
  const quota = new DesignCloudApiError(402, 'QUOTA_EXCEEDED', 'private detail', false, false);
  if (stage === 'start') client.startPilotRun.mockRejectedValueOnce(quota);
  else if (stage === 'read') client.getPilotRun.mockRejectedValueOnce(quota);
  else if (stage === 'cancel') client.cancelPilotRun.mockRejectedValueOnce(quota);
  else client.getPilotRun.mockImplementationOnce(async (_, requestId) => ({
    requestId, state: 'failed', reason: 'quota_exceeded',
  }));
  render(editor(client));
  await send();
  if (stage === 'cancel') await act(async () => { fireEvent.click(button('Cancel')); });
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(screen.getByText('The current model has no available allowance.')).toBeTruthy();
  expect(screen.queryByText('private detail')).toBeNull();
  expect(client.startPilotRun).toHaveBeenCalledTimes(1);
  expect(client.getPilotRun).toHaveBeenCalledTimes(stage === 'poll' || stage === 'read' ? 1 : 0);
  expect(client.cancelPilotRun).toHaveBeenCalledTimes(stage === 'cancel' ? 1 : 0);
  expect(screen.getByRole('textbox').hasAttribute('disabled')).toBe(false);
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  expect(Object.values(sessionStorage)).toHaveLength(0);
});

it('dispatches annotation handoff prompts directly into Pilot, shows committed revision and triggers onRunCompleted', async () => {
  vi.useFakeTimers();
  const client = api();
  const onRunCompleted = vi.fn();
  client.getPilotRun.mockResolvedValueOnce({
    requestId: 'will-replace', state: 'completed', text: 'Applied annotation changes', revision: '3', versionId: 'v3',
  });
  let dispatchedResult: boolean | undefined;
  function Trigger() {
    const pilot = useCloudPilotActions();
    return <button type="button" onClick={() => { void pilot.sendPrompt('Fix hero color per annotation #1').then(r => { dispatchedResult = r; }); }}>
      Hand off
    </button>;
  }
  const project = {
    projectId: 'p', workspaceId: client.workspaceId, projectMode: 'editable' as const,
    capabilities: { canWrite: true, canComment: true, canFork: true, canRestoreVersion: false, canExport: true,
      canPublish: true, canStopShare: true, canManageProject: true },
  };
  render(<I18nProvider initial="en">
    <CloudPilotSession enabled client={client} project={project} onRunCompleted={onRunCompleted}>
      <CloudPilotSlot />
      <Trigger />
    </CloudPilotSession>
  </I18nProvider>);

  await act(async () => { fireEvent.click(button('Hand off')); });
  expect(dispatchedResult).toBe(true);
  expect(client.startPilotRun).toHaveBeenCalledWith(
    'p', { requestId: expect.any(String), text: 'Fix hero color per annotation #1' }, expect.any(AbortSignal),
  );
  const { requestId } = client.startPilotRun.mock.calls[0]![1];
  client.getPilotRun.mockReset();
  client.getPilotRun.mockResolvedValueOnce({
    requestId, state: 'completed', text: 'Applied annotation changes', revision: '3', versionId: 'v3',
  });
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(screen.getByText('Applied annotation changes')).toBeTruthy();
  expect(screen.getByText('Completed · v3')).toBeTruthy();
  expect(onRunCompleted).toHaveBeenCalledWith(expect.objectContaining({ state: 'completed', revision: '3', versionId: 'v3' }));
});

it('intercepts Pilot prompt submission when visual/code edits are unsaved (OPEND-7753)', async () => {
  const client = api();
  client.startPilotRun.mockResolvedValue({ requestId: 'r', state: 'completed', text: 'Done', revision: '2' });
  const onDiscardUnsaved = vi.fn();
  const project = {
    projectId: 'p', workspaceId: client.workspaceId, projectMode: 'editable' as const,
    capabilities: { canWrite: true, canComment: true, canFork: true, canRestoreVersion: false, canExport: true,
      canPublish: true, canStopShare: true, canManageProject: true },
  };
  render(<I18nProvider initial="zh-CN">
    <CloudPilotSession enabled client={client} project={project} hasUnsavedChanges onDiscardUnsaved={onDiscardUnsaved}>
      <CloudPilotSlot />
    </CloudPilotSession>
  </I18nProvider>);

  fireEvent.click(screen.getByRole('button', { name: /AI ·/ }));
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: '调整配色' } });
  fireEvent.click(screen.getByRole('button', { name: '发送' }));

  expect(screen.getByTestId('pilot-unsaved-guard')).toBeTruthy();
  expect(client.startPilotRun).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: '放弃修改并发送' }));
  expect(onDiscardUnsaved).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(client.startPilotRun).toHaveBeenCalledWith(
    'p', { requestId: expect.any(String), text: '调整配色' }, expect.any(AbortSignal),
  ));
});

it('consumes the exact initial brief once, including StrictMode replay and remount', async () => {
  const client = api();
  const id = crypto.randomUUID();
  const key = 'od.pilot.init.v1:' + JSON.stringify(['team', 'member', id]);
  sessionStorage.setItem(key, 'Build a site');
  render(editor({ ...client, workspaceMemberId: 'other' }, { id })).unmount();
  expect(sessionStorage.getItem(key)).toBe('Build a site');
  const first = render(<StrictMode>{editor(client, { id })}</StrictMode>);
  await waitFor(() => expect(client.startPilotRun).toHaveBeenCalledTimes(1));
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(client.startPilotRun).toHaveBeenCalledWith(id, { requestId: id, text: 'Build a site' }, expect.any(AbortSignal));
  expect(client.startPilotRun.mock.calls[0]![2]?.aborted).toBe(false);
  first.unmount();
  await act(async () => { render(editor(client, { id })); });
  expect(client.getPilotRun).toHaveBeenCalledTimes(1);
  expect(client.startPilotRun).toHaveBeenCalledTimes(1);
});

it('discards the initial brief when Pilot is disabled', async () => {
  const client = api();
  const key = 'od.pilot.init.v1:["team","member","p"]';
  sessionStorage.setItem(key, 'Skip');
  await act(async () => { render(editor(client, { enabled: false })); });
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(client.startPilotRun).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each([
  ['failed', undefined, undefined, false],
  ['cancelled', undefined, undefined, false],
  ['completed', undefined, undefined, false],
  ['completed', '3', undefined, false],
  ['completed', '2', 'v2', false],
  ['completed', '3', 'v3', true],
] as const)('releases annotations only after a new version (%s, %s, %s)', async (state, revision, versionId, applied) => {
  vi.useFakeTimers();
  const client = api();
  const review = { projectRevision: '2', commentIds: ['selected'] };
  function Trigger() {
    const pilot = useCloudPilotActions();
    return <button onClick={() => void pilot.sendPrompt('private annotation', review)}>
      {pilot.reviewReady?.commentIds.join(',') ?? 'Hand off'}
    </button>;
  }
  const project = {
    projectId: 'p', workspaceId: client.workspaceId, projectMode: 'editable' as const,
    capabilities: { canWrite: true, canComment: true, canFork: true, canRestoreVersion: false, canExport: true,
      canPublish: true, canStopShare: true, canManageProject: true },
  };
  const view = <I18nProvider initial="en"><CloudPilotSession client={client} project={project} enabled>
    <CloudPilotSlot /><Trigger />
  </CloudPilotSession></I18nProvider>;
  const mounted = render(view);
  await act(async () => { fireEvent.click(button('Hand off')); });
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(button('Hand off')).toBeTruthy();
  expect(JSON.stringify(sessionStorage)).not.toContain('private annotation');
  mounted.unmount();
  client.getPilotRun.mockImplementationOnce(async (_, requestId) => ({ requestId, state, revision, versionId }));
  await act(async () => { render(view); });
  expect(button(applied ? 'selected' : 'Hand off')).toBeTruthy();
  expect(client.startPilotRun).toHaveBeenCalledTimes(1);
  expect(Object.values(sessionStorage)).toHaveLength(0);
});
