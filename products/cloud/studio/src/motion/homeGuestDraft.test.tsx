// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { completeRedirect, signedIn, startRedirect } from '../../tests/guestLoginTestHarness';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { consumeGuestDraft, saveGuestSendDraft } from '../utils/guestDraftStore';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { buildLoginUrl } from './accountLogin';
import { saveAuthPendingDraft } from './authRecoveryStore';
import { ExploreYearEndArcadeHero } from './ExploreYearEndArcadeHero';
import { revokeGuestAction } from './guestAction';
import { HomeLanding } from './HomeLanding';
import { StudioPromptBox } from './HomePromptBox';
import { setPrivateSwrIdentity } from './swrCache';

vi.mock('./HomeModelGrid', () => ({ HomeModelGrid: () => null }));

let host: HTMLDivElement;
let root: Root;
const open = vi.fn();
const text = '  Make a poster  ';
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
  history.replaceState(null, '', '/explore');
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  open.mockClear();
  revokeGuestAction();
  setPrivateSwrIdentity(null);
  setCloudAuthHint(null);
  setCachedCloudDisklessMode(null);
  safeSessionStorage()!.clear();
  safeLocalStorage()!.clear();
  vi.unstubAllGlobals();
});

type Box = 'HomeLanding' | 'ExploreYearEndArcadeHero' | 'HomePromptBox';
async function mount(box: Box) {
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      {box === 'HomeLanding'
        ? <HomeLanding active showCampaignHero={false} onExpireCampaign={open} onOpenModelHub={open} onOpenAgent={open} onOpenModel={open} />
        : box === 'ExploreYearEndArcadeHero'
          ? <ExploreYearEndArcadeHero active onStartGame={open} onSubmitCloudBrief={open} />
          : <StudioPromptBox hints={['Hint']} mode="motion" onOpenAgent={open} label="Describe" />}
    </I18nProvider>
  ));
  return host.querySelector<HTMLInputElement | HTMLTextAreaElement>('textarea, input[type="text"]')!;
}

function edit(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(input.value).toBe(value);
}

async function leave(box: Box) {
  edit(await mount(box), text);
  buildLoginUrl(undefined, { hookId: 'other_hook', entryId: 'entry' });
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'));
    root.render(null);
  });
  setCloudAuthHint('authenticated');
}

it.each<[Box, Box]>([
  ['HomeLanding', 'HomeLanding'],
  ['ExploreYearEndArcadeHero', 'ExploreYearEndArcadeHero'],
  ['ExploreYearEndArcadeHero', 'HomeLanding'],
  ['HomeLanding', 'ExploreYearEndArcadeHero'],
  ['HomePromptBox', 'HomePromptBox'],
])('restores unsent text from %s to %s without a handoff', async (from, to) => {
  if (from === 'HomePromptBox') history.replaceState(null, '', '/motion');
  await leave(from);
  await completeRedirect();
  expect(consumeGuestDraft('agent')).toBeNull();
  expect(consumeGuestDraft('design')).toBeNull();
  expect(consumeGuestDraft('studio:game')).toBeNull();
  const input = await mount(to);
  expect(input.value).toBe(text);
  expect(open).not.toHaveBeenCalled();
  await act(async () => { setPrivateSwrIdentity(null); });
  expect(input.value).toBe('');
});

async function reload(box: Box) {
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'));
    root.render(null);
  });
  return mount(box);
}

it.each<Box>(['HomeLanding', 'ExploreYearEndArcadeHero', 'HomePromptBox'])('keeps restored text through a refresh and another sign-in on %s', async box => {
  if (box === 'HomePromptBox') history.replaceState(null, '', '/motion');
  await leave(box);
  await completeRedirect();
  expect((await mount(box)).value).toBe(text);
  expect((await reload(box)).value).toBe(text);
  startRedirect('entry');
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'));
    root.render(null);
  });
  await completeRedirect();
  const input = await mount(box);
  expect(input.value).toBe(text);
  // Clearing or signing out must not bring the text back.
  edit(input, '');
  expect((await reload(box)).value).toBe('');
  edit(host.querySelector('textarea, input[type="text"]')!, 'Private');
  await act(async () => { window.dispatchEvent(new Event('pagehide')); });
  await act(async () => { setPrivateSwrIdentity(null); });
  expect((await reload(box)).value).toBe('');
  expect(open).not.toHaveBeenCalled();
});

