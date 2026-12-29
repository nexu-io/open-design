// @vitest-environment happy-dom
import { Blob as NodeBlob } from 'node:buffer';
import { mocks, root } from './useLandingHomeHandoff.testSetup';
import { act, useRef, useState } from 'react';
import { expect, it, vi } from 'vitest';
import type { AgentSelection } from './ConversationStream';
import { flush } from './landingHandoff.testHarness';
import { useLandingHomeHandoff } from './useLandingHomeHandoff';
import { translate } from '../i18n/messages';
import type { LandingEditor } from './useLandingDraft';

const space = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const another = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const prompt = 'Original account text';
async function signIn(scenario: string, options: { source?: string; destination: string; files: boolean }) {
  const { IDBFactory } = await import('fake-indexeddb');
  const actual = await vi.importActual<typeof import('./landingHomeHandoff')>('./landingHomeHandoff');
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('indexedDB', new IDBFactory());
  const id = crypto.randomUUID();
  const href = 'https://example.test/agent?home_handoff=' + id;
  mocks.currentHref = href;
  const send = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', send);
  const rollout = { flowId: 'landing-prompt-to-studio', operationRef: crypto.randomUUID(),
    variant: 'new', reason: 'full', revision: '1', autoSend: false };
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('opendesign.home-studio-handoff.v1', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('drafts', { keyPath: 'id' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  const original = { id, ownerKind: 'authenticated', ownerAccountId: 'A', rollout, prompt, createdAt: Date.now(),
    ...(options.source === undefined ? {} : { ownerWorkspaceId: options.source }),
    files: options.files ? [{ name: 'a.txt', type: 'text/plain', blob: new NodeBlob(['private']) }] : [] };
  db.transaction('drafts', 'readwrite').objectStore('drafts').put(original);
  const readRaw = () => new Promise<Record<string, unknown>>((resolve, reject) => {
    const request = db.transaction('drafts').objectStore('drafts').get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const notice = vi.fn();
  mocks.readLandingHomeHandoff.mockReset().mockImplementation(actual.readLandingHomeHandoff);
  mocks.claimLandingHomeHandoff.mockReset().mockImplementation(actual.claimLandingHomeHandoff);
  mocks.deleteLandingHomeHandoff.mockReset().mockImplementation(actual.deleteLandingHomeHandoff);
  mocks.uploadSuperAgentFile.mockReset().mockResolvedValue({ kind: 'file', id: 'upload', title: 'a.txt' });
  const read = mocks.readHostedAccountSummary.mockReset().mockResolvedValue({ state: 'signed-out' });
  let onEdit: ((state: LandingEditor) => void) | undefined;
  function Harness({ epoch, guest }: { epoch: number; guest: boolean }) {
    const [selection, setSelection] = useState<AgentSelection>({ engine: 'pilot', model: 'default', reasoning: 'default' });
    const landing = useLandingHomeHandoff({ active: true, agents: [], agentsLoaded: true, chatId: null, cloudGuest: guest,
      cloudAccountEpoch: epoch, selection, setSelection, markModelPicked: vi.fn(), routedChatIdRef: useRef(null),
      onChatIdChange: vi.fn(), applyPendingHandoff: vi.fn(), onNotice: notice });
    onEdit = landing?.onEditor;
    return null;
  }
  const render = async (epoch: number, guest = false, key = 1) => {
    await act(async () => root.render(<Harness key={key} epoch={epoch} guest={guest} />));
    await flush();
  };
  try {
    await render(1, true);
    await render(2, true);
    expect(mocks.claimLandingHomeHandoff).not.toHaveBeenCalled();
    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
    const saved = await readRaw();
    expect(saved).toMatchObject({ id, ownerAccountId: 'A', prompt });
    if (options.source === undefined) expect(saved).not.toHaveProperty('ownerWorkspaceId');
    else expect(saved.ownerWorkspaceId).toBe(options.source);
    expect(saved).not.toHaveProperty('guestIdentityUncertain');
    expect(saved).not.toHaveProperty('processingTabId');
    if (scenario === 'still signed out') {
      expect(send).not.toHaveBeenCalled();
      return;
    }
    if (scenario.includes('then')) {
      if (scenario.startsWith('error')) read.mockRejectedValueOnce(new Error('offline'));
      else read.mockResolvedValueOnce({ state: 'unavailable' });
      await render(3);
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      expect(mocks.claimLandingHomeHandoff).not.toHaveBeenCalled();
    }
    const userId = scenario.endsWith('user') ? 'B' : 'A';
    read.mockResolvedValue({ state: 'signed-in', appUserId: userId, userId,
      activeWorkspace: { id: options.destination } });
    await render(4);
    await vi.waitFor(() => expect(notice.mock.calls.length + mocks.holdSuperAgentHandoff.mock.calls.length +
      mocks.deleteLandingHomeHandoff.mock.calls.length).toBeGreaterThan(0));
    await flush();
    const entry = mocks.holdSuperAgentHandoff.mock.calls[0]?.[0];
    if (entry) onEdit?.({ requestId: id, prompt: entry.prompt, attachments: entry.attachments ?? [], busy: false, occupied: true });
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    const outcome = JSON.parse(send.mock.calls[0][1].body);
    expect(outcome).toEqual({ flow_id: rollout.flowId, operation_ref: rollout.operationRef, variant: 'new',
      revision: '1', reason: 'full', result: expect.any(String), reason_code: expect.any(String), auto_send: 'skipped' });
    if (scenario === 'unrecorded workspace') {
      expect.soft(notice).toHaveBeenCalledTimes(1);
      expect.soft(entry.attachments ?? []).toEqual([]);
      await render(5, false, 2);
      await vi.waitFor(() => expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(2));
      expect(mocks.holdSuperAgentHandoff.mock.lastCall?.[0]).toMatchObject({ prompt, autoSend: false });
      expect.soft(mocks.holdSuperAgentHandoff.mock.lastCall?.[0].attachments ?? []).toEqual([]);
      mocks.currentHref = href;
      await render(6, false, 3);
      await vi.waitFor(() => expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(3));
      expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledExactlyOnceWith(id);
      expect(await readRaw()).toBeUndefined();
      expect(notice).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledTimes(1);
    }
    return { entry, notice, outcome };
  } finally {
    db.close();
    vi.unstubAllGlobals();
  }
}

it.each(['same', 'user', 'workspace', 'error then user', 'unavailable then user', 'still signed out'])(
  'keeps an authenticated homepage draft private during silent sign-in on %s', async scenario => {
    const result = await signIn(scenario, { source: space, destination: scenario === 'workspace' ? another : space, files: true });
    if (scenario === 'still signed out') return;
    const expected = scenario === 'same' ? 1 : 0;
    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(expected);
    expect(result!.notice).toHaveBeenCalledTimes(1);
    if (expected) expect(result!.entry).toMatchObject({ prompt, autoSend: false });
    expect(result!.outcome).toMatchObject(expected ? { result: 'partial', reason_code: 'attachments_skipped' }
      : { result: 'failed', reason_code: 'owner_mismatch' });
  },
);

it('prefills only text when silent sign-in opens another workspace without a homepage workspace ID', async () => {
  const { entry, notice, outcome } = (await signIn('unrecorded workspace', { destination: another, files: true }))!;
  expect(entry.prompt).toBe(prompt);
  expect.soft(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
  expect.soft(entry.attachments ?? []).toEqual([]);
  expect.soft(notice).toHaveBeenCalledTimes(1);
  expect.soft(translate('zh-CN', notice.mock.calls[0]?.[0] ?? '')).toBe('附件请在这里重新添加。');
  expect(entry.autoSend).toBe(false);
  expect(outcome).toMatchObject({ result: 'partial', reason_code: 'attachments_skipped' });
});

it('quietly restores text without a workspace or files', async () => {
  const { entry, notice, outcome } = (await signIn('text', { destination: space, files: false }))!;
  expect(entry).toMatchObject({ prompt, autoSend: false });
  expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
  expect(notice).not.toHaveBeenCalled();
  expect(outcome).toMatchObject({ result: 'restored', reason_code: 'ok' });
});

it('skips files from a malformed homepage workspace', async () => {
  const { entry, notice, outcome } = (await signIn('invalid', { source: 'invalid', destination: space, files: true }))!;
  expect(entry).toMatchObject({ prompt, autoSend: false });
  expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
  expect(notice).toHaveBeenCalledTimes(1);
  expect(outcome).toMatchObject({ result: 'partial', reason_code: 'attachments_skipped' });
});
