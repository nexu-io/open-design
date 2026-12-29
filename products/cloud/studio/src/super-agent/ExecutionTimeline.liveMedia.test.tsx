// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { ExecutionTimeline, SuperAgentLiveProgressDock } from './ExecutionTimeline';

vi.mock('../motion/gatewayClient', () => ({ gatewayRequest: vi.fn(async () => ({ state: 'signed-out', consoleUrl: '' })) }));

describe('ExecutionTimeline live media remote_ready isolation (OPEND-7941)', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
  });

  it('excludes remote_ready jobs from live turn status hijack in both resolveLiveTurnStatusText and resolveConsumerLiveActivity', async () => {
    const now = Date.now();
    const remoteReadyOnlyChat: SuperAgentChat = {
      id: 'chat-remote-ready-no-hijack',
      title: 'Space Shooter',
      intent: 'game',
      engine: 'codex',
      model: 'default',
      permissionMode: 'auto',
      state: 'running',
      createdAt: now - 45_000,
      updatedAt: now,
      turnActivity: {
        phase: 'tool',
        activeToolName: 'opendesign_file_write',
        label: 'Updating project files…',
        startedAt: now - 45_000,
        updatedAt: now,
        liveMediaJobs: [
          {
            id: 'aud-ready-1',
            modality: 'audio',
            capabilityId: 'music',
            title: 'Arcade BGM',
            state: 'running',
            stage: 'remote_ready',
            startedAt: now - 40_000,
            remoteCompletedAt: now - 36_000,
            updatedAt: now - 36_000,
          },
          {
            id: 'img-ready-1',
            modality: 'image',
            capabilityId: 'text-to-image',
            title: 'Starship Sprite',
            state: 'running',
            stage: 'remote_ready',
            startedAt: now - 38_000,
            remoteCompletedAt: now - 33_000,
            updatedAt: now - 33_000,
          },
        ],
      },
      messages: [
        { id: 'u1', role: 'user', text: 'Build a space shooter game', createdAt: now - 45_000 },
      ],
      artifacts: [],
      approvals: [],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <div>
            <SuperAgentLiveProgressDock
              chat={remoteReadyOnlyChat}
              busy
              sending={false}
              engineLabel="Codex"
            />
            <ExecutionTimeline
              chat={remoteReadyOnlyChat}
              busy
              sending={false}
              engineLabel="Codex"
              onOpenArtifactId={vi.fn()}
              onPreviewAttachment={vi.fn()}
              onApprove={vi.fn()}
              onCopyText={vi.fn()}
            />
          </div>
        </I18nProvider>,
      );
    });

    const dockStatus = container.querySelector('.om-sa-progress-dock .om-sa-live-status-label')?.textContent;
    const inlineStatus = container.querySelector('.om-sa-live-digest .om-sa-live-status-label')?.textContent;
    expect(dockStatus).toBe('Updating project files…');
    expect(inlineStatus).toBe('Working on your request…');
    expect(dockStatus).not.toContain('Generated · waiting to save…');
    expect(inlineStatus).not.toContain('Generated · waiting to save…');

    const shelf = container.querySelector('.om-sa-live-media-shelf')!;
    expect(shelf.querySelectorAll('.om-sa-visual-card--live[data-live-stage="remote_ready"]')).toHaveLength(1);
    expect(shelf.querySelectorAll('.om-sa-audio-row--live[data-live-stage="remote_ready"]')).toHaveLength(1);
    expect(shelf.textContent).toContain('Generated · waiting to save…');

    const mixedChat: SuperAgentChat = {
      ...remoteReadyOnlyChat,
      turnActivity: {
        ...remoteReadyOnlyChat.turnActivity!,
        phase: 'thinking',
        activeToolName: undefined,
        label: undefined,
        liveMediaJobs: [
          ...remoteReadyOnlyChat.turnActivity!.liveMediaJobs!,
          {
            id: 'aud-gen-2',
            modality: 'audio',
            capabilityId: 'sound-effects',
            title: 'Laser Zap',
            state: 'running',
            stage: 'generating',
            startedAt: now - 5_000,
            updatedAt: now,
          },
        ],
      },
    };

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <div>
            <SuperAgentLiveProgressDock
              chat={mixedChat}
              busy
              sending={false}
              engineLabel="Codex"
            />
            <ExecutionTimeline
              chat={mixedChat}
              busy
              sending={false}
              engineLabel="Codex"
              onOpenArtifactId={vi.fn()}
              onPreviewAttachment={vi.fn()}
              onApprove={vi.fn()}
              onCopyText={vi.fn()}
            />
          </div>
        </I18nProvider>,
      );
    });

    expect(container.querySelector('.om-sa-progress-dock .om-sa-live-status-label')?.textContent).toBe('Generating sound effect… · Laser Zap');
    expect(container.querySelector('.om-sa-live-digest .om-sa-live-status-label')?.textContent).toBe('Generating sound effect… · Laser Zap');
  });
});
