// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CARRY_GUEST_SEND_DRAFT_KEY as draftKey } from '../../../../shared/draft-carry';
import { createPublicBase, renderPublicBaseMeta, resetPublicBaseCache } from '../../../../shared/public-base';
import { completeRedirect, signedIn } from '../../../tests/guestLoginTestHarness';
import { buildLoginUrl } from '../../motion/accountLogin';
import { revokeGuestAction, takeGuestLoginReturn, verifyGuestLoginReturn } from '../../motion/guestAction';
import { setPrivateSwrIdentity } from '../../motion/swrCache';
import { consumeGuestDraft, saveGuestSendDraft } from '../../utils/guestDraftStore';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../../utils/cloudRuntime';
import { I18nProvider } from '../../i18n/I18n';
import { safeLocalStorage, safeSessionStorage } from '../../utils/safeStorage';
import { setClientCacheOverrideForTest } from '../../utils/clientCacheMode';
import { clearDesignCatalogCache, designClient, peekCachedDesignSkills, peekCachedDesignTemplates } from '../designClient';
import { ScaledPreviewThumb } from '../ScaledPreviewThumb';
import { DesignScenePage } from './DesignScenePage';

vi.mock('../ScaledPreviewThumb', () => ({ ScaledPreviewThumb: vi.fn() }));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setClientCacheOverrideForTest(true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host, { onCaughtError: vi.fn() });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  revokeGuestAction();
  setPrivateSwrIdentity(null);
  setCloudAuthHint(null);
  setCachedCloudDisklessMode(null);
  safeSessionStorage()!.clear();
  safeLocalStorage()!.clear();
  document.head.querySelector('meta[name="od-public-base"]')?.remove();
  resetPublicBaseCache();
  history.replaceState(null, '', '/');
  clearDesignCatalogCache();
  setClientCacheOverrideForTest(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(response: unknown, onOpenProject = vi.fn(), scene: 'prototype' | 'projects' = 'prototype') {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(response)));
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <DesignScenePage scene={scene} onSelectDesignScene={vi.fn()} onOpenProject={onOpenProject}
        onExplore={vi.fn()} onOpenMcp={vi.fn()} />
    </I18nProvider>,
  ));
}

it.each([null, {}, { items: null, skills: null }, { items: [null, {}], skills: [null, {}], projects: [null] }])(
  'keeps invalid first-page results out of the design cache for %j', async response => {
    await mount(response);
    expect(host.textContent).toContain('No matching templates.');
    expect(host.querySelector('textarea')).toBeTruthy();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(peekCachedDesignTemplates({ scenario: 'prototype', limit: 24 })).toBeUndefined();
    expect(peekCachedDesignSkills()).toBeUndefined();
    expect(await designClient.listProjects()).toEqual({ projects: [] });
  },
);

it('normalizes partial design summaries before preview and cache reuse', async () => {
  const summary = { id: 'one', title: 'Sample', scenario: 'prototype' };
  const malformed = { ...summary, category: {}, entry: {}, examplePrompt: {}, source: [], license: 42, tags: null };
  await mount({ items: [malformed], skills: [{ ...malformed, scenario: {} }], nextCursor: {} });
  expect(peekCachedDesignTemplates({ scenario: 'prototype', limit: 24 })?.items).toEqual([
    { ...summary, tags: [], description: '', previewUrl: 'about:blank', category: '', entry: '', examplePrompt: null, source: '', license: '' },
  ]);
  expect((await designClient.listTemplates({ scenario: 'prototype', limit: 24 })).nextCursor).toBeNull();
  expect(peekCachedDesignSkills()).toMatchObject([{ scenario: null, category: '', examplePrompt: null, description: '' }]);
  expect(host.querySelector('.om-design-card-title')?.textContent).toBe('Sample');
});

it('rejects invalid scenarios and malformed projects while retaining their valid neighbors', async () => {
  const project = {
    id: 'one', title: 'Example', scenario: 'prototype', entry: 'index.html', source: 'blank',
    createdAt: 10, updatedAt: 20, trashedAt: null, revision: '1', previewBase: '/preview/',
    designSystemId: null, templateId: null, versionId: null, versionLabel: null,
  };
  const invalid = [{ scenario: {} }, { scenario: 'unknown' }, { entry: {} }, { source: {} },
    { updatedAt: [] }, { previewBase: {} }, { versionLabel: 1 }].map(fields => ({ ...project, ...fields }));
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    items: [invalid[0], invalid[1], project], projects: [...invalid, project],
  })));
  expect((await designClient.listTemplates()).items.map(item => item.id)).toEqual(['one']);
  expect(peekCachedDesignTemplates()).toBeUndefined();
  expect(await designClient.listProjects()).toEqual({ projects: [project] });
});

