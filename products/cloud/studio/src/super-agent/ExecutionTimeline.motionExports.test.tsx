// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { ArtifactDeliverableCard } from './ArtifactDeliverableCard';
import { apiUrl } from '../../../shared/api-paths';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { browserUAs, electronUA } from '../utils/exportDownloadFixtures';
import { MotionExportHistory } from './motionExportCardPresentation';
import { ExecutionTimeline } from './ExecutionTimeline';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function baseChat(): SuperAgentChat {
  return {
    id: 'chat-motion-exports',
    title: 'Motion exports',
    intent: 'video',
    engine: 'claude',
    model: 'claude-sonnet-4-6',
    permissionMode: 'auto',
    state: 'idle',
    createdAt: 1,
    updatedAt: 20,
    messages: [],
    artifacts: [],
    approvals: [],
  };
}

describe('ExecutionTimeline motion exports', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    container?.remove();
    container = null;
    vi.restoreAllMocks();
  });

  it.each([true, false])('extracts the MP4 cover independently of playback and shows only media duration (cloud=%s)', cloud => {
    setCachedCloudDisklessMode(cloud);
    const loads: string[] = [];
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function (this: HTMLMediaElement) {
      loads.push(this.getAttribute('src') || '');
    });
    const artifact: SuperAgentArtifact = {
      id: 'export:test', kind: 'motion-export', jobId: 'test', title: 'Film',
      downloadUrl: apiUrl('exports/test/file'), durationSec: cloud ? 65.2 : undefined,
      exportRequestedAt: '2026-10-05T10:15:00Z', createdAt: 10, updatedAt: 90000,
    };
    const onOpenArtifactId = vi.fn();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    act(() => root!.render(
      <I18nProvider initialLocale="en">
        <ArtifactDeliverableCard artifact={artifact} layout="hero" onOpenArtifactId={onOpenArtifactId}
          motionExportMeta={{ versionNumber: 1, totalVersions: 2, isLatest: false }} />
      </I18nProvider>,
    ));
    expect(loads).toContain(cloud ? apiUrl('exports/test/view?frame=1') : apiUrl('exports/test/file'));
    expect(container.querySelector('.om-sa-deliverable-stage video')).toBeNull();
    expect(container.textContent).toContain('V1');
    expect(container.textContent).toContain('Read-only video. Edits apply to the latest project.');
    expect(container.textContent).toContain(new Date(artifact.exportRequestedAt!).toLocaleString('en', { dateStyle: 'short', timeStyle: 'short' }));
    expect(container.textContent?.includes('01:05')).toBe(cloud);
    expect(container.textContent).not.toContain('01:30');
    expect(container.querySelector('a[download]')?.getAttribute('href')).toBe(
      cloud ? apiUrl('exports/test/download') : apiUrl('exports/test/file'),
    );
    act(() => container!.querySelector<HTMLButtonElement>('.om-sa-deliverable-stage')!.click());
    expect(onOpenArtifactId).toHaveBeenCalledWith(artifact.id);
    setCachedCloudDisklessMode(false);
  });

  it('binds each export once and collapses only the six remaining audio rows after archive filtering', async () => {
    const chat: SuperAgentChat = {
      ...baseChat(),
      messages: [
        { id: 'u1', role: 'user', text: 'First', createdAt: 1 },
        { id: 'a1', role: 'assistant', text: 'Done', createdAt: 3, artifactIds: ['e1', 'e2', 'v1'] },
        { id: 'u2', role: 'user', text: 'Second', createdAt: 10 },
        { id: 'a2', role: 'assistant', text: 'Rechecked', createdAt: 15, artifactIds: ['e1', 'e2', 'v2'] },
      ],
      artifacts: [
        { id: 'e1', kind: 'motion-export', title: 'Original', jobId: 'one', projectId: 'm', downloadUrl: '/one', createdAt: 2, updatedAt: 14 },
        { id: 'e2', kind: 'motion-export', title: 'Revision', jobId: 'two', projectId: 'm', originTurnMessageId: 'u2', downloadUrl: '/two', createdAt: 11, updatedAt: 11 },
        { id: 'v1', kind: 'asset-video', title: 'One', sourceExportJobId: 'one', url: '/v1', createdAt: 2, updatedAt: 2 },
        { id: 'v2', kind: 'asset-video', title: 'Two', sourceExportJobId: 'two', url: '/v2', createdAt: 11, updatedAt: 11 },
        ...Array.from({ length: 6 }, (_, n) => ({
          id: 'track' + n, kind: 'asset-audio' as const, title: 'Track ' + n, url: '/audio/' + n, createdAt: 12, updatedAt: 12,
        })),
      ],
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root!.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline chat={chat} busy={false} sending={false} onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()} onCopyText={vi.fn()} onApprove={vi.fn()} />
      </I18nProvider>,
    ));
    const groups = container.querySelectorAll('.om-sa-deliverables-group');
    expect(groups).toHaveLength(2);
    expect([...groups].map(group => [...group.querySelectorAll('.om-sa-deliverable-card strong')].map(title => title.getAttribute('title'))))
      .toEqual([['Original'], ['Revision']]);
    expect(groups[0].querySelector('.om-sa-supporting-assets')).toBeNull();
    expect(groups[1].querySelector('.om-sa-supporting-filter-pill')).toBeNull();
    expect(groups[1].textContent).not.toContain('Videos');
    expect(groups[1].querySelectorAll('.om-sa-audio-row')).toHaveLength(4);
    const expand = groups[1].querySelector<HTMLButtonElement>('.om-sa-supporting-expand-btn')!;
    expect(expand.textContent).toContain('Show 2 more audio');
    await act(async () => expand.click());
    expect(groups[1].querySelectorAll('.om-sa-audio-row')).toHaveLength(6);
  });
});

