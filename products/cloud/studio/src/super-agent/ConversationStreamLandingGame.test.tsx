// @vitest-environment happy-dom
import { container, flush, renderForSubmit, clickSend, pickHomeCard } from './conversationSubmit.testHarness';
import { createRoot } from 'react-dom/client';
import { safeSessionStorage } from '../utils/safeStorage';
import { useLandingDraft } from './useLandingDraft';
import { consumeSuperAgentHandoff } from '../motion/superAgentHandoff';
import * as handoff from './optimisticHandoff';
import { buildHandoffDraftSeed, type LandingEntry } from './optimisticHandoff';
import { $getRoot, getNearestEditorFromDOMNode } from 'lexical';
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import type { LocalAgent } from '../../../shared/local-agents';
import * as gameCatalog from '../motion/game/gameCatalog';
import * as client from './superAgentClient';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';

it('landing regression: uses the prepared landing ID on a manual cloud game turn', async () => {
  setCachedCloudDisklessMode(true);
  try {
    const agents: LocalAgent[] = [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }];
    const brief = renderForSubmit({ agents, engine: 'codex', onSendResult: true,
      draftSeed: { text: 'Cyberpunk', mode: 'game', requestId: 'landing', prepareLanding: () => 'landing' } });
    await clickSend();
    expect(brief.sends[0]?.meta).toMatchObject({ mode: 'game', requestId: 'landing' });
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

const landingOptions = {
  requestedMode: null,
  agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }] as LocalAgent[],
  engine: 'codex',
};

it('restores the original landing request and preparation callback after a failed instant preview handoff', async () => {
  const text = 'Change the sky to orange';
  const requestId = 'landing-preview';
  const prepareLanding = vi.fn(() => requestId);
  const preview = vi.fn().mockResolvedValue(false);
  const prepareTurn = vi.spyOn(handoff, 'prepareDraftTurn');
  try {
    const { sends } = renderForSubmit({
      ...landingOptions, onSendResult: true, draftSeed: { text, requestId, prepareLanding },
      chat: { id: '__instant_starter_preview__', title: 'Preview', state: 'idle', engine: 'codex',
        createdAt: 1, updatedAt: 1, messages: [], artifacts: [], approvals: [], permissionMode: 'on-request' },
      onResolveInstantHandoff: vi.fn().mockReturnValueOnce({ prompt: text }).mockReturnValue(null),
      onHandoffInstantStarter: preview,
    });
    await clickSend();
    expect(preview).toHaveBeenCalledTimes(1);
    expect(sends).toHaveLength(0);
    expect(container!.querySelector('.om-sa-composer-editor')?.textContent).toContain(text);
    await clickSend();
    expect(prepareTurn.mock.calls[0]?.[0]).toMatchObject({ requestId, prepareLanding });
    expect(prepareLanding).toHaveBeenCalledExactlyOnceWith(text, []);
    expect(sends).toMatchObject([{ text, meta: { requestId } }]);
  } finally {
    prepareTurn.mockRestore();
  }
});

it('explains each blocked Send and detaches a cleared homepage draft even when storage stays full', async () => {
  const owner = { appUserId: 'a', userId: 'u', workspaceId: 'w' };
  const notice = vi.fn();
  const consumeSource = vi.fn();
  const hook = createRoot(document.createElement('div'));
  let draft!: ReturnType<typeof useLandingDraft>;
  function Hook() {
    draft = useLandingDraft({ active: false, cloudGuest: false, cloudAccountEpoch: 1, chatId: null,
      onNotice: notice, consumeSource, applyPendingHandoff: vi.fn() }, async () => owner);
    return null;
  }
  const storage = safeSessionStorage()!;
  const original = storage.setItem.bind(storage);
  const save = vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
    if (key === 'om:studio:landing-draft:v1') throw new Error('full');
    original(key, value);
  });
  try {
    await act(async () => hook.render(<Hook />));
    const entry: LandingEntry = { prompt: 'Homepage text', requestId: 'landing', autoSend: false, hiddenInstructions: 'Old instructions' };
    expect(draft.remember(owner, entry, false)).toBe(false);
    const first = renderForSubmit({ ...landingOptions, onSendResult: true,
      draftSeed: buildHandoffDraftSeed(1, entry), onLandingEditor: draft.onEditor });
    await flush();
    const editor = getNearestEditorFromDOMNode(container!.querySelector('.om-sa-composer-editor')!)!;
    expect(notice).toHaveBeenCalledTimes(1);
    for (let click = 0; click < 2; click++) {
      notice.mockClear();
      await clickSend();
      expect(first.sends).toHaveLength(0);
      expect.soft(notice).toHaveBeenCalledExactlyOnceWith('Your prompt was not saved. Copy it before leaving this page.');
      expect(container!.querySelector('.om-sa-composer-editor')?.textContent).toContain(entry.prompt);
    }
    await act(async () => editor.update(() => { $getRoot().clear(); }));
    await flush();
    await act(async () => editor.update(() => { $getRoot().selectEnd().insertText('Unrelated prompt'); }));
    await flush();
    await clickSend();
    expect.soft(consumeSource).toHaveBeenCalledExactlyOnceWith('landing');
    expect(first.sends).toHaveLength(1);
    expect(first.sends[0].text).toBe('Unrelated prompt');
    expect(first.sends[0].meta?.requestId).toBeUndefined();
    expect(first.sends[0].meta?.hiddenInstructions).toBeUndefined();
  } finally {
    save.mockRestore();
    await act(async () => hook.unmount());
  }
});

