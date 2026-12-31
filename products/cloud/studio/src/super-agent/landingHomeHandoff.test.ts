// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { safeSessionStorage } from '../utils/safeStorage';
import {
  LANDING_HOME_HANDOFF_POINTER_KEY,
  buildLandingHomeHandoffPayload,
  clearLandingHomeHandoffPointer,
  evaluateHandoffAccountMatch,
  isGuestHandoffAuthorizedInCurrentTab,
  isKnownLandingMediaModel,
  isRolloutAutoSendEnabled,
  peekLandingHomeHandoffId,
} from './landingHomeHandoff';
import { withoutSuperAgentPromptLink } from './superAgentPromptLink';

describe('landingHomeHandoff', () => {
  afterEach(() => {
    clearLandingHomeHandoffPointer();
  });

  it('reads handoff ID from URL query or same-tab sessionStorage pointer and ignores expired pointers', () => {
    expect(peekLandingHomeHandoffId('?home_handoff=abc-123&auto_send=1')).toBe('abc-123');

    safeSessionStorage()?.setItem(
      LANDING_HOME_HANDOFF_POINTER_KEY,
      JSON.stringify({ id: 'ptr-456', createdAt: Date.now() }),
    );
    expect(peekLandingHomeHandoffId('')).toBe('ptr-456');

    safeSessionStorage()?.setItem(
      LANDING_HOME_HANDOFF_POINTER_KEY,
      JSON.stringify({ id: 'expired-789', createdAt: Date.now() - 15 * 60 * 1000 }),
    );
    expect(peekLandingHomeHandoffId('')).toBeNull();
    expect(safeSessionStorage()?.getItem(LANDING_HOME_HANDOFF_POINTER_KEY)).toBeNull();

    // Missing createdAt is treated as expired.
    safeSessionStorage()?.setItem(
      LANDING_HOME_HANDOFF_POINTER_KEY,
      JSON.stringify({ id: 'no-ts' }),
    );
    expect(peekLandingHomeHandoffId('')).toBeNull();
  });

  it('builds an autoSend SuperAgentHandoffPayload carrying model, media parameters, and uploaded attachments', () => {
    const payload = buildLandingHomeHandoffPayload(
      {
        id: 'handoff-uuid-1',
        ownerKind: 'authenticated',
        ownerAccountId: 'app-user-a',
        rolloutAutoSend: true,
        prompt: '给我生成一个圣诞节礼物卡片',
        studio: 'video',
        mode: 'media',
        model: 'seedance-2-5',
        media: { ratio: '16:9', duration: '10s', resolution: '1080p' },
        files: [],
      },
      [
        {
          id: 'upload-1',
          kind: 'file',
          title: 'gift-card.png',
        },
      ],
      { autoSend: true },
    );

    expect(payload.autoSend).toBe(true);
    expect(payload.newChat).toBe(true);
    expect(payload.requestId).toBe('handoff-uuid-1');
    expect(payload.prompt).toBe('给我生成一个圣诞节礼物卡片');
    expect(payload.mode).toBe('media');
    expect(payload.attachments).toHaveLength(1);
    expect(payload.attachments?.[0]?.title).toBe('gift-card.png');
    expect(payload.contextTags?.map(tag => `${tag.optionKey}:${tag.label}`)).toEqual([
      'model:doubao-seedance-2-5-260628',
      'ratio:16:9',
      'duration:10s',
      'resolution:1080p',
    ]);
    expect(payload.hiddenInstructions).toContain('Preferred model selected on landing page: doubao-seedance-2-5-260628');
    expect(payload.hiddenInstructions).toContain('Aspect ratio: 16:9');
    expect(payload.hiddenInstructions).toContain('Duration: 10s');
    expect(payload.hiddenInstructions).toContain('Resolution: 1080p');
  });

  it('matches accounts strictly by appUserId, rejects missing ownerKind as unverified, and restricts guest auto-send to the originating tab', () => {
    // Studio user.id ('studio-u1') differs from appUserId ('app-u1'); matching uses appUserId.
    expect(
      evaluateHandoffAccountMatch({ ownerKind: 'authenticated', ownerAccountId: 'app-u1' }, 'app-u1'),
    ).toBe('match');
    expect(
      evaluateHandoffAccountMatch({ ownerKind: 'authenticated', ownerAccountId: 'app-u1' }, 'app-u2'),
    ).toBe('mismatch');
    expect(
      evaluateHandoffAccountMatch({ ownerKind: 'authenticated', ownerAccountId: 'app-u1' }, null),
    ).toBe('pending');
    // Missing/unknown ownerKind is never treated as guest.
    expect(
      evaluateHandoffAccountMatch({ ownerKind: 'unknown', ownerAccountId: null }, 'app-u1'),
    ).toBe('unverified');
    expect(
      evaluateHandoffAccountMatch({ ownerKind: 'guest', ownerAccountId: null }, 'app-u2'),
    ).toBe('match');

    // Guest handoff is only authorized for auto-send in the tab whose sessionStorage pointer matches.
    expect(isGuestHandoffAuthorizedInCurrentTab('guest-handoff-1')).toBe(false);
    safeSessionStorage()?.setItem(
      LANDING_HOME_HANDOFF_POINTER_KEY,
      JSON.stringify({ id: 'guest-handoff-1', createdAt: Date.now() }),
    );
    expect(isGuestHandoffAuthorizedInCurrentTab('guest-handoff-1')).toBe(true);
    expect(isGuestHandoffAuthorizedInCurrentTab('other-handoff-2')).toBe(false);
  });

  it('enforces strict rollout.autoSend === true kill-switch and defaults payload autoSend to false', () => {
    expect(isRolloutAutoSendEnabled(undefined)).toBe(false);
    expect(isRolloutAutoSendEnabled(null)).toBe(false);
    expect(isRolloutAutoSendEnabled({})).toBe(false);
    expect(isRolloutAutoSendEnabled({ autoSend: 'true' })).toBe(false);
    expect(isRolloutAutoSendEnabled({ autoSend: 1 })).toBe(false);
    expect(isRolloutAutoSendEnabled({ autoSend: false })).toBe(false);
    const valid = { flowId: 'landing-prompt-to-studio', operationRef: '01234567-89ab-4cde-8012-3456789abcde',
      variant: 'new', reason: 'bucket', revision: '12', autoSend: true };
    expect(isRolloutAutoSendEnabled(valid)).toBe(true);
    for (const revision of ['0', '1'.repeat(40)]) expect(isRolloutAutoSendEnabled({ ...valid, revision })).toBe(true);
    for (const revision of ['', '1'.repeat(41), '1.2', '-1']) expect(isRolloutAutoSendEnabled({ ...valid, revision })).toBe(false);
    expect(isRolloutAutoSendEnabled({ ...valid, reason: 'full', revision: null })).toBe(false);
    for (const change of [{ autoSend: 'true' }, { autoSend: false }, { autoSend: undefined }, { flowId: 'other' },
      { variant: 'old' }, { operationRef: 'invalid' }, { reason: 'stopped' }, { revision: 1 }, { revision: undefined }]) {
      expect(isRolloutAutoSendEnabled({ ...valid, ...change })).toBe(false);
    }
    expect(isRolloutAutoSendEnabled({ autoSend: true })).toBe(false);

    const base = {
      id: 'handoff-ks-1',
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-u1',
      rolloutAutoSend: true,
      prompt: '测试开关',
      media: {},
      files: [],
    };
    // Omitting options.autoSend defaults to false
    expect(buildLandingHomeHandoffPayload(base, []).autoSend).toBe(false);
    // Even if options.autoSend=true, rolloutAutoSend=false forces autoSend=false
    expect(buildLandingHomeHandoffPayload({ ...base, rolloutAutoSend: false }, [], { autoSend: true }).autoSend).toBe(false);
    // Only both true allows autoSend=true
    expect(buildLandingHomeHandoffPayload(base, [], { autoSend: true }).autoSend).toBe(true);
  });

  it('matches media models against the media catalog, blocks window.open opener clones, and preserves newer draft pointers on stale delete', () => {
    expect(isKnownLandingMediaModel('seedance-2-5', 'media')).toBe(true);
    expect(isKnownLandingMediaModel('doubao-seedance-2-5-260628', 'media')).toBe(true);
    expect(isKnownLandingMediaModel('gpt-image-2-6-flare', 'image')).toBe(true);
    expect(isKnownLandingMediaModel('wan-2-7', 'media')).toBe(true);
    expect(isKnownLandingMediaModel('gpt-6.3-astra', 'website')).toBe(false);
    expect(isKnownLandingMediaModel('unknown-video-99', 'media')).toBe(false);

    // Clearing an expired/old handoff ID must NOT remove a newer draft's pointer.
    safeSessionStorage()?.setItem(
      LANDING_HOME_HANDOFF_POINTER_KEY,
      JSON.stringify({ id: 'newer-draft-2', createdAt: Date.now() }),
    );
    clearLandingHomeHandoffPointer('stale-draft-1');
    expect(peekLandingHomeHandoffId('')).toBe('newer-draft-2');
    clearLandingHomeHandoffPointer('newer-draft-2');
    expect(peekLandingHomeHandoffId('')).toBeNull();

    // window.open with a live opener clones sessionStorage and must not authorize guest auto-send.
    safeSessionStorage()?.setItem(
      LANDING_HOME_HANDOFF_POINTER_KEY,
      JSON.stringify({ id: 'guest-opener-1', createdAt: Date.now() }),
    );
    const originalOpener = Object.getOwnPropertyDescriptor(window, 'opener');
    Object.defineProperty(window, 'opener', { value: {}, configurable: true });
    try {
      expect(isGuestHandoffAuthorizedInCurrentTab('guest-opener-1')).toBe(false);
    } finally {
      if (originalOpener) Object.defineProperty(window, 'opener', originalOpener);
      else Object.defineProperty(window, 'opener', { value: null, configurable: true });
    }
    expect(isGuestHandoffAuthorizedInCurrentTab('guest-opener-1')).toBe(true);
  });

  it('strips one-shot landing home handoff query parameters from the Studio URL while keeping unrelated params', () => {
    const cleaned = withoutSuperAgentPromptLink(
      'https://open-design.ai/studio/agent?new_session=1&auto_send=1&source=landing_home&home_handoff=id-1&mode=media&model=seedance-2.6&ratio=16:9&duration=10s&prompt=hello&utm_source=kol',
    );
    expect(cleaned).toBe('/studio/agent?utm_source=kol');
  });
});
