// @vitest-environment happy-dom
// Verifies Turn-1 pre-scaffolding rules across Game, Design, and Motion modes:
// - Blank prompts without a selected template NEVER eagerly create projects on Turn 1.
// - Explicit template remixes still pre-scaffold (built-in Game templates even when signed out;
//   external Game, Design, and Motion templates gated on engineReadyForScaffold).
// - Failed external Game template sends clean up the draft and suppress game_create_result.
import { isTemplateCatalogRequest, typeInComposer } from './motionComposer.test-utils';
import { registerMotionMediaTests } from './motionMedia.test-utils';
import { act, useState } from 'react';
import { $getRoot, getNearestEditorFromDOMNode, UNDO_COMMAND } from 'lexical';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../shared/game-contract';
import type { LocalAgent } from '../../../shared/local-agents';
import type { SuperAgentChat, SuperAgentDesignModuleId, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { designClient } from '../design/designClient';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import * as gameCatalog from '../motion/game/gameCatalog';
import * as gameCatalogRuntime from '../motion/game/gameCatalogRuntime';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { canPreScaffoldForEngine, ConversationStream, isExplicitNoCreateAdvisoryPrompt } from './ConversationStream';
import type { SuperAgentCreationModeId } from './ModeComposerControls';
import { getStudioRandomInspirations } from './studioPromptStarters';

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

it('canPreScaffoldForEngine allows ready/unknown engines and blocks offline, uninstalled, or signed-out engines', () => {
  const readyCodex = { id: 'codex', installed: true, auth: 'signed-in' as const };
  const unknownClaude = { id: 'claude', installed: true, auth: 'unknown' as const };
  const signedOutCodex = { id: 'codex', installed: true, auth: 'signed-out' as const };
  const uninstalledOpencode = { id: 'opencode', installed: false, auth: 'signed-out' as const };

  expect(canPreScaffoldForEngine({ runtimeOnline: false, agents: [readyCodex], engine: 'codex' })).toBe(false);
  expect(canPreScaffoldForEngine({ runtimeOnline: true, agents: [signedOutCodex], engine: 'codex' })).toBe(false);
  expect(canPreScaffoldForEngine({ runtimeOnline: true, agents: [uninstalledOpencode], engine: 'opencode' })).toBe(false);
  expect(canPreScaffoldForEngine({ runtimeOnline: true, agents: [readyCodex], engine: 'claude' })).toBe(false);
  expect(canPreScaffoldForEngine({ runtimeOnline: true, agents: [], engine: 'codex' })).toBe(true);
  expect(canPreScaffoldForEngine({ runtimeOnline: true, agents: [readyCodex], engine: 'codex' })).toBe(true);
  expect(canPreScaffoldForEngine({ runtimeOnline: true, agents: [unknownClaude], engine: 'claude' })).toBe(true);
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
  chat?: SuperAgentChat;
  requestedMode?: SuperAgentCreationModeId | null;
  requestedModeExplicit?: boolean;
  onUpdateQueued?: React.ComponentProps<typeof ConversationStream>['onUpdateQueued'];
  requestedDesignModule?: SuperAgentDesignModuleId;
  attachments?: SuperAgentResourceAttachment[];
  promptText?: string;
  draftSeed?: {
    text: string;
    mode?: SuperAgentCreationModeId;
    hiddenInstructions?: string;
    motionOptions?: { aspect?: '16:9' | '9:16' | '1:1' | '4:5'; duration?: '5s' | '10s' | '15s' | '20s' | '30s' };
  };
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
  act(() => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WithAttachments
          key={draftSeedId}
          active
          chat={options.chat ?? null}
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
          {...(options.gameTemplateSeed ? { gameTemplateSeed: options.gameTemplateSeed } : {})}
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
  return { sends, errors, onError, onAttachmentsChange };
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

it('replaces a Design template at the attachment limit without dropping any files', async () => {
  const replacement = { kind: 'design-template', id: 'new', title: 'New design', scenario: 'prototype' } as const;
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [replacement], counts: {} })));
  const files = Array.from({ length: 29 }, (_, i) => ({ kind: 'file' as const, id: String(i), title: i + '.png' }));
  const { onAttachmentsChange } = renderForSubmit({
    requestedMode: 'design',
    requestedDesignModule: 'prototype',
    agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
    engine: 'codex',
    onSendResult: true,
    attachments: [{ ...replacement, id: 'old', title: 'Old design' }, ...files],
  });
  await flush();
  const card = [...container!.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-card')]
    .find(button => button.textContent?.includes('New design'))!;
  await act(async () => card.click());
  expect(onAttachmentsChange).toHaveBeenLastCalledWith([...files, replacement]);
});

const launchTemplateId = 'motion-46f34492-8ba1-4ba5-ac6e-4b4a13c80373';

function renderHome(promptText?: string, onSendResult = true) {
  return renderForSubmit({
    requestedMode: null,
    agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
    engine: 'codex',
    onSendResult,
    promptText,
    attachments: [{ id: 'logo', kind: 'file', title: 'logo.png' }],
  });
}

it.each(['untouched', 'edited', 'undone'] as const)('shuffles only the untouched part of a Tab-filled home draft (%s)', async state => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  const { sends } = renderHome();
  await flush();
  const editor = container!.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  const shuffle = container!.querySelector<HTMLButtonElement>('.om-sa-inspire-btn')!;
  const placeholder = container!.querySelector('.om-sa-example-text')!.textContent!;
  const lines = () => Array.from(editor.querySelectorAll('p'), p => p.textContent);
  await act(async () => {
    editor.focus();
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  });
  expect(lines()).toEqual([placeholder]);

  if (state !== 'untouched') {
    await typeInComposer(editor, ' My edit.');
    expect(lines()).toEqual([placeholder + ' My edit.']);
    if (state === 'undone') {
      await act(async () => { getNearestEditorFromDOMNode(editor)!.dispatchCommand(UNDO_COMMAND, undefined); });
      expect(lines()).toEqual([placeholder]);
    }
  }

  const manual = state === 'untouched' ? [] : lines();
  const pool = getStudioRandomInspirations('default', 'en');
  let previous = placeholder;
  for (let click = 0; click < 2; click++) {
    await act(async () => shuffle.click());
    const picked = lines().at(-1)!;
    expect(pool).toContain(picked);
    expect(picked).not.toBe(previous);
    expect(lines()).toEqual([...manual, picked]);
    previous = picked;
  }
  expect(sends).toHaveLength(0);
});

async function pickHomeCard(label: string) {
  if (container!.querySelector('.om-home-skills')) {
    await act(async () => container!.querySelector<HTMLButtonElement>('.om-home-task-toggle')!.click());
  }
  const cards = [...container!.querySelectorAll<HTMLButtonElement>('.om-sa-prompt-starter-card')];
  const card = cards.find(item => item.textContent?.includes(label));
  expect(card).toBeTruthy();
  await act(async () => { card!.click(); });
  await flush();
  expect(container!.querySelector('.om-sa-home')).toBeTruthy();
  expect(container!.querySelectorAll('.om-sa-prompt-starter-card')).toHaveLength(4);
  expect(container!.querySelector('.om-sa-composer-top-bar, .om-sa-active-mode-pill')).toBeNull();
}