it('prepares only once on double click and keeps the ID on retry', async () => {
  setCachedCloudDisklessMode(true);
  try {
    const prepare = vi.fn(() => 'landing');
    const brief = renderForSubmit({
      ...landingOptions, onSendResult: false,
      draftSeed: { text: 'test', requestId: 'landing', prepareLanding: prepare },
    });
    await flush();
    const send = container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
    await act(async () => { send.click(); send.click(); });
    await flush();
    expect(brief.sends).toHaveLength(1);
    await clickSend();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(brief.sends.map(x => x.meta?.requestId)).toEqual(['landing', 'landing']);
  } finally { setCachedCloudDisklessMode(null); }
});

it('blocks a recovered upload beyond the attachment limit without clearing or preparing the draft', async () => {
  const files = Array.from({ length: 30 }, (_, i) => ({ id: String(i), kind: 'file' as const, title: i + '.png' }));
  const recovered = { id: 'retry', kind: 'file' as const, title: 'first' };
  const prepare = vi.fn(() => 'landing');
  const brief = renderForSubmit({
    ...landingOptions, onSendResult: true, attachments: [...files, recovered],
    draftSeed: { text: 'Keep my draft', requestId: 'landing', prepareLanding: prepare },
  });
  await clickSend();
  expect(brief.sends).toHaveLength(0);
  expect(prepare).not.toHaveBeenCalled();
  expect(brief.errors).toEqual(['Limit of 30 files reached']);
  expect(brief.onAttachmentsChange).not.toHaveBeenCalled();
  expect(container!.querySelector('.om-sa-composer-editor')?.textContent).toContain('Keep my draft');
});

