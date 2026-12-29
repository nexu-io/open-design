import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import type { GameCard } from '../../../shared/game-contract';
import type { LocalAgent } from '../../../shared/local-agents';
import type { SuperAgentChat, SuperAgentDesignModuleId, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import { ConversationStream } from './ConversationStream';
import type { SuperAgentCreationModeId } from './ModeComposerControls';

const trackedEvents: { event: string; properties: Record<string, unknown> }[] = [];
vi.mock('../motion/tracking', () => ({
  trackMotion: vi.fn(async (event: string, properties: Record<string, unknown>) => {
    trackedEvents.push({ event, properties });
    return 'queued';
  }),
}));

const { loadReportingTransport } = await import('../motion/reporting');
await loadReportingTransport();

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const flush = async () => {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
};

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  trackedEvents.length = 0;
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

let nextDraftSeedId = 1;

// Reflect the workspace's attachment updates while Send is in flight, including draft restoration.
function WithAttachments(props: React.ComponentProps<typeof ConversationStream>) {
  const [attachments, setAttachments] = useState(props.attachments);
  return <ConversationStream {...props} attachments={attachments} onAttachmentsChange={next => {
    setAttachments(next);
    props.onAttachmentsChange(next);
  }} />;
}

function renderForSubmit(options: {
  agents: LocalAgent[];
  engine: string;
  onSendResult: boolean;
  onLandingEditor?: React.ComponentProps<typeof ConversationStream>['onLandingEditor'];
  chat?: SuperAgentChat;
  onResolveInstantHandoff?: React.ComponentProps<typeof ConversationStream>['onResolveInstantHandoff'];
  onHandoffInstantStarter?: React.ComponentProps<typeof ConversationStream>['onHandoffInstantStarter'];
  requestedMode?: SuperAgentCreationModeId | null;
  requestedModeExplicit?: boolean;
  onUpdateQueued?: React.ComponentProps<typeof ConversationStream>['onUpdateQueued'];
  requestedDesignModule?: SuperAgentDesignModuleId;
  attachments?: SuperAgentResourceAttachment[];
  promptText?: string;
  draftSeed?: Omit<import('./optimisticHandoff').SuperAgentDraftSeed, 'id'>;
  gameTemplateSeed?: { id: number; game: GameCard };
}) {
  const sends: { text: string; meta?: Record<string, unknown> }[] = [];
  const errors: string[] = [];
  const draftSeedId = nextDraftSeedId++;
  const resolvedDraftSeed = options.draftSeed
    ? { id: draftSeedId, ...options.draftSeed }
    : options.promptText !== undefined
      ? { id: draftSeedId, text: options.promptText }
      : undefined;
  const onError = vi.fn((msg: string) => { errors.push(msg); });
  const onAttachmentsChange = vi.fn();
  const render = (gameTemplateSeed = options.gameTemplateSeed) => act(() => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WithAttachments
          key={draftSeedId}
          onLandingEditor={options.onLandingEditor}
          active
          chat={options.chat ?? null}
          onResolveInstantHandoff={options.onResolveInstantHandoff}
          onHandoffInstantStarter={options.onHandoffInstantStarter}
          requestedMode={options.requestedMode === undefined ? 'game' : options.requestedMode}
          requestedDesignModule={options.requestedDesignModule ?? null}
          requestedModeExplicit={options.requestedModeExplicit}
          onUpdateQueued={options.onUpdateQueued}
          loading={false}
          loadFailed={false}
          sending={false}
          sidebarOpen={false}
          viewerOpen={false}
          counts={null}
          attachments={options.attachments ?? []}
          {...(resolvedDraftSeed ? { draftSeed: resolvedDraftSeed } : {})}
          gameTemplateSeed={gameTemplateSeed}
          agents={options.agents}
          selection={{ engine: options.engine, model: 'default', reasoning: 'default' }}
          permissionMode="auto"
          onRetryLoad={vi.fn()}
          onOpenSidebar={vi.fn()}
          onToggleViewer={vi.fn()}
          onRenameChat={vi.fn()}
          onChangeSelection={vi.fn()}
          onChangePermissionMode={vi.fn()}
          onSend={async (text, meta) => {
            sends.push({ text, meta: meta as Record<string, unknown> });
            return options.onSendResult;
          }}
          onStop={vi.fn()}
          onApprove={vi.fn()}
          onAttachmentsChange={onAttachmentsChange}
          onOpenArtifactId={vi.fn()}
          onOpenFilePath={vi.fn()}
          onOpenWebUrl={vi.fn()}
          onCopyText={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
          onError={onError}
        />
      </I18nProvider>,
    );
  });
  render();
  return { sends, errors, onError, onAttachmentsChange, render };
}

async function clickSend() {
  await flush();
  const sendBtn = container!.querySelector<HTMLButtonElement>('.om-sa-send-btn');
  expect(sendBtn).toBeTruthy();
  expect(sendBtn!.disabled).toBe(false);
  await act(async () => { sendBtn!.click(); });
  await flush();
  await flush();
}

async function pickHomeCard(label: string) {
  const cards = [...container!.querySelectorAll<HTMLButtonElement>('.om-sa-prompt-starter-card')];
  const card = cards.find(item => item.textContent?.includes(label));
  expect(card).toBeTruthy();
  await act(async () => { card!.click(); });
  await flush();
  expect(container!.querySelector('.om-sa-home')).toBeTruthy();
  expect(container!.querySelectorAll('.om-sa-prompt-starter-card')).toHaveLength(4);
  expect(container!.querySelector('.om-sa-composer-top-bar, .om-sa-active-mode-pill')).toBeNull();
}

export { trackedEvents, container, root, flush, renderForSubmit, clickSend, pickHomeCard };
