// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import { clearMatchingGuestSendDraft, consumeGuestDraft, saveGuestSendDraft } from './guestDraftStore';
import { safeLocalStorage, safeSessionStorage } from './safeStorage';

const save = (draft: object) => saveGuestSendDraft(true, JSON.stringify(draft));

beforeEach(() => {
  safeSessionStorage()!.clear();
  safeLocalStorage()!.clear();
  history.replaceState(null, '', '/explore');
});

it('keeps each composer\'s newest text apart', () => {
  save({ composer: 'agent', text: 'write a novel' });
  save({ composer: 'home', text: 'old poster' });
  save({ composer: 'design', text: 'portfolio' });
  save({ composer: 'home', text: 'make a poster' });
  expect(consumeGuestDraft('agent')).toEqual({ composer: 'agent', text: 'write a novel' });
  expect(consumeGuestDraft('home')).toEqual({ composer: 'home', text: 'make a poster' });
  expect(consumeGuestDraft('design')).toEqual({ composer: 'design', text: 'portfolio' });
  for (const composer of ['agent', 'home', 'design'] as const) expect(consumeGuestDraft(composer)).toBeNull();
  expect(safeSessionStorage()!.getItem('om:sa-guest-send-draft')).toBeNull();
});

it('keeps a pending Send in front of text saved elsewhere, and never arms a waiting draft', () => {
  const send = { text: 'send me', autoSend: true, idempotencyKey: 'key' };
  save(send);
  save({ composer: 'home', text: 'make a poster' });
  expect(JSON.parse(safeSessionStorage()!.getItem('om:sa-guest-send-draft')!)).toMatchObject(send);
  save({ composer: 'design', text: 'newer send', autoSend: true });
  expect(consumeGuestDraft('design')).toMatchObject({ text: 'newer send', autoSend: true });
  expect(consumeGuestDraft('agent')).toEqual({ text: 'send me', idempotencyKey: 'key' });
  expect(consumeGuestDraft('home')?.text).toBe('make a poster');
});

it('clears only the matching draft', () => {
  const agent = JSON.stringify({ composer: 'agent', text: 'write a novel', autoSend: true });
  saveGuestSendDraft(true, agent);
  save({ composer: 'home', text: 'make a poster' });
  clearMatchingGuestSendDraft(agent);
  expect(consumeGuestDraft('agent')).toBeNull();
  expect(consumeGuestDraft('home')?.text).toBe('make a poster');
});

it('leaves a waiting draft in place until its own page opens', () => {
  save({ composer: 'agent', text: 'write a novel', returnTo: '/agent' });
  save({ composer: 'home', text: 'make a poster', returnTo: '/explore' });
  expect(consumeGuestDraft('agent')).toBeNull();
  expect(consumeGuestDraft('home')?.text).toBe('make a poster');
  history.replaceState(null, '', '/agent');
  expect(consumeGuestDraft('agent')?.text).toBe('write a novel');
});

it('replaces an unreadable record', () => {
  safeSessionStorage()!.setItem('om:sa-guest-send-draft', '{');
  save({ composer: 'home', text: 'make a poster' });
  expect(consumeGuestDraft('home')?.text).toBe('make a poster');
});
