// Two-host acceptance for the merged-site draft carry, in real Chromium against the real built Studio.
//
// Start a local cloud backend that serves `studio/build` with the merged-site switch on, for example:
//   APP_PUBLIC_ORIGIN=http://old.localhost:4191 APP_MERGED_SITE_ORIGIN=http://new.localhost:4192 TRUST_PROXY_HOPS=1 \
//   APP_COMMIT=e2e0001 AUTH_MODE=dev PORT=4190 node --experimental-strip-types src/entrypoints/api.ts
// then run with the same local test database and dev configuration as the backend:
//   node studio/tests/e2e/draft-carry-two-hosts.mjs [--backend http://127.0.0.1:4190] [--out <screenshot dir>]
//
// The script starts two local hosts in front of that backend:
// - old.localhost:4191 passes every request through, except `/auth/legacy-handoff`, which serves the
//   production handoff page with the draft collector, then a same-tab
//   jump to the merged host's complete URL with `#og_carry`.
// - new.localhost:4192 plays the merged host gateway: it strips the `/studio` page, API, auth and asset prefixes and
//   sets `x-od-public-origin`, so the backend injects the `od-public-base` meta. The `start` and `complete` handoff
//   routes are stand-ins for the A path (302s without session work); the browser keeps the fragment across the 302.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { DRAFT_CARRY_COLLECTOR_SOURCE } from '../../../shared/draft-carry.ts';
import { arg, OLD_ORIGIN, NEW_ORIGIN, AUTH_PREFIX, startHosts, stopHosts, storageProbe, until } from './handoff-hosts.mjs';

const OUT = arg('--out', join(tmpdir(), 'draft-carry-e2e'));
mkdirSync(OUT, { recursive: true });

const PENDING = 'openmotion.auth.pending-draft.v1';
const GUEST = 'om:sa-guest-send-draft';
const STUDIO = 'openmotion.studio.drafts.v1';
const HOME = 'motion.home.draft.v1';
const CONVERSATION = 'motion.conversation.draft.v1:3f0c9a52-7b1e-4c55-9d1a-2a6e8f3b4c10';
const CARRIED = [PENDING, GUEST, STUDIO, HOME, CONVERSATION];