it('preserves manual text and files, clearing the home remix when another example is picked', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  const { sends } = renderHome('Keep my original draft.');
  await flush();
  const editor = container!.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  const lines = () => [...editor.querySelectorAll('p')].map(p => p.textContent);
  const tray = () => [...container!.querySelectorAll('.om-sa-composer-chips .om-sa-attachment-chip')].map(chip => chip.textContent);
  const inlineTemplate = () => container!.querySelector('.om-sa-prompt-row > .om-sa-template-chip');
  await act(async () => container!.querySelector<HTMLButtonElement>('.om-home-task-toggle')!.click());
  const row = container!.querySelector('.om-sa-prompt-starters')!;
  expect(row.querySelector('.om-sa-prompt-starter-go, .om-sa-starter-guide-hand')).toBeNull();
  for (const [label, part, icon] of [
    ['Apex Drift 3D game', '3D drift racer', 'gamepad-line'],
    ['Apex Drift 3D game', '3D drift racer', 'gamepad-line'],
    ['Product launch film', 'Aesthetics', 'film-line'],
    ['Interactive brand site', 'Velar', 'layout-line'],
    ['Product detail page', 'Aura Pro', null],
    ['Product detail page', 'Aura Pro', null],
  ] as const) {
    await pickHomeCard(label);
    expect(lines()).toEqual(['Keep my original draft.', expect.stringContaining(part)]);
    expect(document.activeElement === editor || editor.contains(document.activeElement)).toBe(true);
    expect(row.querySelector('[aria-pressed], [data-active], .om-sa-prompt-starter-go')).toBeNull();
    expect(tray()).toEqual(['logo.png']);
    const chip = inlineTemplate();
    if (icon) {
      expect(chip?.textContent).toBe(label);
      expect(chip?.querySelector('.om-sa-chip-main svg')?.getAttribute('data-odui-icon')).toBe(icon);
      expect(chip?.querySelector('img')).toBeNull();
      expect(chip?.querySelector('.om-sa-chip-remove')).toBeTruthy();
    } else {
      expect(chip).toBeNull();
    }
    expect(sends).toHaveLength(0);
  }
  await pickHomeCard('Apex Drift 3D game');
  const random = [...container!.querySelectorAll<HTMLButtonElement>('.om-sa-inspire-btn')]
    .find(item => item.textContent?.includes('Random inspiration'))!;
  await act(async () => { random.click(); });
  await flush();
  expect(editor.textContent).not.toContain('3D drift racer');
  expect(inlineTemplate()).toBeNull();
  expect(tray()).toEqual(['logo.png']);
  await clickSend();
  expect(sends[0].text).toMatch(/^Keep my original draft\.\n\S/);
  expect(sends[0].meta?.mode).toBeUndefined();
  expect(sends[0].meta?.overrideAttachments).toEqual([expect.objectContaining({ id: 'logo' })]);
});

it('keeps all 30 user attachments when a home prompt is picked', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  const { sends, onError } = renderForSubmit({
    requestedMode: null,
    agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
    engine: 'codex',
    onSendResult: true,
    attachments: Array.from({ length: 30 }, (_, i) => ({ id: String(i), kind: 'file', title: i + '.png' })),
  });
  await flush();
  await pickHomeCard('Product launch film');
  expect(container!.querySelectorAll('.om-sa-composer-chips .om-sa-attachment-chip')).toHaveLength(30);
  await clickSend();
  expect(onError).not.toHaveBeenCalled();
  expect(sends[0].meta?.overrideAttachments).toHaveLength(30);
  expect(sends[0].meta?.hiddenInstructions).toContain(launchTemplateId);
});

it.each([
  { label: 'Product launch film', mode: 'motion', template: { kind: 'motion-template', id: launchTemplateId, title: 'Aesthetics' } },
  { label: 'Interactive brand site', mode: 'design', template: { kind: 'design-template', id: 'velar-luxury-real-estate', title: 'Velar Luxury Real Estate', scenario: 'prototype' } },
])('sends $label in the cloud and restores the removable chip on failure', async ({ label, mode, template }) => {
  setCachedCloudDisklessMode(true);
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    requests.push(String(input));
    return Response.json({ items: [] });
  }));
  try {
    const { sends } = renderHome('Use my logo.', false);
    await flush();
    await pickHomeCard(label);
    await pickHomeCard(label);
    const chip = () => container!.querySelector('.om-sa-prompt-row > .om-sa-template-chip');
    const editor = () => container!.querySelector('.om-sa-composer-editor')!.textContent;
    const text = editor();
    expect(chip()?.textContent).toBe(label);
    expect(sends).toEqual([]);
    await clickSend();
    expect(sends[0].meta).toMatchObject({
      mode,
      interactionTrack: 'direct',
      overrideAttachments: [{ id: 'logo' }, template],
    });
    expect(sends[0].meta?.hiddenInstructions).toContain(`templateId="${template.id}"`);
    if (mode === 'design') expect(sends[0].meta?.hiddenInstructions).toContain('scenario="prototype"');
    expect(sends[0].meta?.hiddenInstructions).not.toContain('15s');
    expect(sends[0].meta?.initialArtifact).toBeUndefined();
    expect(requests).not.toContain('/motion-api/projects');
    expect(requests).not.toContain('/motion-api/design/projects');
    expect(editor()).toBe(text);
    expect(chip()?.textContent).toBe(label);
    expect(container!.querySelectorAll('.om-sa-attachment-chip')).toHaveLength(2);
    await act(async () => { chip()!.querySelector<HTMLButtonElement>('.om-sa-chip-remove')!.click(); });
    expect(chip()).toBeNull();
    expect(editor()).toBe(text);
    await clickSend();
    expect(sends[1].meta?.mode).toBeUndefined();
    expect(sends[1].meta?.overrideAttachments).toEqual([expect.objectContaining({ id: 'logo' })]);
    expect(sends[1].meta?.hiddenInstructions ?? '').not.toContain(template.id);
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

it.each([true, false])('copies the home racing template only on Send and restores it on failure (cloud=%s)', async cloud => {
  const template = gameCatalog.bundledGames.find(game => game.id === 'apex-drift-3d')!;
  const publicationId = 'ebefbc63-f55e-4d9f-95b7-202570c11aef';
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if ((!init?.method || init.method === 'GET') && url.includes('/games/apex-drift-3d/card')) {
      return Response.json({ ...template, templatePublicationId: publicationId });
    }
    if (init?.method === 'POST' && url.includes('/games/apex-drift-3d/remix')) {
      requests.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return Response.json({
        game: { ...template, id: 'racing-copy', source: 'mine', remixOf: template.id, status: 'ready' },
        agentInstruction: 'Edit racing-copy',
      });
    }
    return Response.json({ games: [] });
  }));
  setCachedCloudDisklessMode(cloud);
  try {
    const { sends } = renderHome('Use a winter track.', false);
    await flush();
    await pickHomeCard('Apex Drift 3D game');
    const chip = () => container!.querySelector('.om-sa-game-remix-chip');
    const editor = () => container!.querySelector('.om-sa-composer-editor')?.textContent;
    const text = editor();
    expect(chip()?.textContent).toBe('Apex Drift 3D game');
    expect(requests).toEqual([]);
    expect(sends).toEqual([]);
    await clickSend();
    expect(requests).toEqual([expect.objectContaining({
      genre: 'racing',
      orientation: 'portrait',
      ...(cloud ? { templatePublicationId: publicationId, requestId: expect.any(String) } : {}),
    })]);
    if (!cloud) expect(requests[0].templatePublicationId).toBeUndefined();
    expect(sends[0].text).toMatch(/^Use a winter track\.\nBuild a portrait 3D drift racer/);
    expect(sends[0].meta).toMatchObject({
      mode: 'game',
      initialArtifact: { kind: 'game-project', projectId: 'racing-copy' },
      overrideAttachments: [{ id: 'logo' }, { kind: 'game-project', id: 'racing-copy' }],
      contextTags: expect.arrayContaining([expect.objectContaining({
        optionKey: 'gameTemplate', source: 'explicit', label: 'Apex Drift 3D game',
      })]),
    });
    expect(sends[0].meta?.hiddenInstructions).toContain('Use a winter track.');
    expect(editor()).toBe(text);
    expect(chip()?.textContent).toBe('Apex Drift 3D game');
    await act(async () => { chip()!.querySelector<HTMLButtonElement>('.om-sa-chip-remove')!.click(); });
    expect(chip()).toBeNull();
    expect(editor()).toBe(text);
    await clickSend();
    expect(requests).toHaveLength(1);
    expect(sends[1].meta?.mode).toBeUndefined();
    expect(sends[1].meta?.overrideAttachments).toEqual([expect.objectContaining({ id: 'logo' })]);
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

it('keeps the edited racing draft and retries the cloud lookup before making a single pinned copy', async () => {
  const template = gameCatalog.bundledGames.find(game => game.id === 'apex-drift-3d')!;
  const publicationId = 'ebefbc63-f55e-4d9f-95b7-202570c11aef';
  const firstSend = vi.spyOn(gameCatalogRuntime, 'firstSendRequestId');
  const copies: Record<string, unknown>[] = [];
  let lookups = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/cloud-api/games/apex-drift-3d/card')) {
      if (++lookups === 1) return Response.json({ error: 'Card unavailable' }, { status: 503 });
      return Response.json({ ...template, templatePublicationId: publicationId });
    }
    if (init?.method === 'POST' && url.endsWith('/cloud-api/games/apex-drift-3d/remix')) {
      copies.push(JSON.parse(String(init.body)));
      return Response.json({
        game: { ...template, id: 'racing-copy', source: 'mine', status: 'ready' },
        agentInstruction: 'Edit racing-copy',
      });
    }
    return Response.json({ games: [] });
  }));
  setCachedCloudDisklessMode(true);
  try {
    const { sends, errors } = renderHome();
    await flush();
    await pickHomeCard('Apex Drift 3D game');
    const editor = () => container!.querySelector<HTMLElement>('.om-sa-composer-editor')!;
    const edit = ' Add a winter track.';
    await act(async () => {
      getNearestEditorFromDOMNode(editor())!.update(() => { $getRoot().selectEnd().insertText(edit); });
    });
    const draft = editor().textContent;
    expect(draft).toContain(edit);

    await clickSend();
    expect(copies).toHaveLength(0);
    expect(sends).toHaveLength(0);
    expect(errors[0]).toContain('Card unavailable');
    expect(editor().textContent).toBe(draft);
    expect(container!.querySelector('.om-sa-game-remix-chip')?.textContent).toBe('Apex Drift 3D game');
    const requestId = firstSend.mock.results[0].value;
    expect(requestId).toMatch(/^og-first:/);

    await clickSend();
    expect(lookups).toBe(2);
    expect(copies).toEqual([expect.objectContaining({ requestId, templatePublicationId: publicationId })]);
    expect(sends).toHaveLength(1);
    expect(sends[0].text).toContain(edit);
    expect(sends[0].meta?.requestId).toBe(requestId);
  } finally {
    firstSend.mockRestore();
    setCachedCloudDisklessMode(null);
  }
});