it.each(['success', 'copy failure', 'retry copy', 'turn failure', 'retry', 'cancel', 'replace', 'reselect', 'edit'])(
  'hands a landing draft to the built-in template flow on Send: %s', async scenario => {
    const template = gameCatalog.bundledGames.find(game => game.id === 'apex-drift-3d')!;
    const publicationId = 'ebefbc63-f55e-4d9f-95b7-202570c11aef';
    const requests: string[] = [];
    const key = 'om:studio:landing-draft:v1';
    const storage = safeSessionStorage()!;
    const storedAtCopy: (string | null)[] = [];
    const other = gameCatalog.bundledGames.find(game => game.id === 'archero-bow-legend')!;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const card = url.includes('/games/archero-bow-legend/') ? other : template;
      if (url.includes('/games/' + card.id + '/card')) return Response.json({ ...card, templatePublicationId: publicationId });
      if (init?.method === 'POST' && url.includes('/games/' + card.id + '/remix')) {
        requests.push(JSON.parse(String(init.body)).requestId);
        storedAtCopy.push(storage.getItem(key));
        if (['copy failure', 'retry copy'].includes(scenario) && requests.length === 1) throw new TypeError('lost copy response');
        return Response.json({
          game: { ...card, id: card.id + '-copy', source: 'mine', remixOf: card.id, status: 'ready' },
          agentInstruction: 'Edit the copy',
        });
      }
      return Response.json({ games: [] });
    }));
    setCachedCloudDisklessMode(true);
    const owner = { appUserId: 'a', userId: 'u', workspaceId: 'w' };
    const notice = vi.fn();
    const identify = async () => owner;
    const hook = createRoot(document.createElement('div'));
    let draft!: ReturnType<typeof useLandingDraft>;
    function Hook({ active }: { active: boolean }) {
      draft = useLandingDraft({
        active, cloudGuest: false, cloudAccountEpoch: 1, chatId: null, onNotice: notice, applyPendingHandoff: () => {},
      }, identify);
      return null;
    }
    const old = window.location.href;
    try {
      window.history.replaceState({}, '', '/agent');
      storage.clear();
      consumeSuperAgentHandoff();
      await act(async () => hook.render(<Hook key="one" active={false} />));
      const file = { id: 'logo', kind: 'file' as const, title: 'logo.png' };
      const entry: LandingEntry = {
        prompt: 'Use a winter track.', attachments: [file], requestId: 'landing', newChat: true, autoSend: false,
      };
      expect(draft.remember(owner, entry, false)).toBe(true);
      const first = renderForSubmit({
        ...landingOptions, onSendResult: scenario === 'success', draftSeed: buildHandoffDraftSeed(1, entry),
        onLandingEditor: draft.onEditor, attachments: [file],
      });
      await flush();
      await pickHomeCard('Apex Drift 3D game');
      const chip = () => container!.querySelector('.om-sa-game-remix-chip');
      const editor = () => container!.querySelector<HTMLElement>('.om-sa-composer-editor')!;
      const text = editor().textContent;
      expect(text).toContain('Use a winter track.');
      expect(storage.getItem(key)).not.toBeNull();
      await clickSend();
      expect(storedAtCopy).toEqual([null]);
      expect(requests[0]).toMatch(/^og-first:/);
      if (['copy failure', 'retry copy'].includes(scenario)) expect(first.sends).toHaveLength(0);
      else expect(first.sends[0].meta?.requestId).toBe(requests[0]);
      if (scenario !== 'success') {
        expect(editor().textContent).toBe(text);
        expect(chip()?.textContent).toBe('Apex Drift 3D game');
        expect(container!.querySelector('.om-sa-attachment-chip')?.textContent).toContain(file.title);
      }
      if (scenario === 'retry copy') {
        await clickSend();
        expect(requests).toEqual([requests[0], requests[0]]);
        expect(first.sends[0].meta).toMatchObject({
          requestId: requests[0], overrideAttachments: [file, { id: template.id + '-copy' }],
        });
      } else if (scenario === 'cancel') {
        await act(async () => chip()!.querySelector<HTMLButtonElement>('.om-sa-chip-remove')!.click());
        expect(chip()).toBeNull();
        await clickSend();
        expect(requests).toHaveLength(1);
        expect(first.sends[1].meta?.requestId).toBeUndefined();
        expect(first.sends[1].meta?.initialArtifact).toBeUndefined();
        expect(first.sends[1].meta?.overrideAttachments).toEqual([file]);
      } else if (['retry', 'replace', 'reselect', 'edit'].includes(scenario)) {
        if (scenario === 'replace') first.render({ id: 2, game: other });
        if (scenario === 'reselect') await pickHomeCard('Apex Drift 3D game');
        if (scenario === 'edit') {
          await act(async () => {
            getNearestEditorFromDOMNode(editor())!.update(() => { $getRoot().selectEnd().insertText(' Add snow.'); });
          });
        }
        await clickSend();
        if (scenario === 'retry') expect(requests).toHaveLength(1);
        else {
          expect(requests).toHaveLength(2);
          expect(requests[1]).toMatch(/^og-first:/);
          expect(requests[1]).not.toBe(requests[0]);
        }
        const id = (scenario === 'replace' ? other.id : template.id) + '-copy';
        expect(first.sends[1].meta).toMatchObject({
          requestId: requests.at(-1), initialArtifact: { projectId: id }, overrideAttachments: [file, { id }],
        });
        expect(first.sends[1].text).toContain('Use a winter track.');
      }
      expect(storage.getItem(key)).toBeNull();
      await act(async () => hook.render(<Hook key="two" active />));
      await flush();
      expect(consumeSuperAgentHandoff()).toBeNull();
    } finally {
      await act(async () => hook.unmount());
      window.history.replaceState({}, '', old);
      storage.clear();
      setCachedCloudDisklessMode(null);
    }
  },
);