function base64url(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

/** A fixed inspector panel naming the storage key a screenshot proves, drawn over the real page. */
async function screenshotWithInspector(page, file, title, lines) {
  await page.evaluate(({ title, lines }) => {
    document.getElementById('e2e-carry-inspector')?.remove();
    const panel = document.createElement('pre');
    panel.id = 'e2e-carry-inspector';
    panel.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483647;max-width:560px;margin:0;padding:10px 12px;'
      + 'font:12px/1.45 ui-monospace,monospace;white-space:pre-wrap;word-break:break-all;background:#fff;color:#111;border:2px solid #e11d48;border-radius:8px';
    panel.textContent = [`[e2e inspector] ${location.origin}${location.pathname}${location.search}${location.hash}`, title, ...lines].join('\n');
    document.body.appendChild(panel);
  }, { title, lines });
  await page.screenshot({ path: join(OUT, file) });
  await page.evaluate(() => document.getElementById('e2e-carry-inspector')?.remove());
}

const browser = await chromium.launch();
const failures = [];
try {
  await startHosts({ carryCollectorSource: DRAFT_CARRY_COLLECTOR_SOURCE, collectProducts: function empty() { return []; } });

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const storage = await storageProbe(context, page, CARRIED);

  // 1. Original host: fill drafts.
  await page.goto(`${OLD_ORIGIN}/agent`, { waitUntil: 'networkidle' });
  await page.getByText('Image', { exact: true }).first().click();
  await page.waitForURL(url => url.pathname !== '/agent');
  await page.waitForLoadState('networkidle');
  const imagePath = new URL(page.url()).pathname;
  const imagePrompt = 'Neon koi fish swimming through a rainy Tokyo alley, cinematic';
  const prompt = page.locator('textarea:visible').first();
  await prompt.click();
  await prompt.fill(imagePrompt);
  await until(async () => (await storage.read(OLD_ORIGIN))[STUDIO]?.includes('Neon koi'), 'Image composer saves its draft');
  await screenshotWithInspector(page, '01-old-host-image-draft.png', `typed in the Image composer -> ${STUDIO}`, [(await storage.read(OLD_ORIGIN))[STUDIO]]);

  // Guest-only and unmounted surfaces are written exactly as their owners write them (dev auth is always signed in).
  const now = Date.now();
  await storage.write(OLD_ORIGIN, false, GUEST, JSON.stringify({ text: 'Make a cozy pixel-art farming game with a talking cat', example: false, gameTemplate: null, modeId: null, returnTo: '/agent', savedAt: now }));
  await storage.write(OLD_ORIGIN, false, PENDING, JSON.stringify({ returnTo: '/agent', action: 'create_brief', idempotencyKey: 'e2e-idem-1', instruction: 'Product launch film for a ceramic mug', homeDraftSnapshot: 'A 30-second teaser for a ceramic mug', savedAt: now }));
  await storage.write(OLD_ORIGIN, true, HOME, 'A 30-second teaser for a ceramic mug');
  await storage.write(OLD_ORIGIN, true, CONVERSATION, 'Slow the intro down and add warm captions');
  const before = await storage.read(OLD_ORIGIN);
  for (const key of CARRIED) assert.ok(before[key], `original host has ${key}`);
  await screenshotWithInspector(page, '02-old-host-all-drafts.png', 'original host storage before the handoff', CARRIED.map(key => `${key} = ${before[key].slice(0, 140)}`));

  // 2. The tab opens the merged host and its silent sign-in misses. Before the full-page jump to `start`, the fallback
  //    (`startSilentSignInPageFallback` in odSilentSignIn.ts) calls `expectDraftCarry()`; local dev auth is always
  //    signed in, so the e2e writes the same marker into this tab's sessionStorage instead.
  await page.goto(`${NEW_ORIGIN}/studio/agent`, { waitUntil: 'networkidle' });
  await storage.write(NEW_ORIGIN, false, 'og:draft-carry-expected', String(Date.now()));
  await page.goto(`${NEW_ORIGIN}${AUTH_PREFIX}/auth/legacy-handoff/start?returnTo=${encodeURIComponent('/studio/agent')}`);
  await page.waitForURL(url => url.origin === NEW_ORIGIN && url.pathname === '/studio/agent');
  await page.waitForLoadState('networkidle');

  // 3. Merged host: drafts are back, the fragment is gone.
  const landed = new URL(page.url());
  assert.equal(landed.hash, '', 'og_carry fragment cleared');
  assert.ok(await page.locator('meta[name="od-public-base"]').count(), 'merged host document carries the public base');
  const after = await storage.read(NEW_ORIGIN);
  for (const key of [PENDING, STUDIO, HOME, CONVERSATION]) assert.ok(after[key], `merged host has ${key}`);
  assert.equal(after[HOME], before[HOME]);
  assert.equal(after[CONVERSATION], before[CONVERSATION]);
  assert.deepEqual(JSON.parse(after[STUDIO]), JSON.parse(before[STUDIO]));
  const pending = JSON.parse(after[PENDING]);
  assert.equal(pending.idempotencyKey, 'e2e-idem-1');
  assert.equal(pending.returnTo, '/agent');
  assert.equal(pending.savedAt, now);
  const recovered = await page.evaluate(() => document.body.innerText.includes('cozy pixel-art farming game')
    || [...document.querySelectorAll('textarea,[contenteditable=true]')].some(node => (node.value ?? node.textContent ?? '').includes('cozy pixel-art farming game')));
  assert.ok(recovered, 'Game Studio guest draft restored into the composer on the merged host');
  await screenshotWithInspector(page, '03-new-host-guest-send-draft.png', `${GUEST}: restored into the composer (consumed by ConversationStream)`, [`fragment after boot: "${landed.hash}"`]);
  await screenshotWithInspector(page, '04-new-host-pending-draft.png', `${PENDING} on the merged host`, [after[PENDING], 'readAuthPendingDraft/matchesAuthReturnPath: see unit test; returnTo is internal "/agent" and resolves against this origin']);
  await screenshotWithInspector(page, '05-new-host-home-and-conversation.png', 'plain-text drafts on the merged host (their composers are not mounted on these routes)', [`${HOME} = ${after[HOME]}`, `${CONVERSATION} = ${after[CONVERSATION]}`]);

  await page.goto(`${NEW_ORIGIN}/studio${imagePath}`, { waitUntil: 'networkidle' });
  const restoredPrompt = await page.locator('textarea:visible').first().inputValue();
  assert.equal(restoredPrompt, imagePrompt, 'Image composer prompt restored on the merged host');
  await screenshotWithInspector(page, '06-new-host-image-draft.png', `${STUDIO}: Image composer prompt restored`, [`prompt = ${restoredPrompt}`]);
  // 4. A crafted carry link in a tab that did not start a handoff is discarded.
  const crafted = base64url({ v: 1, drafts: { [HOME]: 'planted by a link' } });
  const craftedContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const craftedPage = await craftedContext.newPage();
  const craftedStorage = await storageProbe(craftedContext, craftedPage, CARRIED);
  await craftedPage.goto(`${NEW_ORIGIN}/studio/agent#og_carry=${crafted}`, { waitUntil: 'networkidle' });
  assert.equal(new URL(craftedPage.url()).hash, '', 'crafted fragment cleared');
  assert.equal((await craftedStorage.read(NEW_ORIGIN))[HOME], undefined, 'crafted carry not written');
  await screenshotWithInspector(craftedPage, '08-crafted-link-discarded.png', 'crafted #og_carry link without a started handoff: discarded and cleared', [`${HOME} = null`]);
  await craftedContext.close();

  // 5. Default off: the same fragment on a host without the public base meta is left alone.
  const offContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const off = await offContext.newPage();
  const offStorage = await storageProbe(offContext, off, CARRIED);
  const fragment = base64url({ v: 1, drafts: { [HOME]: 'default-off probe' } });
  await off.goto(`${OLD_ORIGIN}/agent#og_carry=${fragment}`, { waitUntil: 'networkidle' });
  assert.equal(await off.locator('meta[name="od-public-base"]').count(), 0);
  assert.equal(new URL(off.url()).hash, `#og_carry=${fragment}`, 'default off: fragment untouched');
  assert.equal((await offStorage.read(OLD_ORIGIN))[HOME], undefined, 'default off: nothing written');
  await screenshotWithInspector(off, '07-default-off-untouched.png', 'original host without the public base meta: fragment and storage untouched', [`${HOME} = null`]);
  await offContext.close();
  console.log(`PASS draft carry two-host e2e; screenshots in ${OUT}`);
} catch (error) {
  failures.push(error);
  console.error(error);
} finally {
  await browser.close();
  stopHosts();
}
process.exit(failures.length ? 1 : 0);
