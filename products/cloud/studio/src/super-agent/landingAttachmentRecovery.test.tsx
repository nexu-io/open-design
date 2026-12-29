// @vitest-environment happy-dom
import { HandoffHarness, mocks, root } from './useLandingHomeHandoff.testSetup';
import { Blob as NodeBlob } from 'node:buffer';
import { IDBFactory } from 'fake-indexeddb';
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { safeSessionStorage } from '../utils/safeStorage';
import { flush, type HandoffHarnessControls } from './landingHandoff.testHarness';
import { buildHandoffDraftSeed, type LandingEntry } from './optimisticHandoff';
import { landingSubmissionGuard } from './useLandingHomeHandoff';

const workspace = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const file = (name: string) => ({ name, blob: new NodeBlob([name]) });
const slots = [{ id: 'prior', kind: 'file' }, null];

it.each([
  { name: 'complete files', source: { files: [file('a'), file('b')] } },
  { name: 'missing blob', source: { files: [{ name: 'a' }] } },
  { name: 'missing filename', source: { files: [{ blob: new NodeBlob(['a']) }] } },
  { name: 'broken second file', source: { files: [file('a'), { name: 'b' }], processingUploads: slots } },
  { name: 'reordered files', source: { files: [file('b'), file('a')], processingUploads: slots } },
  { name: 'truncated list', source: { files: [], processingUploads: slots } },
  { name: 'presence flag', source: { hasAttachments: true } },
  { name: 'file count', source: { files: [], fileCount: 2 } },
  { name: 'attachment count', source: { attachmentCount: 1 } },
  { name: 'missing workspace', source: { files: [file('a')], ownerWorkspaceId: undefined } },
  { name: 'files only', source: { prompt: '', files: [file('a'), { name: 'b' }] } },
  { name: 'files only without auto-send', source: { prompt: '', files: [file('a')] } },
])('skips homepage attachments for $name', async ({ name, source }) => {
  const actual = await vi.importActual<typeof import('./landingHomeHandoff')>('./landingHomeHandoff');
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
  const construct = vi.fn();
  vi.stubGlobal('File', construct);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('opendesign.home-studio-handoff.v1', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('drafts', { keyPath: 'id' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  const seed = (data: object) => {
    const id = crypto.randomUUID();
    db.transaction('drafts', 'readwrite').objectStore('drafts').put({
      id, prompt: 'Original text', createdAt: Date.now(), ownerKind: 'authenticated', ownerAccountId: 'A',
      ownerWorkspaceId: workspace, rollout: { flowId: 'landing-prompt-to-studio', operationRef: crypto.randomUUID(),
        variant: 'new', reason: 'full', revision: '1', autoSend: !name.endsWith('without auto-send') }, ...data,
    });
    mocks.currentHref = 'https://example.test/agent?home_handoff=' + id;
    return id;
  };
  for (const key of ['claimLandingHomeHandoff', 'readLandingHomeHandoff', 'deleteLandingHomeHandoff'] as const) {
    mocks[key].mockReset().mockImplementation(actual[key]);
  }
  mocks.readHostedAccountSummary.mockResolvedValue({ state: 'signed-in', appUserId: 'A', userId: 'A', activeWorkspace: { id: workspace } });
  const controls = {} as HandoffHarnessControls;
  const mount = async (key: number) => {
    await act(async () => root.render(<HandoffHarness key={key} controls={controls} applyPendingHandoff={vi.fn()} />));
    await flush();
  };
  try {
    const id = seed(source);
    await mount(1);
    await vi.waitFor(() => expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledExactlyOnceWith(id));
    expect(await actual.readLandingHomeHandoff(id)).toBeNull();
    expect(construct).not.toHaveBeenCalled();
    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(mocks.notice).toHaveBeenCalledExactlyOnceWith('Please add the attachments again here.');
    const held = mocks.holdSuperAgentHandoff;
    if (name.startsWith('files only')) {
      expect(held).not.toHaveBeenCalled();
      expect(safeSessionStorage()!.getItem('om:studio:landing-draft:v1')).toBeNull();
      // Older sessions could retain an empty handoff after skipping every file.
      safeSessionStorage()!.setItem('om:studio:landing-draft:v1', JSON.stringify({
        owner: { appUserId: 'A', userId: 'A', workspaceId: workspace }, revision: null,
        payload: { prompt: '', attachments: [], requestId: id, autoSend: false },
      }));
      seed({ prompt: 'Fresh text', files: [], processingUploads: [], fileCount: 0, hasAttachments: false });
      await mount(2);
      await vi.waitFor(() => expect(held).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        prompt: 'Fresh text', autoSend: !name.endsWith('without auto-send'),
      })));
      expect(mocks.notice).toHaveBeenCalledTimes(1);
      return;
    }
    const entry = held.mock.lastCall![0] as LandingEntry;
    expect(entry).toMatchObject({ prompt: 'Original text', autoSend: false });
    expect(landingSubmissionGuard(entry)).toBeUndefined();
    expect(entry.attachments).toBeUndefined();
    await mount(2);
    await vi.waitFor(() => expect(held).toHaveBeenCalledTimes(2));
    const restored = held.mock.lastCall![0] as LandingEntry;
    expect(restored.autoSend).toBe(false);
    expect(mocks.notice).toHaveBeenCalledTimes(1);
    const attachments = [{ kind: 'file' as const, id: 'manual', title: 'Studio file' }];
    controls.onEdit?.({ requestId: id, prompt: restored.prompt, attachments, busy: false, occupied: true });
    expect(buildHandoffDraftSeed(2, restored).prepareLanding?.(restored.prompt, attachments)).toBe(id);
    await controls.onSent?.(id);
    expect(safeSessionStorage()!.getItem('om:studio:landing-draft:v1')).toBeNull();
  } finally {
    db.close();
  }
});
