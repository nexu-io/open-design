import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Page } from 'puppeteer-core';

const configSource = readFileSync(new URL('../../studio/src/motion/magi2LaunchModalConfig.ts', import.meta.url), 'utf8');
const cookieMatch = configSource.match(/export const MAGI2_MODAL_SEEN_COOKIE = '([^']+)';/);
assert(cookieMatch?.[1], 'Expected MAGI2_MODAL_SEEN_COOKIE constant in studio/src/motion/magi2LaunchModalConfig.ts');

export const MAGI2_MODAL_SEEN_COOKIE = cookieMatch[1];

/**
 * Suppress the time-boxed promotional launch modal so editor pointer tests stay deterministic
 * during active campaign windows.
 */
export async function suppressCampaignLaunchModal(page: Page, origin: string) {
  await page.setCookie({ name: MAGI2_MODAL_SEEN_COOKIE, value: '1', url: origin });
}

/** Fail fast with a clear error if the promotional modal is mounted over the editor under test. */
export async function assertCampaignLaunchModalAbsent(page: Page) {
  const open = await page.evaluate(() => Boolean(document.querySelector('[data-testid="magi2-launch-modal"]')));
  assert.equal(open, false, 'Expected the promotional launch modal to remain suppressed during editor E2E tests');
}
