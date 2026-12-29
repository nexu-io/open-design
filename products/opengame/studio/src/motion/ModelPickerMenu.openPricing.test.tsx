// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PUBLIC_BASE_META_NAME, resetPublicBaseCache } from '../../../shared/public-base';
import { openModelPickerPricing } from './ModelPickerMenu';
import { configureTrackingV2, resetTrackingV2ForTests } from './trackingV2';
import { pickerPricingHref } from '../super-agent/pickerPricingHref';

const PUBLIC_BASE_META_ID = 'od-public-base-test';

function setMergedStudioPublicBase() {
  let meta = document.getElementById(PUBLIC_BASE_META_ID);
  if (!meta) {
    meta = document.createElement('meta');
    meta.id = PUBLIC_BASE_META_ID;
    meta.setAttribute('name', PUBLIC_BASE_META_NAME);
    document.head.appendChild(meta);
  }
  meta.setAttribute('content', '/studio');
  meta.setAttribute('data-origin', window.location.origin);
  meta.setAttribute('data-api', '/studio');
  meta.setAttribute('data-auth', '/studio');
  meta.setAttribute('data-assets', '/studio');
  resetPublicBaseCache();
}

function enableTrackingV2() {
  configureTrackingV2({
    protocol: 'v2',
    enabled: true,
    env: 'production',
    appVersion: 'test',
    appCommit: 'test',
  });
}

afterEach(() => {
  document.getElementById(PUBLIC_BASE_META_ID)?.remove();
  resetPublicBaseCache();
  resetTrackingV2ForTests();
  vi.restoreAllMocks();
});

describe('openModelPickerPricing', () => {
  it('routes fallback location.assign through publicUrl (/studio/auth/upgrade-handoff) when window.open returns null and maps cinema studio to motion', () => {
    setMergedStudioPublicBase();
    enableTrackingV2();
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    const assignSpy = vi.spyOn(window.location, 'assign').mockImplementation(() => {});

    openModelPickerPricing({
      entryId: '11111111-2222-4333-8444-555555555555',
      studioId: 'cinema',
      modality: 'video',
      recommendedPlan: 'plus',
      cloudWeb: true,
      account: {
        state: 'signed-in',
        authMode: 'oidc',
        appUserId: 'usr_video_lock',
        activeWorkspace: { externalWorkspaceId: 'ws_video_lock' },
      } as never,
    });

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(assignSpy).toHaveBeenCalledTimes(1);
    const assigned = new URL(String(assignSpy.mock.calls[0][0]), window.location.origin);
    expect(assigned.pathname).toBe('/studio/auth/upgrade-handoff');
    expect(assigned.searchParams.get('hook_id')).toBe('model_switcher_gate');
    expect(assigned.searchParams.get('studio')).toBe('motion');
    expect(assigned.searchParams.get('work_type')).toBe('motion');
    expect(assigned.searchParams.get('plan')).toBe('plus');
  });

  it('preserves model_switcher_gate attribution on mixed-plan pickerPricingHref under Tracking v2', () => {
    enableTrackingV2();
    const href = pickerPricingHref({
      locale: 'en',
      source: 'opengame_header_pricing',
      hookId: 'model_picker_upgrade',
      entryId: '22222222-2222-4333-8444-555555555555',
      studioId: 'game',
      account: {
        state: 'signed-in',
        authMode: 'oidc',
        appUserId: 'usr_game_lock',
        activeWorkspace: { externalWorkspaceId: 'ws_game_lock' },
      },
      cloudWeb: true,
      persistAuthContext: false,
    });
    const url = new URL(href, window.location.origin);
    expect(url.searchParams.get('od_entry_source')).toBe('model_picker_upgrade');
    expect(url.searchParams.get('hook_id')).toBe('model_switcher_gate');
    expect(url.searchParams.get('studio')).toBe('game');
  });
});