it('keeps the product detail prompt editable after a failed Send without implicitly creating a project', async () => {
  const fetchMock = vi.fn(async () => Response.json({ games: [] }));
  vi.stubGlobal('fetch', fetchMock);
  const { sends } = renderHome(undefined, false);
  await flush();
  await pickHomeCard('Product launch film');
  await pickHomeCard('Product detail page');
  const text = container!.querySelector('.om-sa-composer-editor')?.textContent;
  expect(text).toBeTruthy();
  expect(container!.querySelector('.om-sa-game-remix-chip')).toBeNull();
  expect(sends).toEqual([]);
  await clickSend();
  expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('/remix'), expect.anything());
  expect(sends[0].text).toBe(text);
  expect(sends[0].meta?.mode).toBeUndefined();
  expect(sends[0].meta?.overrideAttachments).toEqual([expect.objectContaining({ id: 'logo' })]);
  expect(container!.querySelector('.om-sa-prompt-starter-card[data-active]')).toBeNull();
  expect(container!.querySelector('.om-sa-composer-editor')?.textContent).toBe(text);
});

const externalCommunityTemplate: GameCard = {
  id: 'community-orb-dash',
  title: 'Orb Dash',
  description: 'Community neon arcade orb dash',
  genre: 'racing',
  style: null,
  setting: null,
  multiplayer: false,
  maxPlayers: 1,
  orientation: 'landscape',
  status: 'published',
  cover: null,
  playUrl: 'https://example.com/orb-dash',
  plays: 100,
  likes: 10,
  dislikes: 0,
  reaction: 0,
  favorite: false,
  source: 'community',
  external: {
    url: 'https://example.com/orb-dash',
    author: 'creator',
    postUrl: 'https://example.com/posts/orb-dash',
    model: 'gpt-5',
    embeddable: true,
  },
  remixOf: null,
  controls: 'Arrows',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

it('does NOT pre-scaffold a blank Game project on Turn 1 when no template is selected even if the engine is ready', async () => {
  const fetchCalls: { url: string; method: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push({ url, method });
    if (url.includes('/cloud-api/games')) {
      return new Response(JSON.stringify({ games: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));

  const { sends } = renderForSubmit({
    agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
    engine: 'codex',
    onSendResult: true,
    promptText: 'What idle and survival game templates do you have?',
  });
  await clickSend();

  expect(sends).toHaveLength(1);
  expect(sends[0].text).toContain('What idle and survival game templates do you have?');
  expect(sends[0].meta?.mode).toBe('game');
  expect(sends[0].meta?.hiddenInstructions).toContain('opendesign_project_write(action="create", studio="game")');
  expect(fetchCalls.some(call => call.method === 'POST' && /\/motion-api\/games\/?$/.test(call.url))).toBe(false);
  expect(trackedEvents.filter(e => e.event === 'game_create_result')).toHaveLength(0);
});

it('stages the selected remix in an existing chat and sends its template with the next turn', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ games: [externalCommunityTemplate] })));
  const { sends } = renderForSubmit({
    agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
    engine: 'codex',
    onSendResult: true,
    chat: {
      id: 'ongoing', title: 'Ongoing chat', engine: 'codex', permissionMode: 'auto', state: 'idle',
      createdAt: 1, updatedAt: 1, artifacts: [], approvals: [],
      messages: [{ id: 'first', role: 'user', text: 'An earlier request', createdAt: 1 }],
    },
    gameTemplateSeed: { id: 13, game: externalCommunityTemplate },
  });

  expect(container!.querySelector('.om-sa-game-remix-chip')?.textContent).toContain('Orb Dash');
  expect(sends).toHaveLength(0);
  await clickSend();
  expect(sends).toHaveLength(1);
  expect(sends[0].meta?.mode).toBe('game');
  expect(sends[0].text).toBe('Make a game based on Orb Dash.');
  expect(sends[0].meta?.hiddenInstructions).toContain('Template: Orb Dash');
});