it('keeps the design brief mounted when the template preview crashes', async () => {
  const thumb = vi.mocked(ScaledPreviewThumb).mockImplementation(() => { throw new Error('preview'); });
  await mount({ items: [{ id: 'one', title: 'Sample', description: '', tags: [], previewUrl: '/preview', scenario: 'prototype' }] });
  const draft = host.querySelector('textarea')!;
  thumb.mockImplementation(() => <span>Recovered</span>);
  await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  expect(host.textContent).toContain('Recovered');
  expect(host.querySelector('textarea')).toBe(draft);
});

it('removes @skill and @template tokens from the brief when deselecting, dismissing chips, or clearing design skills', async () => {
  await mount({
    items: [
      { id: 'hero-kit', title: 'Hero Kit', description: '', tags: [], previewUrl: '/preview', scenario: 'prototype' },
    ],
    skills: [
      { id: 'faq', title: 'FAQ', description: '', category: 'section', scenario: 'prototype', examplePrompt: null },
      { id: 'faq-page', title: 'FAQ Page', description: '', category: 'page', scenario: 'prototype', examplePrompt: null },
    ],
  });

  const textarea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Design brief"]')!;
  expect(textarea).toBeTruthy();

  const findButton = (rootEl: ParentNode, label: string) =>
    Array.from(rootEl.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.includes(label))!;

  // Open Design skill popover and select two skills with overlapping prefixes (`faq` and `faq-page`).
  await act(async () => { findButton(host, 'Design skill').click(); });
  await act(async () => { findButton(document.body, 'FAQ Page').click(); });
  await act(async () => {
    const exactFaq = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.om-design-popover button'))
      .find(b => b.textContent?.trim().startsWith('FAQ') && !b.textContent.includes('FAQ Page'))!;
    exactFaq.click();
  });
  expect(textarea.value).toBe('@skill:faq-page @skill:faq');

  // Toggling off `faq` must strip only `@skill:faq` and leave `@skill:faq-page` intact.
  await act(async () => {
    const exactFaq = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.om-design-popover button'))
      .find(b => b.textContent?.includes('✓ FAQ') && !b.textContent.includes('FAQ Page'))!;
    exactFaq.click();
  });
  expect(textarea.value).toBe('@skill:faq-page');

  // Clearing all design skills from the popover removes the remaining `@skill:faq-page` token.
  await act(async () => { findButton(document.body, 'Clear design skill').click(); });
  expect(textarea.value).toBe('');

  // Mentioning a template via `@` and dismissing its chip removes `@template:hero-kit` while preserving user text.
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(textarea, 'Build a landing page ');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  });
  await act(async () => { findButton(host, '@').click(); });
  await act(async () => {
    const tplOption = Array.from(host.querySelectorAll<HTMLButtonElement>('.om-design-mention-item'))
      .find(b => b.textContent?.includes('Hero Kit'))!;
    tplOption.click();
  });
  expect(textarea.value).toContain('@template:hero-kit');

  await act(async () => {
    host.querySelector<HTMLButtonElement>('button[aria-label="Clear template"]')!.click();
  });
  expect(textarea.value).toBe('Build a landing page');
});

const hidePage = () => document.body.dispatchEvent(new PageTransitionEvent('pagehide', { bubbles: true }));
const brief = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Design brief"]')!;