it('keeps an Agent draft typed before the Home text through sign-in', async () => {
  saveGuestSendDraft(true, JSON.stringify({ composer: 'agent', text: 'write a novel', returnTo: '/agent' }));
  await leave('HomeLanding');
  await completeRedirect();
  expect((await mount('HomeLanding')).value).toBe(text);
  expect((await reload('HomeLanding')).value).toBe(text);
  history.replaceState(null, '', '/agent');
  expect(consumeGuestDraft('agent')?.text).toBe('write a novel');
});

it('keeps the text of an editor left before signing in from another page', async () => {
  history.replaceState(null, '', '/motion');
  edit(await mount('HomePromptBox'), 'Animate a logo');
  // Moving inside the app changes the address first and fires no pagehide.
  history.replaceState(null, '', '/explore');
  await act(async () => root.render(null));
  await leave('HomeLanding');
  await completeRedirect();
  expect((await mount('HomeLanding')).value).toBe(text);
  history.replaceState(null, '', '/motion');
  expect((await mount('HomePromptBox')).value).toBe('Animate a logo');
});

it('does not save text again when Send leaves the page', async () => {
  history.replaceState(null, '', '/motion');
  setCloudAuthHint('authenticated');
  setPrivateSwrIdentity(signedIn);
  edit(await mount('HomePromptBox'), 'Sent');
  open.mockImplementationOnce(() => root.render(null));
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(open).toHaveBeenCalledOnce();
  expect((await mount('HomePromptBox')).value).toBe('');
});

it('rejects a different account on return', async () => {
  await leave('HomeLanding');
  await completeRedirect({ scope: { ...signedIn, userId: 'other' } });
  expect((await mount('HomeLanding')).value).toBe('');
});

it('keeps edits made before account resolution', async () => {
  await leave('HomeLanding');
  const input = await mount('HomeLanding');
  edit(input, 'New');
  await act(async () => { await completeRedirect(); });
  expect(input.value).toBe('New');
});

it('keeps Home separate from Motion and legacy Agent text even at the same path', async () => {
  await leave('HomeLanding');
  await completeRedirect();
  expect((await mount('HomePromptBox')).value).toBe('');
  expect((await mount('HomeLanding')).value).toBe(text);
  await act(async () => root.render(null));
  saveGuestSendDraft(true, JSON.stringify({ text: 'Agent' }));
  expect((await mount('HomeLanding')).value).toBe(text);
  expect(consumeGuestDraft('agent')?.text).toBe('Agent');
});

it.each(['design', 'studio:game', 'studio:motion'] as const)('leaves a %s draft for its own composer', async composer => {
  saveGuestSendDraft(true, JSON.stringify({ composer, text, returnTo: '/explore' }));
  expect((await mount('HomeLanding')).value).toBe('');
  expect(consumeGuestDraft(composer)?.text).toBe(text);
});

it('resumes Send once and discards a concurrent unsent Home snapshot', async () => {
  saveGuestSendDraft(true, JSON.stringify({ text, composer: 'home', returnTo: '/explore' }));
  const pending = saveAuthPendingDraft({ action: 'create_brief', instruction: 'Sent', autoResume: true });
  startRedirect(pending.idempotencyKey);
  setCloudAuthHint('authenticated');
  await completeRedirect();
  expect((await mount('ExploreYearEndArcadeHero')).value).toBe('');
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'Sent' }));
  expect(consumeGuestDraft('home')).toBeNull();
  expect((await mount('HomeLanding')).value).toBe('');
  expect(open).toHaveBeenCalledTimes(1);
});