it('skips external template gameApi.create and game_create_result when the selected engine is signed out while another agent is runnable', async () => {
  const fetchCalls: { url: string; method: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push({ url, method });
    if (url.includes('/motion-api/games')) {
      return new Response(JSON.stringify({ games: [externalCommunityTemplate] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));

  const { sends } = renderForSubmit({
    agents: [
      { id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-out', models: [] },
      { id: 'claude', label: 'Claude', icon: 'claude', installed: true, auth: 'signed-in', models: [] },
    ],
    engine: 'codex',
    onSendResult: true,
    promptText: 'Remix Orb Dash in neon space',
    gameTemplateSeed: { id: 10, game: externalCommunityTemplate },
  });
  await clickSend();

  expect(sends).toHaveLength(1);
  expect(sends[0].text).toContain('Orb Dash');
  expect(fetchCalls.some(call => call.method === 'POST' && /\/(cloud|motion)-api\/games\/?$/.test(call.url))).toBe(false);
  expect(trackedEvents.filter(e => e.event === 'game_create_result')).toHaveLength(0);
});

it('deletes the scaffolded external-remix draft and suppresses game_create_result when onSend returns false', async () => {
  const fetchCalls: { url: string; method: string }[] = [];
  const createdId = 'draft-orphan-001';
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push({ url, method });
    if (method === 'POST' && /\/cloud-api\/games\/?$/.test(url)) {
      return new Response(JSON.stringify({
        game: {
          id: createdId,
          title: 'Orb Dash Remix',
          description: 'Orb Dash Remix',
          genre: 'racing',
          style: null,
          setting: null,
          multiplayer: false,
          maxPlayers: 1,
          orientation: 'portrait',
          playableAd: true,
          status: 'draft',
          cover: null,
          playUrl: `/api/games/${createdId}/play/index.html`,
          plays: 0,
          likes: 0,
          dislikes: 0,
          reaction: 0,
          favorite: false,
          source: 'mine',
          remixOf: null,
          controls: '',
          createdAt: '2026-12-02T00:00:00.000Z',
          updatedAt: '2026-12-02T00:00:00.000Z',
        },
        agentInstruction: `Build game ${createdId}`,
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }
    if (method === 'DELETE' && url.includes(`/cloud-api/games/${createdId}`)) {
      return new Response(JSON.stringify({ deleted: true, id: createdId }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/cloud-api/games')) {
      return new Response(JSON.stringify({ games: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));

  const { sends } = renderForSubmit({
    agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
    engine: 'codex',
    onSendResult: false,
    promptText: 'Make a harder remix',
    gameTemplateSeed: { id: 11, game: externalCommunityTemplate },
  });
  await clickSend();

  expect(sends).toHaveLength(1);
  expect(fetchCalls.some(call => call.method === 'POST' && /\/cloud-api\/games\/?$/.test(call.url))).toBe(true);
  expect(fetchCalls.some(call => call.method === 'DELETE' && call.url.includes(`/cloud-api/games/${createdId}`))).toBe(true);
  expect(trackedEvents.filter(e => e.event === 'game_create_result')).toHaveLength(0);
});

it('reports game_create_result after external-remix onSend succeeds without deleting the draft', async () => {
  const fetchCalls: { url: string; method: string }[] = [];
  const createdId = 'draft-ok-002';
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push({ url, method });
    if (method === 'POST' && /\/cloud-api\/games\/?$/.test(url)) {
      return new Response(JSON.stringify({
        game: {
          id: createdId,
          title: 'Orb Dash Remix',
          description: 'Orb Dash Remix',
          genre: 'racing',
          style: null,
          setting: null,
          multiplayer: false,
          maxPlayers: 1,
          orientation: 'portrait',
          playableAd: true,
          status: 'draft',
          cover: null,
          playUrl: `/api/games/${createdId}/play/index.html`,
          plays: 0,
          likes: 0,
          dislikes: 0,
          reaction: 0,
          favorite: false,
          source: 'mine',
          remixOf: null,
          controls: '',
          createdAt: '2026-12-02T00:00:00.000Z',
          updatedAt: '2026-12-02T00:00:00.000Z',
        },
        agentInstruction: `Build game ${createdId}`,
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/cloud-api/games')) {
      return new Response(JSON.stringify({ games: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));

  const { sends } = renderForSubmit({
    agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
    engine: 'codex',
    onSendResult: true,
    promptText: 'Remix as cyberpunk racer',
    gameTemplateSeed: { id: 12, game: externalCommunityTemplate },
  });
  await clickSend();

  expect(sends).toHaveLength(1);
  expect(fetchCalls.some(call => call.method === 'DELETE')).toBe(false);
  const creates = trackedEvents.filter(e => e.event === 'game_create_result');
  expect(creates).toHaveLength(1);
  expect(creates[0].properties.outcome).toBe('success');
  expect(creates[0].properties.create_route).toBe('remix');
  expect(creates[0].properties.game_id).toBe(createdId);
});

it('does NOT pre-scaffold blank Design or Motion projects on Turn 1, and guards Motion template pre-scaffold on engineReadyForScaffold', async () => {
  const revision = 'a'.repeat(64);
  const createDesignSpy = vi.spyOn(designClient, 'createProject').mockResolvedValue({
    project: {
      id: 'dproj-tpl-1',
      title: 'SaaS Landing',
      scenario: 'prototype',
      entry: 'index.html',
      revision: 'rev-1',
      createdAt: 1,
      updatedAt: 1,
    },
  } as any);

  const motionCreates: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url === '/motion-api/project/status') {
      return new Response(JSON.stringify({ revision, projectId: 'project' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url === '/motion-api/projects' && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      motionCreates.push(body);
      return new Response(JSON.stringify({ projectId: 'mproj-tpl-1', projectTitle: 'Launch Film', revision }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ items: [], counts: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));

  try {
    // 1. Blank Design HTML prompt -> NO eager designClient.createProject
    const designBlank = renderForSubmit({
      requestedMode: 'design',
      requestedDesignModule: 'prototype',
      agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
      engine: 'codex',
      onSendResult: true,
      promptText: 'Let us discuss landing page layout options first',
    });
    await clickSend();
    expect(designBlank.sends).toHaveLength(1);
    expect(createDesignSpy).not.toHaveBeenCalled();

    // 2. Explicit Design template -> DOES pre-scaffold when engine is ready
    const designTpl = renderForSubmit({
      requestedMode: 'design',
      requestedDesignModule: 'prototype',
      attachments: [{ kind: 'design-template', id: 'saas-hero', title: 'SaaS Hero', scenario: 'prototype' }],
      agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
      engine: 'codex',
      onSendResult: true,
      promptText: 'Adapt this SaaS hero for our product',
    });
    await clickSend();
    expect(designTpl.sends).toHaveLength(1);
    expect(createDesignSpy).toHaveBeenCalledTimes(1);
    expect(createDesignSpy).toHaveBeenCalledWith(expect.objectContaining({ templateId: 'saas-hero' }));

    // 3. Blank Motion prompt -> NO eager POST /motion-api/projects
    const motionBlank = renderForSubmit({
      requestedMode: 'motion',
      agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
      engine: 'codex',
      onSendResult: true,
      promptText: 'How many motion templates exist for product launches?',
    });
    await clickSend();
    expect(motionBlank.sends).toHaveLength(1);
    expect(motionCreates).toHaveLength(0);

    // 4. Motion template with signed-out engine (BC-004 regression guard) -> NO orphan POST /motion-api/projects
    const motionSignedOut = renderForSubmit({
      requestedMode: 'motion',
      attachments: [{ kind: 'motion-template', id: 'kinetic-launch', title: 'Kinetic Launch' }],
      agents: [
        { id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-out', models: [] },
        { id: 'claude', label: 'Claude', icon: 'claude', installed: true, auth: 'signed-in', models: [] },
      ],
      engine: 'codex',
      onSendResult: true,
      promptText: 'Use this template for our launch video',
    });
    await clickSend();
    expect(motionSignedOut.sends).toHaveLength(1);
    expect(motionCreates).toHaveLength(0);

    // 5. Motion template with ready engine -> DOES pre-scaffold with templateId
    const motionReady = renderForSubmit({
      requestedMode: 'motion',
      attachments: [{ kind: 'motion-template', id: 'kinetic-launch', title: 'Kinetic Launch' }],
      agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
      engine: 'codex',
      onSendResult: true,
      promptText: 'Use this template for our launch video',
    });
    await clickSend();
    expect(motionReady.sends).toHaveLength(1);
    expect(motionCreates).toHaveLength(1);
    expect(motionCreates[0].templateId).toBe('kinetic-launch');
    expect(motionReady.sends[0].meta?.initialArtifact).toMatchObject({ kind: 'motion-project', projectId: 'mproj-tpl-1' });

    // The launch starter replaces the game binding and seeds a Motion project only on Send.
    const motionHome = renderHome('Use my logo.\nKeep it blue.\n');
    await flush();
    await pickHomeCard('Apex Drift 3D game');
    await pickHomeCard('Product launch film');
    expect(motionHome.sends).toHaveLength(0);
    expect(motionCreates).toHaveLength(1);
    await clickSend();
    expect(motionCreates).toHaveLength(2);
    expect(motionCreates[1].templateId).toBe(launchTemplateId);
    expect(motionHome.sends[0].text).toMatch(/^Use my logo\.\nKeep it blue\.\n.*Aesthetics/);
    expect(motionHome.sends[0].meta).toMatchObject({
      mode: 'motion',
      initialArtifact: { kind: 'motion-project', projectId: 'mproj-tpl-1' },
      overrideAttachments: [{ id: 'logo' }, { kind: 'motion-template', id: launchTemplateId }, { kind: 'motion-project' }],
    });

    const designHome = renderHome('Preserve the original layout.');
    await flush();
    await pickHomeCard('Product launch film');
    await pickHomeCard('Interactive brand site');
    expect(createDesignSpy).toHaveBeenCalledTimes(1);
    await clickSend();
    expect(motionCreates).toHaveLength(2);
    expect(createDesignSpy).toHaveBeenCalledTimes(2);
    expect(createDesignSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      scenario: 'prototype', templateId: 'velar-luxury-real-estate',
    }));
    expect(designHome.sends[0].text).toMatch(/^Preserve the original layout\.\nBuild an interactive brand site/);
    expect(designHome.sends[0].meta).toMatchObject({
      mode: 'design',
      initialArtifact: { kind: 'design-project', projectId: 'dproj-tpl-1' },
      overrideAttachments: [{ id: 'logo' }, { kind: 'design-template', id: 'velar-luxury-real-estate' }, { kind: 'design-project' }],
    });

    const hyperOS = renderForSubmit({
      requestedMode: 'motion',
      agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
      engine: 'codex',
      onSendResult: true,
    });
    await flush();
    const starters = () => container!.querySelector('.om-sa-prompt-starters')?.textContent;
    expect(container!.querySelector('.om-sa-prompt-starters, .om-sa-inspire-btn')).toBeNull();
    const tabs = container!.querySelectorAll<HTMLButtonElement>('.om-sa-motion-tab');
    expect(tabs).toHaveLength(5);
    const mediaLabel = () => container!.querySelector('.om-sa-motion-media-add')?.textContent;
    const guidance = () => container!.querySelector('.om-sa-example-text')?.textContent;
    expect(mediaLabel()).toBe('');
    expect(guidance()).toMatch(/^Describe the video you want to generate/);
    expect([...tabs].every(tab => tab.getAttribute('aria-pressed') === 'false')).toBe(true);
    await act(async () => { tabs[0].click(); });
    expect(guidance()).toMatch(/^Show the core feature in three steps\./);
    expect(container!.querySelector('.om-sa-template-sweep')).toBeNull();
    expect(mediaLabel()).toBe('Upload product');
    expect(tabs[0].getAttribute('aria-pressed')).toBe('true');
    expect(starters()).toContain('Feature demo');
    expect(starters()).toContain('Product features');
    await act(async () => { tabs[0].click(); });
    expect(tabs[0].getAttribute('aria-pressed')).toBe('false');
    expect(guidance()).toMatch(/^Describe the video you want to generate/);
    expect(container!.querySelector('.om-sa-template-sweep')).toBeNull();
    expect(container!.querySelector('.om-sa-prompt-starters, .om-sa-inspire-btn')).toBeNull();
    expect(tabs[1].textContent).toContain('Product launch');
    expect(tabs[2].textContent).toContain('Social promo');
    await act(async () => { tabs[3].click(); });
    expect(mediaLabel()).toBe('Upload logo');
    await act(async () => { tabs[4].click(); });
    expect(mediaLabel()).toBe('');
    await act(async () => { tabs[1].click(); });
    expect(mediaLabel()).toBe('Upload product');
    const launch = container!.querySelector<HTMLButtonElement>('.om-sa-prompt-starter-card')!;
    expect(launch.textContent).toContain('Launch film');
    await act(async () => { launch.click(); });
    await flush();
    await act(async () => { tabs[2].click(); });
    expect(mediaLabel()).toBe('Upload media');
    expect(container!.querySelector('.om-sa-prompt-starter-card')?.textContent).toContain('App promo');
    expect(container!.querySelector('.om-sa-template-chip')?.textContent).toContain('HyperOS');
    expect(motionCreates).toHaveLength(2);
    await clickSend();
    expect(motionCreates[2].templateId).toBe('motion-d8eea6d9-b25b-4727-823d-d102070ea694');
    expect(hyperOS.sends[0].text).toContain('Move from material close-ups');
    expect(hyperOS.sends[0].meta?.hiddenInstructions).not.toContain('visual style, layout, pacing, transitions');
    expect(hyperOS.sends[0].meta?.initialArtifact).toMatchObject({ kind: 'motion-project' });

    const promo = renderForSubmit({
      requestedMode: 'motion',
      agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
      engine: 'codex', onSendResult: true,
    });
    await flush();
    await act(async () => container!.querySelector<HTMLButtonElement>('.om-sa-motion-tab')!.click());
    await act(async () => container!.querySelector<HTMLButtonElement>('.om-sa-prompt-starter-card')!.click());
    await act(async () => container!.querySelector<HTMLButtonElement>('.om-sa-motion-tab')!.click());
    expect(container!.querySelector('.om-sa-prompt-starters')).toBeNull();
    expect(container!.querySelector('.om-sa-template-chip')?.textContent).toContain('Bolt Skills');
    await clickSend();
    expect(motionCreates[3].templateId).toBe('motion-664184d9-593e-4984-b473-701248b69cfe');
    expect(promo.sends[0].text).toContain('Save team guidelines as a skill');
  } finally {
    createDesignSpy.mockRestore();
  }
});

it('still materializes a playable built-in template remix copy when the selected engine is signed out', async () => {
  const fetchCalls: { url: string; method: string }[] = [];
  const remixedId = 'remix-copy-003';
  const localTemplate: GameCard = {
    id: 'lantern-hop',
    title: 'Lantern Hop',
    description: 'Hop across lanterns',
    genre: 'platformer',
    style: 'pixel',
    setting: null,
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape',
    status: 'published',
    cover: null,
    playUrl: '/api/games/lantern-hop/play/index.html',
    plays: 10,
    likes: 2,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: 'Arrow keys',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push({ url, method });
    if (method === 'POST' && url.includes('/cloud-api/games/lantern-hop/remix')) {
      return new Response(JSON.stringify({
        game: {
          ...localTemplate,
          id: remixedId,
          source: 'mine',
          status: 'draft',
          remixOf: 'lantern-hop',
          playUrl: `/api/games/${remixedId}/play/index.html`,
        },
        agentInstruction: `Remix game ${remixedId}`,
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/cloud-api/games')) {
      return new Response(JSON.stringify({ games: [localTemplate] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));

  const { sends } = renderForSubmit({
    agents: [
      { id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-out', models: [] },
      { id: 'claude', label: 'Claude', icon: 'claude', installed: true, auth: 'signed-in', models: [] },
    ],
    engine: 'codex',
    onSendResult: true,
    gameTemplateSeed: { id: 1, game: localTemplate },
  });
  await clickSend();

  expect(fetchCalls.some(call => call.method === 'POST' && call.url.includes('/cloud-api/games/lantern-hop/remix'))).toBe(true);
  expect(sends).toHaveLength(1);
  expect(sends[0].meta?.initialArtifact).toMatchObject({ kind: 'game-project', projectId: remixedId });
});

it('keeps the playable built-in template remix copy on disk when onSend fails so initialArtifact stays resolvable', async () => {
  const fetchCalls: { url: string; method: string }[] = [];
  const remixedId = 'remix-copy-keep-004';
  const localTemplate: GameCard = {
    id: 'lantern-hop',
    title: 'Lantern Hop',
    description: 'Hop across lanterns',
    genre: 'platformer',
    style: 'pixel',
    setting: null,
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape',
    status: 'published',
    cover: null,
    playUrl: '/api/games/lantern-hop/play/index.html',
    plays: 10,
    likes: 2,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: 'Arrow keys',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push({ url, method });
    if (method === 'POST' && url.includes('/cloud-api/games/lantern-hop/remix')) {
      return new Response(JSON.stringify({
        game: {
          ...localTemplate,
          id: remixedId,
          source: 'mine',
          status: 'draft',
          remixOf: 'lantern-hop',
          playUrl: `/api/games/${remixedId}/play/index.html`,
        },
        agentInstruction: `Remix game ${remixedId}`,
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/cloud-api/games')) {
      return new Response(JSON.stringify({ games: [localTemplate] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));

  const { sends } = renderForSubmit({
    agents: [
      { id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-out', models: [] },
      { id: 'claude', label: 'Claude', icon: 'claude', installed: true, auth: 'signed-in', models: [] },
    ],
    engine: 'codex',
    onSendResult: false,
    gameTemplateSeed: { id: 2, game: localTemplate },
  });
  await clickSend();

  expect(fetchCalls.some(call => call.method === 'POST' && call.url.includes('/cloud-api/games/lantern-hop/remix'))).toBe(true);
  expect(fetchCalls.some(call => call.method === 'DELETE')).toBe(false);
  expect(sends).toHaveLength(1);
  expect(sends[0].meta?.initialArtifact).toMatchObject({ kind: 'game-project', projectId: remixedId });
});

it.each([true, false])('remixes a Motion gallery card with its detailed brief and original reference (editable=%s)', async editable => {
  const id = editable ? 'gallery-project' : 'gallery-reference';
  const card = { id, kind: 'prism', title: 'Sample launch', hasHtmlProject: editable, uses: ['Product launch'], tags: [],
    description: 'Show a specific phone.', styleDescription: 'Start on a glass close-up.' };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => isTemplateCatalogRequest(input)
    ? Response.json({ next: null, items: [card], total: 1 })
    : Response.json({ games: [], items: [], counts: {} })));
  setCachedCloudDisklessMode(true);
  try {
    const { sends } = renderForSubmit({
      requestedMode: 'motion', engine: 'codex', onSendResult: true,
      agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
    });
    await flush();
    await act(async () => container!.querySelector<HTMLButtonElement>('.om-sa-showcase-card')!.click());
    expect(sends).toHaveLength(0);
    await clickSend();
    expect(sends[0].text).toBe('Show a specific phone.\n\nStart on a glass close-up.');
    expect(sends[0].meta?.overrideAttachments).toEqual([expect.objectContaining({ kind: 'motion-template', id })]);
    expect(sends[0].meta?.hiddenInstructions).not.toContain('visual style, layout, pacing, transitions');
    expect(sends[0].meta?.hiddenInstructions).not.toContain('original score');
    expect(sends[0].meta?.hiddenInstructions).toContain(`templateId="${id}"`);
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

it('in the cloud, sends briefs, community remixes and Motion templates to the Agent without creating a project first', async () => {
  const posts: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if ((init?.method ?? 'GET').toUpperCase() === 'POST') posts.push(url);
    if (url === '/motion-api/project/status') {
      return new Response(JSON.stringify({ revision: 'b'.repeat(64), projectId: 'project' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ games: [], items: [], counts: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  const agents: LocalAgent[] = [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }];
  setCachedCloudDisklessMode(true);
  try {
    const brief = renderForSubmit({ agents, engine: 'codex', onSendResult: true, promptText: 'A canyon glider race' });
    await clickSend();
    expect(brief.sends).toHaveLength(1);
    expect(brief.sends[0].text).toBe('A canyon glider race');
    expect(brief.sends[0].meta).toMatchObject({ mode: 'game', requestId: expect.stringMatching(/^og-first:/) });
    expect(brief.sends[0].meta?.contextTags).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'mode' })]));

    const remix = renderForSubmit({
      agents, engine: 'codex', onSendResult: true,
      gameTemplateSeed: { id: 20, game: externalCommunityTemplate },
    });
    await clickSend();
    expect(remix.sends).toHaveLength(1);
    // The seeded composer text stays the user's message; the remix brief follows it.
    expect(remix.sends[0].text).toMatch(/^Make a game based on Orb Dash\.\n\nMake an original game in the spirit of "Orb Dash"/);

    const motion = renderForSubmit({
      requestedMode: 'motion', agents, engine: 'codex', onSendResult: true, promptText: 'Use this template for our launch video',
      attachments: [{ kind: 'motion-template', id: 'kinetic-launch', title: 'Kinetic Launch' }],
    });
    await clickSend();
    expect(motion.sends).toHaveLength(1);
    expect(motion.sends[0].meta?.overrideAttachments).toEqual([expect.objectContaining({ kind: 'motion-template', id: 'kinetic-launch' })]);
    const promo = renderForSubmit({ requestedMode: 'motion', agents, engine: 'codex', onSendResult: true });
    await flush();
    await act(async () => container!.querySelector<HTMLButtonElement>('.om-sa-motion-tab')!.click());
    await act(async () => container!.querySelector<HTMLButtonElement>('.om-sa-prompt-starter-card')!.click());
    await clickSend();
    expect(promo.sends[0].text).toContain('Save team guidelines as a skill');
    expect(promo.sends[0].meta?.hiddenInstructions).toContain('motion-664184d9-593e-4984-b473-701248b69cfe');
    expect(promo.sends[0].meta?.hiddenInstructions).not.toContain('visual style, layout, pacing, transitions');
    expect(posts.filter(url => /\/(games|projects)\/?$/.test(url))).toEqual([]);
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

it('isExplicitNoCreateAdvisoryPrompt detects explicit no-create/advice-only prompts in Chinese and English without blocking normal game briefs', () => {
  expect(isExplicitNoCreateAdvisoryPrompt('只给建议，不要创建或修改工程。请列出可用来做 2D 跳跃游戏的模板或引擎选项。')).toBe(true);
  expect(isExplicitNoCreateAdvisoryPrompt('不要创建或修改工程。')).toBe(true);
  expect(isExplicitNoCreateAdvisoryPrompt('不要创建新项目，先说明架构')).toBe(true);
  expect(isExplicitNoCreateAdvisoryPrompt('先别建项目，帮我对比几个引擎')).toBe(true);
  expect(isExplicitNoCreateAdvisoryPrompt('不要新建或编辑任何新游戏文件')).toBe(true);
  expect(isExplicitNoCreateAdvisoryPrompt('Do not create or modify a project.')).toBe(true);
  expect(isExplicitNoCreateAdvisoryPrompt("Don't create or edit a new game yet.")).toBe(true);
  expect(isExplicitNoCreateAdvisoryPrompt('Advice only, do not create a project. What 2D platformer engines work best?')).toBe(true);
  expect(isExplicitNoCreateAdvisoryPrompt("Please don't modify any game files, just give suggestions.")).toBe(true);

  expect(isExplicitNoCreateAdvisoryPrompt('')).toBe(false);
  expect(isExplicitNoCreateAdvisoryPrompt('做一个像素风 2D 跳跃游戏')).toBe(false);
  expect(isExplicitNoCreateAdvisoryPrompt('创建一个打砖块小游戏')).toBe(false);
  expect(isExplicitNoCreateAdvisoryPrompt('Build a neon arcade platformer with double jump')).toBe(false);
  expect(isExplicitNoCreateAdvisoryPrompt('Remix Lantern Hop with cyber neon art')).toBe(false);
});

it('in the cloud, never pre-creates a game draft or template copy on explicit advice-only / no-create prompts (guard_qa_001)', async () => {
  const posts: string[] = [];
  const localTemplate: GameCard = {
    id: 'lantern-hop',
    title: 'Lantern Hop',
    description: 'Hop across lanterns',
    genre: 'platformer',
    style: 'pixel',
    setting: null,
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape',
    status: 'published',
    cover: null,
    playUrl: '/api/games/lantern-hop/play/index.html',
    plays: 10,
    likes: 2,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: 'Arrow keys',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if ((init?.method ?? 'GET').toUpperCase() === 'POST') posts.push(url);
    return new Response(JSON.stringify({ games: [localTemplate], items: [], counts: {} }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }));
  const agents: LocalAgent[] = [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }];
  const qaPrompt = '只给建议，不要创建或修改工程。请列出可用来做 2D 跳跃游戏的模板或引擎选项。';
  setCachedCloudDisklessMode(true);
  try {
    // 1) Bare /studios/game pure Q&A prompt -> no POST /games
    const bare = renderForSubmit({ agents, engine: 'codex', onSendResult: true, promptText: qaPrompt });
    await clickSend();
    expect(bare.sends).toHaveLength(1);
    expect(bare.sends[0].text).toBe(qaPrompt);
    expect(bare.sends[0].meta?.initialArtifact).toBeUndefined();

    // 2) Even when a built-in template is seeded alongside an explicit no-create advisory prompt,
    //    Studio must NOT call /remix or /games
    const withTemplate = renderForSubmit({
      agents,
      engine: 'codex',
      onSendResult: true,
      promptText: qaPrompt,
      gameTemplateSeed: { id: 30, game: localTemplate },
    });
    await clickSend();
    expect(withTemplate.errors).toEqual([]);
    expect(posts.filter(url => /\/games(?:\/[^/]+\/remix)?\/?$/.test(url))).toEqual([]);
    expect(withTemplate.sends).toHaveLength(1);
    expect(withTemplate.sends[0].text).toContain(qaPrompt);
    expect(withTemplate.sends[0].meta?.initialArtifact).toBeUndefined();
    expect(trackedEvents.filter(e => e.event === 'game_create_result')).toHaveLength(0);
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

it('seeds motion composer aspect ratio and 5s duration from a Skill handoff and submits them in contextTags and hiddenInstructions (OPEND-6566)', async () => {
  const agents: LocalAgent[] = [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }];
  const skillAttachment: SuperAgentResourceAttachment = {
    id: 'openmotion-ad-script',
    kind: 'skill',
    title: 'Product ad script',
  };
  const refAttachment: SuperAgentResourceAttachment = {
    id: 'asset-star',
    assetId: 'asset-star',
    versionId: 'ver-pinned-2',
    kind: 'asset',
    modality: 'image',
    title: 'Blue Star · V2',
  };
  const { sends } = renderForSubmit({
    agents,
    engine: 'codex',
    onSendResult: true,
    requestedMode: null,
    attachments: [skillAttachment, refAttachment],
    draftSeed: {
      text: 'Use the "Product ad script" skill to create a project.',
      mode: 'motion',
      motionOptions: { aspect: '9:16', duration: '5s' },
      hiddenInstructions: 'Selected brief options: aspect="9:16", duration="5s".\nPinned reference asset: assetId="asset-star", versionId="ver-pinned-2".',
    },
  });

  const motionTrigger = container?.querySelector<HTMLButtonElement>('.om-sa-mode-param-trigger');
  expect(motionTrigger?.textContent).toBe('Parameter settings');
  expect(motionTrigger?.hasAttribute('title')).toBe(false);
  act(() => motionTrigger!.click());
  const selected = document.querySelectorAll('.om-sa-motion-settings .om-sa-popover-pill[aria-pressed="true"]');
  expect([...selected].map(button => button.textContent)).toEqual(['9:16', '5s', '30fps']);
  act(() => motionTrigger!.click());

  await clickSend();
  expect(sends).toHaveLength(1);
  const meta = sends[0].meta as {
    contextTags?: Array<{ kind: string; label: string }>;
    hiddenInstructions?: string;
  };
  const tagLabels = (meta.contextTags ?? []).map(tag => tag.label);
  expect(tagLabels).toContain('9:16');
  expect(tagLabels).toContain('5s');
  expect(meta.hiddenInstructions).toContain('aspect="9:16"');
  expect(meta.hiddenInstructions).toContain('duration="5s"');
  expect(meta.hiddenInstructions).toContain('asset-star');
  expect(meta.hiddenInstructions).toContain('ver-pinned-2');
});

function deferredResponse() {
  let resolve!: (value: Response) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<Response>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function scaffoldedGame(gameId: string, title: string) {
  return {
    id: gameId,
    title,
    description: title,
    genre: 'racing',
    style: null,
    setting: null,
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape',
    playableAd: false,
    status: 'draft',
    cover: null,
    playUrl: `/api/games/${gameId}/play/index.html`,
    plays: 0,
    likes: 0,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'mine',
    remixOf: null,
    controls: '',
    createdAt: '2026-12-03T00:00:00.000Z',
    updatedAt: '2026-12-03T00:00:00.000Z',
  };
}

it('unlocks the new composer scope when it switches away from a pending game scaffold, and a late settlement cannot clear the newer scaffold (OPEND-6676)', async () => {
  const firstCreate = deferredResponse();
  const secondCreate = deferredResponse();
  const createCalls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'POST' && /\/cloud-api\/games\/?$/.test(url)) {
      createCalls.push(url);
      return createCalls.length === 1 ? firstCreate.promise : secondCreate.promise;
    }
    if (url.includes('/cloud-api/games')) {
      return new Response(JSON.stringify({ games: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));

  const sends: { text: string; meta?: Record<string, unknown> }[] = [];
  let switchScope!: () => void;

  function Harness() {
    const [scopeKey, setScopeKey] = useState(0);
    const [draftSeed, setDraftSeed] = useState<{ id: number; text: string }>({ id: 1, text: 'Remix Orb Dash in neon space' });
    const [gameTemplateSeed, setGameTemplateSeed] = useState<{ id: number; game: GameCard }>({ id: 10, game: externalCommunityTemplate });
    switchScope = () => {
      setScopeKey(key => key + 1);
      setDraftSeed({ id: 2, text: 'Make a second neon remix' });
      setGameTemplateSeed({ id: 11, game: externalCommunityTemplate });
    };
    return (
      <I18nProvider initialLocale="en">
        <ConversationStream
          active
          chat={null}
          composerScopeKey={scopeKey}
          requestedMode="game"
          loading={false}
          loadFailed={false}
          sending={false}
          sidebarOpen={false}
          viewerOpen={false}
          counts={null}
          attachments={[]}
          draftSeed={draftSeed}
          gameTemplateSeed={gameTemplateSeed}
          agents={[{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }]}
          selection={{ engine: 'codex', model: 'default', reasoning: 'default' }}
          permissionMode="auto"
          onRetryLoad={vi.fn()}
          onOpenSidebar={vi.fn()}
          onToggleViewer={vi.fn()}
          onRenameChat={vi.fn()}
          onChangeSelection={vi.fn()}
          onChangePermissionMode={vi.fn()}
          onSend={async (text, meta) => {
            sends.push({ text, meta: meta as Record<string, unknown> });
            return true;
          }}
          onStop={vi.fn()}
          onApprove={vi.fn()}
          onAttachmentsChange={vi.fn()}
          onOpenArtifactId={vi.fn()}
          onOpenFilePath={vi.fn()}
          onOpenWebUrl={vi.fn()}
          onCopyText={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
          onError={vi.fn()}
        />
      </I18nProvider>
    );
  }

  act(() => { root!.render(<Harness />); });
  await flush();

  const sendBtn = () => container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
  expect(sendBtn().hasAttribute('data-sending')).toBe(false);

  // First scope starts a scaffold (`copy`/`create`) that stays pending.
  await clickSend();
  expect(createCalls).toHaveLength(1);
  expect(sendBtn().hasAttribute('data-sending')).toBe(true);

  // Switching tasks while it is pending must release the locked sending state immediately.
  await act(async () => { switchScope(); });
  await flush();
  expect(sendBtn().hasAttribute('data-sending')).toBe(false);
  expect(sendBtn().disabled).toBe(false);

  // The new scope starts its own scaffold, which is also pending.
  await clickSend();
  expect(createCalls).toHaveLength(2);
  expect(sendBtn().hasAttribute('data-sending')).toBe(true);

  // Settling the abandoned first scaffold must not unlock the newer scope's scaffold.
  await act(async () => {
    firstCreate.resolve(Response.json({
      game: scaffoldedGame('stale-scaffold-001', 'Stale scaffold'),
      agentInstruction: 'Build stale scaffold',
    }, { status: 201 }));
  });
  await flush();
  await flush();
  expect(sendBtn().hasAttribute('data-sending')).toBe(true);
  expect(sends).toHaveLength(0);

  // Only the newer scaffold settles the send.
  await act(async () => {
    secondCreate.resolve(Response.json({
      game: scaffoldedGame('fresh-scaffold-002', 'Fresh scaffold'),
      agentInstruction: 'Build fresh scaffold',
    }, { status: 201 }));
  });
  await flush();
  await flush();
  expect(sendBtn().hasAttribute('data-sending')).toBe(false);
  expect(sends).toHaveLength(1);
  expect(sends[0].text).toContain('Make a second neon remix');
});

export type MediaTestHarness = {
  renderForSubmit: typeof renderForSubmit;
  clickSend: typeof clickSend;
  flush: typeof flush;
  getContainer: () => HTMLDivElement;
};

registerMotionMediaTests({ renderForSubmit, clickSend, flush, getContainer: () => container! });

it('distinguishes confirming the displayed duration from leaving it untouched when sending the same motion brief', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ games: [], items: [] })));
  const agents: LocalAgent[] = [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }];
  const query = 'Make a 10-second opening animation.';
  for (const confirmDuration of [false, true]) {
    const { sends } = renderForSubmit({ agents, engine: 'codex', requestedMode: 'motion', promptText: query, onSendResult: true });
    if (confirmDuration) {
      act(() => container!.querySelector<HTMLButtonElement>('.om-sa-mode-param-trigger')!.click());
      const duration = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-sa-popover-pill'))
        .find(button => button.textContent === '15s');
      expect(duration?.getAttribute('aria-pressed')).toBe('true');
      act(() => duration!.click());
    }
    await clickSend();
    expect(sends[0].text).toBe(query);
    expect(sends[0].meta?.contextTags).toEqual(expect.arrayContaining([
      expect.objectContaining({ optionKey: 'motionDuration', source: confirmDuration ? 'explicit' : 'default', label: '15s' }),
      expect.objectContaining({ optionKey: 'motionFps', source: 'default', label: '30fps' }),
    ]));
  }
});

it('sends a chosen game genre independently of the query, default orientation and business model', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ games: [], items: [] })));
  const agents: LocalAgent[] = [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }];
  const query = 'Make a kitten stacking puzzle.';
  const { sends } = renderForSubmit({ agents, engine: 'codex', requestedMode: 'game', requestedModeExplicit: true, promptText: query, onSendResult: true });
  act(() => container!.querySelector<HTMLButtonElement>('.om-sa-game-genre-card[data-genre="shooter"]')!.click());
  await clickSend();
  expect(sends[0].text).toBe(query);
  expect(sends[0].meta?.contextTags).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'mode', source: 'explicit' }),
    expect.objectContaining({ optionKey: 'gameGenre', source: 'explicit' }),
    expect.objectContaining({ optionKey: 'gameOrientation', source: 'default' }),
    expect.objectContaining({ optionKey: 'gamePlayableAd', source: 'default' }),
  ]));
});

it('retains original option sources and only replaces a manually edited field on a queued turn', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ games: [], items: [] })));
  const agents: LocalAgent[] = [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }];
  const saved = [
    { kind: 'mode' as const, label: 'Motion', source: 'explicit' as const, optionKey: 'mode' },
    { kind: 'param' as const, label: '20s', source: 'explicit' as const, optionKey: 'motionDuration' },
    { kind: 'param' as const, label: '9:16', source: 'default' as const, optionKey: 'motionAspect' },
  ];
  const update = vi.fn(async () => true);
  renderForSubmit({
    agents, engine: 'codex', onSendResult: true, requestedMode: null, onUpdateQueued: update,
    chat: {
      id: 'queue', title: 'Queued turn', engine: 'codex', permissionMode: 'auto', state: 'idle',
      createdAt: 1, updatedAt: 1, artifacts: [], approvals: [], messages: [],
      queuedMessages: [{ id: 'q', requestId: 'q', text: 'Animate this.', mode: 'motion', createdAt: 1, updatedAt: 1, contextTags: saved }],
    },
  });
  const edit = () => act(() => container!.querySelector<HTMLButtonElement>('.om-sa-queue-row [aria-label="Edit"]')!.click());
  edit();
  await clickSend();
  expect(update).toHaveBeenLastCalledWith('q', expect.objectContaining({ contextTags: saved }));
  edit();
  act(() => container!.querySelector<HTMLButtonElement>('.om-sa-mode-param-trigger')!.click());
  const duration = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-sa-popover-pill')).find(button => button.textContent === '30s');
  act(() => duration!.click());
  await clickSend();
  expect(update).toHaveBeenLastCalledWith('q', expect.objectContaining({ contextTags: [
    saved[0], saved[2], expect.objectContaining({ optionKey: 'motionDuration', source: 'explicit', label: '30s' }),
  ] }));
});