async function editBrief(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(brief(), value);
    brief().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function startGuest(path = '/design') {
  history.replaceState(null, '', path);
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
}

async function leaveDesign(hookId: string) {
  buildLoginUrl(undefined, { hookId, entryId: 'entry' });
  await act(async () => {
    hidePage();
    root.render(null);
  });
}

it.each([
  ['/design', '/design/', 'other_hook'],
  ['/design/', '/design', 'header_signin'],
  ['/studio/design', '/studio/design/', 'header_signin'],
  ['/studio/design/', '/studio/design', 'other_hook'],
  ['/studio/design/', '/studio/design/', 'explore_grant_float_card'],
])('restores an unsent brief and selections from %s at %s after %s', async (from, to, hook) => {
  if (from.startsWith('/studio/')) {
    document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta(createPublicBase({
      origin: location.origin, pagePrefix: '/studio', apiPrefix: '/studio/_api/site',
      authPrefix: '/studio/_api/game', assetPrefix: '/studio-assets/game/abc123',
    })!));
    resetPublicBaseCache();
  }
  startGuest(from);
  const create = vi.spyOn(designClient, 'createProject');
  await mount({ items: [{ id: 'card', title: 'Card', scenario: 'prototype' }], skills: [{ id: 'grid', title: 'Grid' }] });
  await editBrief('@');
  await act(async () => host.querySelector<HTMLButtonElement>('[data-kind="template"]')!.click());
  await editBrief('Build @');
  await act(async () => host.querySelector<HTMLButtonElement>('[data-kind="skill"]')!.click());
  await editBrief('Build a portfolio');
  expect(brief().value).toBe('Build a portfolio');
  expect(host.textContent).toContain('@template:card');
  expect(host.textContent).toContain('@skill:grid');
  await leaveDesign(hook);
  history.replaceState(null, '', to);
  setCloudAuthHint('authenticated');
  if (hook === 'other_hook') await completeRedirect();
  else {
    takeGuestLoginReturn();
    setPrivateSwrIdentity(signedIn);
  }
  await mount({});
  expect(brief().value).toBe('Build a portfolio');
  expect(host.textContent).toContain('@template:card');
  expect(host.textContent).toContain('@skill:grid');
  expect(create).not.toHaveBeenCalled();
  await act(async () => { setPrivateSwrIdentity(null); });
  expect(brief().value).toBe('');
  expect(host.textContent).not.toContain('@skill:grid');
});

it('keeps the brief when a guest signs in from the Projects tab', async () => {
  startGuest('/design/prototype');
  await mount({});
  await editBrief('Build a portfolio');
  history.replaceState(null, '', '/design/projects');
  await mount({}, vi.fn(), 'projects');
  await leaveDesign('other_hook');
  setCloudAuthHint('authenticated');
  await completeRedirect();
  await mount({}, vi.fn(), 'projects');
  history.replaceState(null, '', '/design/prototype');
  await mount({});
  expect(brief().value).toBe('Build a portfolio');
});

it('keeps the brief when a guest opens another page and signs in there', async () => {
  startGuest();
  await mount({});
  await editBrief('Build a portfolio');
  const designPath = location.pathname;
  history.replaceState(null, '', '/agent');
  await act(async () => root.render(null));
  saveGuestSendDraft(true, JSON.stringify({ composer: 'agent', text: 'write a novel', returnTo: '/agent' }));
  buildLoginUrl(undefined, { hookId: 'other_hook', entryId: 'entry' });
  setCloudAuthHint('authenticated');
  await completeRedirect();
  expect(consumeGuestDraft('agent')?.text).toBe('write a novel');
  history.replaceState(null, '', designPath);
  await mount({});
  expect(brief().value).toBe('Build a portfolio');
  await act(async () => { setPrivateSwrIdentity(null); });
  await act(async () => root.render(null));
  expect(safeSessionStorage()!.getItem(draftKey)).toBeNull();
});

it('rejects the brief when the returning workspace does not own the login receipt', async () => {
  startGuest();
  await mount({});
  await editBrief('Private design');
  await leaveDesign('other_hook');
  expect(safeSessionStorage()!.getItem(draftKey)).toContain('Private design');
  setCloudAuthHint('authenticated');
  await completeRedirect({ scope: { ...signedIn, userId: 'other' } });
  await mount({});
  expect(brief().value).toBe('');
  expect(safeSessionStorage()!.getItem(draftKey)).toBeNull();
});

it.each(['clear', 'create'])('retires a cached Design backup on %s and does not save it again', async action => {
  startGuest();
  await mount({ project: { id: 'started' } });
  await editBrief('A sketch');
  hidePage();
  expect(safeSessionStorage()!.getItem(draftKey)).toContain('A sketch');
  if (action === 'clear') await editBrief('');
  else {
    const create = vi.spyOn(designClient, 'createProject');
    await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'Create blank project')!.click());
    expect(create).toHaveBeenCalledOnce();
    await act(async () => root.render(null));
  }
  expect(safeSessionStorage()!.getItem(draftKey)).toBeNull();
  hidePage();
  expect(safeSessionStorage()!.getItem(draftKey)).toBeNull();
});

