// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { bindChatAccount } from '../motion/chatOwner';
import { remixTemplateFor } from '../motion/game/gameSkinTemplates';
import { resetGameSkinsForTest } from '../motion/game/gameSkins';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';

vi.mock('../motion/game/gameTracking', () => ({ reportGameRemixClick: vi.fn(), reportGameRemixResult: vi.fn() }));
// Hold the account check. The drawing request itself is the real one.
const check = vi.hoisted(() => ({ wait: Promise.resolve() as Promise<unknown> }));
vi.mock('./GameRemixGate', () => ({
  RemixGateCard: () => null,
  remixDrawGate: async () => {
    await check.wait;
    return { gate: null, model: { id: 'account:image', provider: 'account', modelId: 'image', mode: 'text-to-image' } };
  },
}));
const { GameHeroPicker } = await import('./GameHeroPicker');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let sent: Array<[string | null, string | null]>;
const button = (testId: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!;
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
const signIn = (userId: string, id: string) => {
  setPrivateSwrIdentity({ userId, workspaceId: id });
  bindChatAccount({ state: 'signed-in', userId, activeWorkspace: { id } } as Parameters<typeof bindChatAccount>[0]);
};

beforeEach(async () => {
  sessionStorage.clear(); localStorage.clear(); resetGameSkinsForTest();
  setCachedCloudDisklessMode(true);
  sent = [];
  vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (String(url).includes('phase1/call')) sent.push([headers.get('x-studio-draft-user-id'), headers.get('x-studio-draft-workspace-id')]);
    return Response.json({ job: { id: 'job', state: 'failed' } });
  }));
  signIn('first', 'personal');
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<I18nProvider initialLocale="en">
    <GameHeroPicker gameId="gold-miner" template={remixTemplateFor('gold-miner')!} selection={{ skinId: 'original', params: {} }} onChange={() => {}} game={null} />
  </I18nProvider>));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  bindChatAccount(null);
  setPrivateSwrIdentity(null);
  setCachedCloudDisklessMode(null);
  vi.unstubAllGlobals();
});

async function generate() {
  const ready = Promise.withResolvers<void>();
  check.wait = ready.promise;
  await act(async () => button('remix-hero-ai').click());
  await act(async () => button('remix-hero-example').click());
  await act(async () => button('remix-hero-generate').click());
  return ready.resolve;
}

it('draws once for the account that clicked Generate', async () => {
  const ready = await generate();
  ready();
  await settle();
  expect(sent).toEqual([['first', 'personal']]);
});

it.each([['second', 'personal'], ['first', 'team']])('starts no drawing after the page moved to %s/%s', async (user, workspace) => {
  const ready = await generate();
  await act(async () => signIn(user, workspace));
  ready();
  await settle();
  expect(sent).toEqual([]);
  // The panel is usable again for the new account.
  await act(async () => button('remix-hero-generate').click());
  await settle();
  expect(sent).toEqual([[user, workspace]]);
});