it('keeps the landing draft when the template cannot fit in a full attachment tray', async () => {
  const attachments = Array.from({ length: 30 }, (_, i) => ({ id: String(i), kind: 'file' as const, title: i + '.png' }));
  const consumeLanding = vi.fn(() => true);
  const brief = renderForSubmit({
    ...landingOptions, onSendResult: true, attachments,
    draftSeed: { text: 'Keep all files', requestId: 'landing', prepareLanding: () => 'landing', consumeLanding },
  });
  await flush();
  await pickHomeCard('Apex Drift 3D game');
  await clickSend();
  expect(brief.errors).toEqual(['Remove an attachment to make room for the template.']);
  expect(brief.sends).toHaveLength(0);
  expect(consumeLanding).not.toHaveBeenCalled();
  expect(brief.onAttachmentsChange).not.toHaveBeenCalled();
});

it('sends all remaining files after removing one from a recovered tray of 31', async () => {
  const attachments = Array.from({ length: 31 }, (_, i) => ({ id: String(i), kind: 'file' as const, title: i + '.png' }));
  const prepare = vi.fn(() => 'landing');
  const brief = renderForSubmit({
    ...landingOptions, onSendResult: true, attachments,
    draftSeed: { text: 'Keep my draft', requestId: 'landing', prepareLanding: prepare },
  });
  await clickSend();
  expect(brief.sends).toHaveLength(0);
  const chip = container!.querySelector('.om-sa-attachment-chip')!;
  await act(async () => chip.querySelector<HTMLButtonElement>('.om-sa-chip-remove')!.click());
  await clickSend();
  expect(brief.sends[0].meta?.overrideAttachments).toEqual(attachments.slice(1));
  expect(prepare).toHaveBeenCalledTimes(1);
});

it('restores text typed while a manual attachment upload is still pending', async () => {
  const owner = { appUserId: 'a', userId: 'u', workspaceId: 'w' };
  const hook = createRoot(document.createElement('div'));
  const identify = async () => owner;
  let draft!: ReturnType<typeof useLandingDraft>;
  function Hook({ active }: { active: boolean }) {
    draft = useLandingDraft({ active, cloudGuest: false, cloudAccountEpoch: 1, chatId: null,
      applyPendingHandoff: vi.fn() }, identify);
    return null;
  }
  const old = window.location.href;
  const storage = safeSessionStorage()!;
  let finish!: (file: Awaited<ReturnType<typeof client.uploadSuperAgentFile>>) => void;
  const upload = vi.spyOn(client, 'uploadSuperAgentFile').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  try {
    window.history.replaceState({}, '', '/agent');
    storage.clear();
    consumeSuperAgentHandoff();
    await act(async () => hook.render(<Hook key="original" active={false} />));
    const entry = { prompt: 'From home', requestId: 'landing', autoSend: false };
    expect(draft.remember(owner, entry, false)).toBe(true);
    const result = renderForSubmit({ ...landingOptions, onSendResult: true,
      draftSeed: buildHandoffDraftSeed(1, entry), onLandingEditor: draft.onEditor });
    await flush();
    const input = container!.querySelector<HTMLInputElement>('input[type="file"]:not([webkitdirectory])')!;
    Object.defineProperty(input, 'files', { value: [new File(['studio'], 'mine.txt', { type: 'text/plain' })] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    expect(upload).toHaveBeenCalledTimes(1);
    const editor = getNearestEditorFromDOMNode(container!.querySelector('.om-sa-composer-editor')!)!;
    await act(async () => editor.update(() => { $getRoot().selectEnd().insertText(' my new words'); }));
    await flush();
    expect(container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.disabled).toBe(true);
    await act(async () => hook.render(<Hook key="reload" active />));
    await flush();
    expect(consumeSuperAgentHandoff()).toMatchObject({ prompt: 'From home my new words', autoSend: false });
    expect(result.sends).toHaveLength(0);
  } finally {
    if (finish) await act(async () => finish({ kind: 'file', id: 'mine', title: 'mine.txt', filePath: 'mine.txt' }));
    upload.mockRestore();
    await act(async () => hook.unmount());
    storage.clear();
    window.history.replaceState({}, '', old);
  }
});