it.each([['the check ends', false], ['a refresh', true]] as const)(
  'does not bring back an old brief after creating a project during a slow account check, once %s', async (_, refresh) => {
    startGuest();
    await mount({});
    saveGuestSendDraft(true, JSON.stringify({ composer: 'agent', text: 'write a novel', returnTo: '/agent' }));
    await editBrief('Old brief');
    await leaveDesign('other_hook');
    setCloudAuthHint('authenticated');
    await completeRedirect({ slow: true });
    const openProject = vi.fn();
    await mount({ project: { id: 'started' } }, openProject);
    await editBrief('New brief');
    await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'Create blank project')!.click());
    expect(openProject).toHaveBeenCalledWith('started');
    if (refresh) {
      await act(async () => root.render(null));
      takeGuestLoginReturn();
    }
    await act(async () => verifyGuestLoginReturn({
      state: 'signed-in', userId: signedIn.userId, activeWorkspace: { id: signedIn.workspaceId },
    }));
    await mount({});
    expect(brief().value).toBe('');
    // Agent has not used its own text yet.
    history.replaceState(null, '', '/agent');
    expect(consumeGuestDraft('agent')?.text).toBe('write a novel');
  });

it('still restores the brief when nothing was created during a slow account check', async () => {
  startGuest();
  await mount({});
  await editBrief('Old brief');
  await leaveDesign('other_hook');
  setCloudAuthHint('authenticated');
  await completeRedirect({ slow: true });
  await mount({});
  expect(brief().value).toBe('');
  await act(async () => verifyGuestLoginReturn({
    state: 'signed-in', userId: signedIn.userId, activeWorkspace: { id: signedIn.workspaceId },
  }));
  expect(brief().value).toBe('Old brief');
});

it.each(['/agent', '/studios/game', '/motion'])('isolates Design and %s drafts in both directions', async path => {
  startGuest();
  const other = JSON.stringify({ text: 'Other composer', returnTo: path });
  saveGuestSendDraft(true, other);
  await mount({});
  expect(brief().value).toBe('');
  expect(safeSessionStorage()!.getItem(draftKey)).toBe(other);
  await editBrief('Design only');
  hidePage();
  expect(consumeGuestDraft('agent')).toBeNull();
  history.replaceState(null, '', path);
  // Leaving Design keeps the other editor's text for its own page.
  expect(consumeGuestDraft('agent')?.text).toBe('Other composer');
  expect(JSON.parse(safeSessionStorage()!.getItem(draftKey)!)).toMatchObject({ composer: 'design', text: 'Design only' });
});

it.each(['Clay website', ''])('restores a public catalog brand kit with brief %j', async text => {
  startGuest();
  await mount({ entries: [{ id: 'clay', name: 'Clay', category: 'Style', description: 'Catalog details' }] });
  await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'Brand Kit')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('.om-design-bk-row-btn')!.click());
  if (text) await editBrief(text);
  await leaveDesign('other_hook');
  expect(JSON.parse(safeSessionStorage()!.getItem(draftKey)!).attachments).toEqual([
    { kind: 'brand-kit', id: 'catalog:clay', title: 'Clay' },
  ]);
  setCloudAuthHint('authenticated');
  await completeRedirect();
  await mount({});
  expect(host.querySelector('.om-design-composer-dock')?.textContent).toContain('Clay');
});

it.each(['/agent', '/studios/game', '/agent?mode=motion'])('keeps a still-mounted Design brief out of %s on sign-in', async path => {
  startGuest();
  await mount({});
  await editBrief('Design only');
  history.replaceState(null, '', path);
  await leaveDesign('other_hook');
  setCloudAuthHint('authenticated');
  await completeRedirect();
  expect(consumeGuestDraft('agent')).toBeNull();
  expect(JSON.parse(safeSessionStorage()!.getItem(draftKey)!)).toMatchObject({ text: 'Design only', composer: 'design' });
});

it('leaves unnamed drafts for the main composer even when the return path is Design', async () => {
  startGuest();
  saveGuestSendDraft(true, JSON.stringify({ text: 'Legacy', returnTo: '/design' }));
  await mount({});
  expect(brief().value).toBe('');
  expect(consumeGuestDraft('agent')?.text).toBe('Legacy');
});