describe.each(['conversation', 'history'])('%s download', surface => {
  it.each([
    ...browserUAs.map(({ client, ua }) => ({ client, ua, desktop: false, prefix: '', disposition: '', filename: '' })),
    { client: 'Electron', ua: electronUA, desktop: true, prefix: '',
      disposition: `attachment; filename="fallback.gif"; filename*=UTF-8''${encodeURIComponent('影片.gif')}`, filename: '影片.gif' },
    { client: 'legacy', ua: '', desktop: true, prefix: '', disposition: '', filename: 'Film.mp4' },
    { client: 'legacy', ua: '', desktop: true, prefix: '/studio/_api/site',
      disposition: 'attachment; filename="stored.webm"', filename: 'stored.webm' },
    { client: 'Electron', ua: electronUA, desktop: true, prefix: '',
      disposition: "attachment; filename=clip.mov; filename*=UTF-8''%ZZ", filename: 'clip.mov' },
  ])('selects export delivery for $client with API prefix "$prefix" and filename "$filename"', async ({ desktop, prefix, ua, disposition, filename }) => {
    const { resetPublicBaseCache } = await import('../../../shared/public-base');
    const meta = document.createElement('meta');
    meta.name = 'od-public-base';
    meta.content = '/studio';
    Object.assign(meta.dataset, { origin: location.origin, api: prefix, auth: '/studio/_api/game', assets: '/studio-assets/game' });
    if (prefix) document.head.append(meta);
    resetPublicBaseCache();
    setCachedCloudDisklessMode(true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const notify = vi.fn();
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 503 }));
    if (ua) vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
    else vi.stubGlobal('__OPENMOTION_DESKTOP__', { getChromeState: vi.fn() });
    try {
      const artifact = { id: 'e', kind: 'motion-export', title: 'Film', jobId: 'one', createdAt: 1, updatedAt: 1 } as const;
      act(() => root.render(<I18nProvider initialLocale="en">
        {surface === 'conversation'
          ? <ArtifactDeliverableCard artifact={artifact} layout="hero" onNotify={notify} />
          : <MotionExportHistory clips={[artifact]} onOpen={vi.fn()} onNotify={notify}
              versions={new Map([['e', { versionNumber: 1, totalVersions: 2, isLatest: false }]])} />}
      </I18nProvider>));
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      await act(async () => { host.querySelector('a[download]')!.dispatchEvent(event); });
      if (!desktop) {
        expect(event.defaultPrevented).toBe(false);
        expect(host.querySelector('a[download]')!.getAttribute('href')).toBe('/motion-api/exports/one/download');
        expect(fetch).not.toHaveBeenCalled();
        return;
      }
      expect(event.defaultPrevented).toBe(true);
      const url = prefix + '/motion-api/exports/one/download?delivery=stream';
      expect(fetch).toHaveBeenCalledWith(url, expect.objectContaining({ method: 'HEAD' }));
      expect(notify).toHaveBeenCalledWith(expect.stringMatching(/download failed/i), 'error');
      fetch.mockResolvedValue(new Response(null, { headers: { 'Content-Disposition': disposition } }));
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      await act(async () => { host.querySelector('a[download]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
      expect(click.mock.instances[0].getAttribute('href')).toBe(url);
      expect(click.mock.instances[0].download).toBe(surface === 'history' ? 'Film V1.mp4' : filename);
    } finally {
      act(() => root.unmount());
      host.remove();
      meta.remove();
      resetPublicBaseCache();
      setCachedCloudDisklessMode(null);
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
});
