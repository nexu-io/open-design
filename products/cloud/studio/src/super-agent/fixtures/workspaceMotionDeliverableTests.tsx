import { act } from 'react';
import type { Root } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { apiUrl } from '../../../../shared/api-paths';
import { assetMediaUrl } from '../../../../shared/asset-library';
import { SUPER_AGENT_API, type SuperAgentChat } from '../../../../shared/super-agent';
import { I18nProvider } from '../../i18n/I18n';
import { setClientCacheOverrideForTest } from '../../utils/clientCacheMode';
import { SuperAgentWorkspace } from '../SuperAgentWorkspace';
import { clearSuperAgentCache, peekCachedSuperAgentChat } from '../superAgentClient';

type MockEventSourceLike = {
  listeners: Map<string, Set<(event: MessageEvent) => void>>;
};

export function registerWorkspaceMotionDeliverableTests(deps: {
  current: () => { root: Root; container: HTMLDivElement };
  chatId: string;
  sampleChat: SuperAgentChat;
  flush: () => Promise<void>;
  latestEventSource: () => MockEventSourceLike;
}) {
  const { current, chatId: defaultChatId, sampleChat, flush, latestEventSource } = deps;

  it.each(['missing', 'conflicting'])('keeps every MP4, preserves a manual tab on SSE updates and restores the archive on playback failure (%s PATCH metadata)', async mode => {
    const { root, container } = current();
    const chatId = '32b46dfe-acd6-4fa8-84da-21861c8bcdf5';
    const motionExport = (jobId: string, projectId: string, createdAt: number, exportRequestedAt?: number): SuperAgentChat['artifacts'][number] => ({
      id: `export:${jobId}`,
      kind: 'motion-export',
      title: jobId,
      projectId,
      jobId,
      downloadUrl: apiUrl(`exports/${jobId}/file`),
      createdAt,
      updatedAt: createdAt,
      exportRequestedAt,
    });
    const first = motionExport('First review', 'motion-a', 2000);
    const second = motionExport('Second review', 'motion-a', 3000);
    const other = motionExport('Other project', 'motion-b', 4000);
    const latest = motionExport('Final export', 'motion-a', 5000, 4500);
    const late = motionExport('Older job reported late', 'motion-a', 6000, 4200);
    const archive: SuperAgentChat['artifacts'][number] = {
      id: 'asset:a:v', kind: 'asset-video', title: 'Archived reel', assetId: 'a', versionId: 'v',
      sourceExportJobId: second.jobId, url: assetMediaUrl('a', 'v'), createdAt: 3001, updatedAt: 3001,
    };
    const initial: SuperAgentChat = {
      ...sampleChat, id: chatId, state: 'idle', approvals: [],
      messages: [{ id: 'export-prompt', role: 'user', text: 'Export the video', createdAt: 1000 }],
      artifacts: [first, second, other, archive], activeArtifactId: first.id, updatedAt: 4000,
    };
    const baseFetch = globalThis.fetch;
    const patch = Promise.withResolvers<Response>();
    setClientCacheOverrideForTest(true);
    onTestFinished(() => { setClientCacheOverrideForTest(null); clearSuperAgentCache(); });
    let selected: string | undefined;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) !== `${SUPER_AGENT_API}/chats/${chatId}`) return baseFetch(input, init);
      if (!init?.method || init.method === 'GET') return Response.json({ conversation: initial });
      if (init.method === 'PATCH') {
        selected = JSON.parse(String(init.body)).activeArtifactId;
        return patch.promise;
      }
      throw new Error('Unexpected conversation method');
    });

    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace active chatId={chatId} onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    ));
    await flush();
    const openViewer = container.querySelector<HTMLButtonElement>('[aria-label="Artifact Viewer"]')!;
    await act(async () => openViewer.click());
    const cards = () => [...container.querySelectorAll('.om-sa-deliverable-card[data-kind="motion-export"] strong')]
      .map(item => item.getAttribute('title'));
    const tabs = () => [...container.querySelectorAll('.om-sa-viewer-tabs [role="tab"]')]
      .map(item => item.textContent);
    const playing = () => container.querySelector('.om-sa-media-stage video')?.getAttribute('src');
    await vi.waitFor(() => expect(playing()).toBe(first.downloadUrl));
    expect(cards()).toEqual(['Second review', 'Other project']);
    expect(tabs()).toContain('V1 · First review');
    await act(async () => container.querySelectorAll<HTMLButtonElement>('.om-sa-viewer-tabs [role="tab"]')[1].click());
    expect(playing()).toBe(second.downloadUrl);
    expect(container.querySelector('.om-sa-supporting-assets')).toBeNull();

    const listeners = latestEventSource().listeners.get('chat')!;
    expect(selected).toBe(second.id);
    const enriched = { ...initial, updatedAt: 4500, activeArtifactId: second.id, artifacts: [
      { ...first, exportAvailable: false },
      { ...second, archiveAssetId: 'a', archiveVersionId: 'v', durationSec: 12, exportAvailable: true }, other, archive,
    ] };
    const push = (chat: SuperAgentChat) => act(async () => {
      for (const listener of listeners) listener({ data: JSON.stringify(chat) } as MessageEvent);
    });
    await push(enriched);
    expect(container.textContent).toContain('00:12');
    const unavailable = { ...enriched, artifacts: [
      enriched.artifacts[0], { ...enriched.artifacts[1], exportAvailable: false }, other, archive,
    ] };
    const archiveVisible = () => Boolean(container.querySelector('.om-sa-supporting-assets [aria-label="Preview: Archived reel"]'));
    const conflict = mode === 'conflicting';
    if (conflict) {
      await push(unavailable);
      expect(archiveVisible()).toBe(true);
    }
    const delayed = { ...enriched, pinned: true, artifacts: conflict
      ? [first, { ...second, exportAvailable: true, durationSec: 13, archiveAssetId: 'old', archiveVersionId: 'old' },
        other, { ...archive, sourceExportJobId: other.jobId }]
      : [first, second, other, { ...archive, sourceExportJobId: undefined }],
    };
    await act(async () => patch.resolve(Response.json({ conversation: delayed })));
    await flush();
    expect.soft(container.textContent?.includes('00:12')).toBe(true);
    expect.soft(archiveVisible()).toBe(conflict);
    expect(peekCachedSuperAgentChat(chatId)?.pinned).toBe(true);
    expect(peekCachedSuperAgentChat(chatId)?.artifacts).toEqual(conflict ? unavailable.artifacts : enriched.artifacts);
    if (conflict) {
      const restored = { ...enriched, artifacts: [
        enriched.artifacts[0], { ...enriched.artifacts[1], durationSec: 14 }, other, archive,
      ] };
      await push(restored);
      expect(archiveVisible()).toBe(false);
      expect(container.textContent).toContain('00:14');
      expect(peekCachedSuperAgentChat(chatId)?.artifacts).toEqual(restored.artifacts);
    }

    await act(async () => {
      const next = { ...initial, artifacts: [...initial.artifacts, latest, late], activeArtifactId: late.id, updatedAt: 6000 };
      for (const listener of listeners) listener({ data: JSON.stringify(next) } as MessageEvent);
    });
    await flush();
    expect(cards()).toEqual(['Final export', 'Other project']);
    expect(tabs()).toEqual(['V1 · First review', 'V2 · Second review', 'Other project', 'Archived reel', 'V4 · Final export', 'V3 · Older job reported late']);
    expect(playing()).toBe(second.downloadUrl);
    expect(container.querySelector('.om-sa-export-title strong')?.getAttribute('title')).toBe('Final export');
    await act(async () => container.querySelector('.om-sa-media-stage video')!.dispatchEvent(new Event('error')));
    expect(archiveVisible()).toBe(true);
    // Playback recovery clears the failed export flag and re-hides the duplicate library archive.
    await act(async () => container.querySelector('.om-sa-media-stage video')!.dispatchEvent(new Event('canplay')));
    expect(archiveVisible()).toBe(false);
  });

  it('returns from a hand-picked image to a newly presented Design project or Motion export', async () => {
    const { root, container } = current();
    const [design, image] = sampleChat.artifacts;
    await act(async () => root.render(<I18nProvider initialLocale="en">
      <SuperAgentWorkspace active chatId={defaultChatId} onChatIdChange={vi.fn()} onOpenDesignProject={vi.fn()}
        onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()} onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
    </I18nProvider>));
    await flush();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Artifact Viewer"]')!.click());
    const tabs = '.om-sa-viewer-tabs [role="tab"]';
    await act(async () => container.querySelectorAll<HTMLButtonElement>(tabs)[1].click());
    await flush();
    expect(container.querySelector('.om-sa-media-stage img')?.getAttribute('src')).toBe(image.url);
    const presented = { ...sampleChat, updatedAt: 5000, artifacts: [{ ...design, presentedAt: 5000 }, image] };
    await act(async () => {
      for (const listener of latestEventSource().listeners.get('chat')!) {
        listener({ data: JSON.stringify(presented) } as MessageEvent);
      }
    });
    expect(container.querySelector(tabs + '[aria-selected="true"]')?.textContent).toContain(design.title);

    // Selecting the non-motion image again must not block auto-presenting an incoming motion-export.
    await act(async () => container.querySelectorAll<HTMLButtonElement>(tabs)[1].click());
    await flush();
    const incomingExport: SuperAgentChat['artifacts'][number] = {
      id: 'export:new-cut',
      kind: 'motion-export',
      title: 'Fresh Cut',
      projectId: 'motion-z',
      jobId: 'new-cut',
      downloadUrl: apiUrl('exports/new-cut/file'),
      createdAt: 6000,
      updatedAt: 6000,
    };
    const withExport: SuperAgentChat = {
      ...presented,
      updatedAt: 6000,
      activeArtifactId: incomingExport.id,
      artifacts: [...presented.artifacts, incomingExport],
    };
    await act(async () => {
      for (const listener of latestEventSource().listeners.get('chat')!) {
        listener({ data: JSON.stringify(withExport) } as MessageEvent);
      }
    });
    expect(container.querySelector(tabs + '[aria-selected="true"]')?.textContent).toContain('Fresh Cut');
  });
}