it.each(['template', 'skill'])('keeps a %s across reload until the last selection is removed', async kind => {
  startGuest();
  await mount({ items: [{ id: 'card', title: 'Card', scenario: 'prototype' }], skills: [{ id: 'grid', title: 'Grid' }] });
  await editBrief('@');
  await act(async () => host.querySelector<HTMLButtonElement>(`[data-kind="${kind}"]`)!.click());
  hidePage();
  await editBrief('');
  expect(safeSessionStorage()!.getItem(draftKey)).not.toBeNull();
  hidePage();
  await act(async () => root.render(null));
  await mount({});
  expect(brief().value).toBe('');
  expect(host.querySelector('.om-design-attached-chips')?.textContent).toContain(`@${kind}:`);
  hidePage();
  expect(safeSessionStorage()!.getItem(draftKey)).not.toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('.om-design-attached-chips button')!.click());
  expect(safeSessionStorage()!.getItem(draftKey)).toBeNull();
});

it.each([
  ['create', undefined], ['create', {}], ['create', { id: 42 }], ['remix', { id: '  ' }],
] as const)('keeps the brief when %s returns an unusable project %j', async (action, project) => {
  startGuest();
  const open = vi.fn();
  const create = vi.spyOn(designClient, 'createProject');
  await mount({ project, items: [{ id: 'card', title: 'Card', scenario: 'prototype' }] }, open);
  await editBrief('Keep this brief');
  hidePage();
  if (action === 'remix') {
    await act(async () => host.querySelector<HTMLButtonElement>('.om-design-card-open')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Remix"]')!.click());
  } else {
    await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'Create blank project')!.click());
  }
  expect(create).toHaveBeenCalledOnce();
  expect(brief().value).toBe('Keep this brief');
  expect(safeSessionStorage()!.getItem(draftKey)).toContain('Keep this brief');
  expect(open).not.toHaveBeenCalled();
});

it('keeps template, skill and catalog kit selections through Projects sign-in', async () => {
  startGuest('/design/prototype');
  await mount({
    items: [{ id: 'card', title: 'Card', scenario: 'prototype' }],
    skills: [{ id: 'grid', title: 'Grid' }],
    entries: [{ id: 'clay', name: 'Clay', category: 'Style', description: 'Catalog details' }],
  });
  await editBrief('@');
  await act(async () => host.querySelector<HTMLButtonElement>('[data-kind="template"]')!.click());
  await editBrief('Build @');
  await act(async () => host.querySelector<HTMLButtonElement>('[data-kind="skill"]')!.click());
  await editBrief('Build a portfolio');
  await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'Brand Kit')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('.om-design-bk-row-btn')!.click());
  history.replaceState(null, '', '/design/projects');
  await mount({}, vi.fn(), 'projects');
  await leaveDesign('other_hook');
  setCloudAuthHint('authenticated');
  await completeRedirect();
  await mount({}, vi.fn(), 'projects');
  history.replaceState(null, '', '/design/prototype');
  await mount({});
  expect(brief().value).toBe('Build a portfolio');
  expect(host.textContent).toContain('@template:card');
  expect(host.textContent).toContain('@skill:grid');
  expect(host.querySelector('.om-design-composer-dock')?.textContent).toContain('Clay');

  // A refresh after sign-in keeps all of it too.
  for (let refresh = 0; refresh < 2; refresh++) {
    hidePage();
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount({});
    expect(brief().value).toBe('Build a portfolio');
    expect(host.textContent).toContain('@template:card');
    expect(host.textContent).toContain('@skill:grid');
    expect(host.querySelector('.om-design-composer-dock')?.textContent).toContain('Clay');
  }
});

it('discards an unverified workspace Brand Kit on first sign-in without losing the guest brief', async () => {
  const response = { kits: [{ id: 'private', name: 'Private kit', state: 'ready' }] };
  await mount(response);
  const open = () => act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'Brand Kit')!.click());
  await open();
  await act(async () => document.querySelector<HTMLButtonElement>('.om-design-bk-row-btn')!.click());
  await editBrief('Guest design');
  expect(host.textContent).toContain('Private kit');
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Denied'));
  await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'Copy to Agent')!.click());
  expect(host.querySelector<HTMLTextAreaElement>('textarea[readonly]')?.value).toContain('designSystemId=private');
  response.kits = [];
  await act(async () => { setPrivateSwrIdentity({ userId: 'first', workspaceId: 'one' }); });
  expect(brief().value).toBe('Guest design');
  expect(host.textContent).not.toContain('Private kit');
  expect(host.querySelector('textarea[readonly]')).toBeNull();
  await open();
  expect(document.body.textContent).not.toContain('Private kit');
});
