import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { GameProjects } from '../game-projects.ts';
import { lintGameAds, readGameAdsManifest, validateGameAdsManifest } from '../shared/game-sdk/index.ts';

const TILE_MANIFEST = {
  placements: [
    { id: 'revive', kind: 'rewarded' as const, label: 'Watch ad to revive' },
    { id: 'refill_prop', kind: 'rewarded' as const, label: 'Watch ad to refill item' },
    { id: 'level_end', kind: 'interstitial' as const, label: 'Interstitial after stage', minIntervalSec: 90 },
  ],
};

test('validateGameAdsManifest accepts clean semantic placements and rejects channel IDs or credential keys', () => {
  const valid = validateGameAdsManifest(TILE_MANIFEST);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.value.placements.length, 3);
  }

  const leakedChannel = validateGameAdsManifest({
    placements: [],
    channels: { wechat: { units: { revive: 'adunit-123456' } } },
  });
  assert.equal(leakedChannel.ok, false);

  const leakedUnitId = validateGameAdsManifest({
    placements: [{ id: 'adunit-abcdef12', kind: 'rewarded', label: 'Revive' }],
  });
  assert.equal(leakedUnitId.ok, false);

  const leakedAppId = validateGameAdsManifest({
    placements: [{ id: 'revive', kind: 'rewarded', label: 'wx1234567890abcdef' }],
  });
  assert.equal(leakedAppId.ok, false);

  const leakedAdMob = validateGameAdsManifest({
    placements: [{ id: 'revive', kind: 'rewarded', label: 'ca-app-pub-1234567890123456' }],
  });
  assert.equal(leakedAdMob.ok, false);

  const badIntervalKind = validateGameAdsManifest({
    placements: [{ id: 'revive', kind: 'rewarded', label: 'Revive', minIntervalSec: 30 }],
  });
  assert.equal(badIntervalKind.ok, false);

  const dup = validateGameAdsManifest({
    placements: [
      { id: 'revive', kind: 'rewarded', label: 'A' },
      { id: 'revive', kind: 'rewarded', label: 'B' },
    ],
  });
  assert.equal(dup.ok, false);

  assert.equal(readGameAdsManifest({ ads: TILE_MANIFEST })?.placements.length, 3);
  assert.equal(readGameAdsManifest({ sdk: { version: 1, modules: ['ads'], ads: TILE_MANIFEST } })?.placements.length, 3);
});

test('AD001 flags direct platform ad SDK calls and external ad script tags', () => {
  const result = lintGameAds({
    manifest: TILE_MANIFEST,
    indexHtml: `<!doctype html><html><head>
      <script src="https://sad.adsgram.ai/js/sad.min.js"></script>
      <script src="https://libtl.com/sdk.js" data-zone="8812345"></script>
      <script src="https://www.youtube.com/game_api/v1"></script>
    </head><body></body></html>`,
    moduleSources: new Map([
      ['client.js', `
        const ad = wx.createRewardedVideoAd({ adUnitId: 'adunit-xxx' });
        const sudAd = sud.createRewardedVideoAd({ adUnitId: 'adunit-sud-1' });
        const ctrl = window.Adsgram.init({ blockId: '1234' });
        window.show_8812345();
        PokiSDK.rewardedBreak();
        CrazyGames.SDK.ad.requestAd('rewarded');
        ytgame.ads.requestRewardedAd('revive');
      `],
    ]),
  });

  const ad001 = result.diagnostics.filter((d) => d.code === 'AD001');
  assert.equal(result.passed, false);
  assert.equal(ad001.length, 10);
  assert.ok(ad001.every((d) => d.severity === 'error' && d.fix.includes('OpenDesignGameSDK')));
});

test('AD002 rejects unguarded rewarded calls across OpenDesignGameSDK and legacy aliases, accepting res.rewarded checks', () => {
  const bad = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['bad.js', `
        async function bad1() {
          await window.OpenDesignGameSDK.ads.showRewarded('revive');
          revivePlayer();
        }
        async function bad2() {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (res.ok) revivePlayer();
        }
        function bad3() {
          window.GameBridge.ads.showRewarded('revive').then(() => revivePlayer());
        }
        async function bad4() {
          const { ok } = await window.OpenGameSDK.ads.showRewarded('revive');
          if (ok) revivePlayer();
        }
        async function bad5() {
          const res = await window.OpenGamePlaygama.ads.showRewarded('revive');
          console.log(res.rewarded);
          revivePlayer();
        }
        async function bad6() {
          console.log((await window.OpenDesignGameSDK.ads.showRewarded('revive')).rewarded);
          revivePlayer();
        }
      `],
    ]),
  });
  const badFindings = bad.diagnostics.filter((d) => d.code === 'AD002');
  assert.equal(badFindings.length, 6);
  assert.ok(badFindings[0].fix.includes('OpenDesignGameSDK'));

  const good = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['good.js', `
        window.OpenDesignGameSDK.lifecycle.ready();
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        window.OpenDesignGameSDK.platform.onAudioChange(() => {});
        window.OpenDesignGameSDK.platform.onPauseChange(() => {});
        async function good1() {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive', { onPause, onResume });
          if (res.rewarded === true) revivePlayer();
        }
        async function good2() {
          if ((await window.GameBridge.ads.showRewarded('refill_prop')).rewarded) grantProp();
        }
        async function good3() {
          const { rewarded } = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (rewarded) revivePlayer();
        }
        function good4() {
          window.OpenGameSDK.ads.showRewarded('revive').then((r) => {
            if (r?.rewarded) revivePlayer();
          });
        }
        function helper(id) {
          return window.OpenDesignGameSDK.ads.showRewarded(id);
        }
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
    ]),
  });
  assert.equal(good.passed, true);
  assert.equal(good.diagnostics.length, 0);
});

test('AD003 rejects undeclared placements and kind mismatches against game.json', () => {
  const result = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['client.js', `
        async function play() {
          const r1 = await window.OpenDesignGameSDK.ads.showRewarded('unknown_slot');
          if (r1.rewarded) {}
          const r2 = await window.GameBridge.ads.showRewarded('level_end');
          if (r2.rewarded) {}
        }
      `],
    ]),
  });
  const ad003 = result.diagnostics.filter((d) => d.code === 'AD003');
  assert.equal(result.passed, false);
  assert.equal(ad003.length, 2);
  assert.match(ad003[0].message, /unknown_slot/);
  assert.match(ad003[1].message, /level_end.*interstitial.*rewarded/i);
});

test('AD004 warns in default mode and fails in portal mode when lifecycle hooks are missing or unpaired', () => {
  const defaultRes = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['client.js', `
        async function onRevive() {
          window.OpenDesignGameSDK.lifecycle.gameplayStart();
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (res.rewarded) revive();
        }
      `],
    ]),
  });
  assert.equal(defaultRes.passed, true);
  const defaultAd004 = defaultRes.diagnostics.find((d) => d.code === 'AD004');
  assert.ok(defaultAd004);
  assert.equal(defaultAd004.severity, 'warning');
  assert.match(defaultAd004.message, /gameplayStop/);

  const portalRes = lintGameAds({
    manifest: TILE_MANIFEST,
    target: 'portal',
    moduleSources: new Map([
      ['client.js', `
        async function onRevive() {
          window.GameBridge.lifecycle.gameplayStart();
          const res = await window.GameBridge.ads.showRewarded('revive');
          if (res.rewarded) revive();
        }
      `],
    ]),
  });
  assert.equal(portalRes.passed, false);
  const portalAd004 = portalRes.diagnostics.find((d) => d.code === 'AD004');
  assert.ok(portalAd004);
  assert.equal(portalAd004.severity, 'error');
  assert.match(portalAd004.message, /ready/);
  assert.match(portalAd004.message, /gameplayStop/);
});

test('GameProjects updateMeta validates ads.placements, validate runs AD001-AD004, and remix isolates publish/ads-config.json', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-sdk-lint-'));
  try {
    const games = new GameProjects(workspace);
    const created = await games.create({
      prompt: 'Simple casual puzzle game',
      multiplayer: false,
      orientation: 'portrait',
    });
    const id = created.game.id;

    // 1. updateMeta rejects leaked adUnitId in game.json.
    await assert.rejects(
      () => games.updateMeta(id, {
        ads: { placements: [{ id: 'adunit-bad', kind: 'rewarded', label: 'Bad' }] },
      }),
      /Invalid metadata ads/,
    );

    // 2. updateMeta accepts clean semantic placements.
    const updated = await games.updateMeta(id, { ads: TILE_MANIFEST });
    assert.deepEqual(updated.ads, TILE_MANIFEST);

    // 3. Write game files with AD002 bug -> validate() fails with AD002 diagnostic.
    await games.write(id, [
      {
        path: 'index.html',
        content: '<!doctype html><html><head><title>Puzzle</title></head><body><script type="module" src="client.js"></script></body></html>',
      },
      {
        path: 'client.js',
        content: `
          export async function tryRevive() {
            await window.OpenDesignGameSDK.ads.showRewarded('revive');
            return true;
          }
        `,
      },
    ]);
    const badValidation = await games.validate(id);
    assert.equal(badValidation.passed, false);
    assert.ok(badValidation.diagnostics.some((d) => d.message.includes('[AD002]')));

    // 4. Fix AD002 and pair lifecycle -> validate() passes cleanly.
    await games.write(id, [
      {
        path: 'client.js',
        content: `
          window.OpenDesignGameSDK.lifecycle.ready();
          window.OpenDesignGameSDK.lifecycle.gameplayStart();
          export async function tryRevive() {
            const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
            if (res.rewarded === true) return true;
            return false;
          }
          window.OpenDesignGameSDK.lifecycle.gameplayStop();
        `,
      },
    ]);
    const goodValidation = await games.validate(id);
    assert.equal(goodValidation.passed, true);
    assert.equal(goodValidation.warnings.some((w) => w.includes('[AD004]')), false);

    // 5. Place private publish/ads-config.json in original game -> remix keeps ads.placements and excludes publish/.
    const located = await games.locate(id);
    await mkdir(path.join(located.dir, 'publish'), { recursive: true });
    await writeFile(
      path.join(located.dir, 'publish', 'ads-config.json'),
      JSON.stringify({ channels: { wechat: { enabled: true, units: { revive: 'adunit-secret-1' } } } }),
    );
    const remixed = await games.remix(id);
    assert.deepEqual(remixed.game.ads, TILE_MANIFEST);
    const remixedLocated = await games.locate(remixed.game.id);
    await assert.rejects(
      () => games.read(remixed.game.id, 'publish/ads-config.json'),
    );
    const remixedEntries = await readdir(remixedLocated.dir);
    assert.equal(remixedEntries.includes('publish'), false);

    // 6. publish() succeeds cleanly on validated game with ads.
    const published = await games.publish(id);
    assert.equal(published.game.status, 'published');
    assert.deepEqual(published.game.ads, TILE_MANIFEST);

    // 7. Inline <script> inside index.html reports exact 1-based line numbers in validate().
    await games.write(id, [
      {
        path: 'index.html',
        content: [
          '<!doctype html>',
          '<html>',
          '<head><title>Inline</title></head>',
          '<body>',
          '  <!-- <script src="https://sad.adsgram.ai/js/sad.min.js"></script> -->',
          '  <script>',
          '    async function run() {',
          '      await window.OpenDesignGameSDK.ads.showRewarded("revive");',
          '    }',
          '  </script>',
          '</body>',
          '</html>',
        ].join('\n'),
      },
    ]);
    const inlineValidation = await games.validate(id);
    assert.equal(inlineValidation.passed, false);
    assert.equal(inlineValidation.diagnostics.some((d) => d.message.includes('[AD001]')), false, 'HTML comments must not trigger AD001');
    const inlineAd002 = inlineValidation.diagnostics.find((d) => d.message.includes('[AD002]')) as
      | { path: string; line?: number }
      | undefined;
    assert.ok(inlineAd002);
    assert.equal(inlineAd002.path, 'index.html');
    assert.equal(inlineAd002.line, 8);

    // 8. Hand-corrupted game.json ads manifest must fail validate() with AD003.
    const metaPath = path.join(located.dir, 'game.json');
    const rawMeta = JSON.parse(await readFile(metaPath, 'utf8'));
    rawMeta.ads = {
      placements: [{ id: 'adunit-leaked', kind: 'rewarded', label: 'Leaked' }],
      channels: { wechat: { appId: 'wx1234567890abcdef' } },
    };
    await writeFile(metaPath, JSON.stringify(rawMeta, null, 2));
    const corruptedValidation = await games.validate(id);
    assert.equal(corruptedValidation.passed, false);
    assert.ok(corruptedValidation.diagnostics.some((d) => d.path === 'game.json' && d.message.includes('[AD003]')));
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('lintGameAds resolves local aliases, handles try/catch & nullish AD002 patterns, and catches unquoted/subdomain AD001 scripts', () => {
  const skillCanonical = lintGameAds({
    manifest: TILE_MANIFEST,
    target: 'portal',
    moduleSources: new Map([
      ['client.js', `
        const ads = window.OpenDesignGameSDK?.ads;
        const lifecycle = window.OpenDesignGameSDK?.lifecycle;
        const platform = window.OpenDesignGameSDK?.platform;
        platform?.onAudioChange?.(() => {});
        platform?.onPauseChange?.(() => {});
        lifecycle?.ready();
        lifecycle?.gameplayStart();
        async function requestRevive() {
          const res = await ads.showRewarded('revive', { onPause, onResume });
          if (res.rewarded === true) grantRevive();
        }
        async function tryCatchPattern() {
          let res;
          try {
            res = await ads.showRewarded('refill_prop');
          } catch {
            return;
          }
          if (res?.rewarded === true) grantProp();
        }
        async function nullishAndDestructured() {
          const { rewarded } = (await ads?.showRewarded('revive')) ?? {};
          if (rewarded) grantRevive();
          let r2 = false;
          ({ rewarded: r2 } = await ads.showRewarded('revive'));
          if (r2) grantRevive();
        }
        lifecycle?.gameplayStop();
      `],
    ]),
  });
  assert.equal(skillCanonical.passed, true, JSON.stringify(skillCanonical.diagnostics));
  assert.equal(skillCanonical.diagnostics.length, 0);
  assert.equal(skillCanonical.stats.rewardedCalls, 4);
  assert.equal(skillCanonical.stats.hasReady, true);
  assert.equal(skillCanonical.stats.hasGameplayStart, true);
  assert.equal(skillCanonical.stats.hasGameplayStop, true);

  const aliasedBad = lintGameAds({
    manifest: TILE_MANIFEST,
    indexHtml: `<!doctype html><html><head>
      <script src=https://sad.adsgram.ai/js/sad.min.js></script>
      <script src="https://cdn.adsgram.ai/sad.min.js"></script>
      <script src="https://an.yandex.ru/system/context.js"></script>
    </head><body></body></html>`,
    moduleSources: new Map([
      ['bad.js', `
        const { ads } = window.GameBridge ?? {};
        const p = window.PokiSDK;
        async function broken() {
          p.rewardedBreak();
          await ads.showRewarded('undeclared_slot');
        }
      `],
    ]),
  });
  assert.equal(aliasedBad.passed, false);
  assert.equal(aliasedBad.diagnostics.filter((d) => d.code === 'AD001').length, 4);
  assert.equal(aliasedBad.diagnostics.filter((d) => d.code === 'AD002').length, 1);
  assert.equal(aliasedBad.diagnostics.filter((d) => d.code === 'AD003').length, 1);
});

test('AD001 catches Playgama CDN script and direct bridge.advertisement calls; AD002 rejects negated non-exiting branches', () => {
  const playgamaDirect = lintGameAds({
    manifest: TILE_MANIFEST,
    indexHtml: '<!doctype html><html><head><script src="https://bridge.playgama.com/v2/stable/playgama-bridge.js"></script></head><body></body></html>',
    moduleSources: new Map([
      ['client.js', `
        const adv = window.bridge.advertisement;
        adv.showRewarded('revive');
        window.bridge.advertisement.showInterstitial('level_end');
      `],
    ]),
  });
  assert.equal(playgamaDirect.passed, false);
  assert.equal(playgamaDirect.diagnostics.filter((d) => d.code === 'AD001').length, 3);

  const negatedBad = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['bad.js', `
        async function grantOnFail1() {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (!res.rewarded) revivePlayer();
        }
        async function grantOnFail2() {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (res.rewarded === false) revivePlayer();
        }
        async function grantOnFail3() {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          !res.rewarded && revivePlayer();
        }
      `],
    ]),
  });
  assert.equal(negatedBad.passed, false);
  assert.equal(negatedBad.diagnostics.filter((d) => d.code === 'AD002').length, 3);

  const negatedGuards = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['good.js', `
        window.OpenDesignGameSDK.lifecycle.ready();
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        async function earlyReturnGuard() {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (!res.rewarded) return;
          revivePlayer();
        }
        async function ifElseGuard() {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (res.rewarded !== true) {
            showSkippedToast();
          } else {
            revivePlayer();
          }
        }
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
    ]),
  });
  assert.equal(negatedGuards.passed, true, JSON.stringify(negatedGuards.diagnostics));

  // data-src is not a loaded script tag; partial conditional exit inside !res.rewarded must fail AD002
  const dataSrcOk = lintGameAds({
    indexHtml: '<!doctype html><html><head><script data-src="https://bridge.playgama.com/v2/stable/playgama-bridge.js"></script></head><body></body></html>',
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['main.js', `
        window.OpenDesignGameSDK.lifecycle.ready();
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        async function skipDebugBranch(debug) {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (!res.rewarded) { if (debug) return; else throw new Error('skip'); }
          revivePlayer();
        }
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
    ]),
  });
  assert.equal(dataSrcOk.passed, true, JSON.stringify(dataSrcOk.diagnostics));

  const partialGuardFail = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['partial.js', `
        async function leakRewardOnNonDebug(debug) {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (!res.rewarded) { if (debug) return; }
          revivePlayer();
        }
      `],
    ]),
  });
  assert.equal(partialGuardFail.passed, false);
  assert.equal(partialGuardFail.diagnostics.filter((d) => d.code === 'AD002').length, 1);

  const innerBreakFail = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['labeled-fail.js', `
        async function leakThroughInnerLabel() {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (!res.rewarded) { guard: { break guard; } }
          revivePlayer();
        }
      `],
    ]),
  });
  assert.equal(innerBreakFail.passed, false);
  assert.equal(innerBreakFail.diagnostics.filter((d) => d.code === 'AD002').length, 1);

  const outerBreakPass = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['labeled-ok.js', `
        window.OpenDesignGameSDK.lifecycle.ready();
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        async function breakOuterLoopOnDismiss() {
          outer: while (true) {
            const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
            if (!res.rewarded) break outer;
            revivePlayer();
            break;
          }
        }
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
    ]),
  });
  assert.equal(outerBreakPass.passed, true, JSON.stringify(outerBreakPass.diagnostics));

  const reachableInnerBreakFail = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['reachable-break-fail.js', `
        async function leakThroughConditionalBreak(skip) {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (!res.rewarded) { guard: { if (skip) break guard; return; } }
          revivePlayer();
        }
      `],
    ]),
  });
  assert.equal(reachableInnerBreakFail.passed, false);
  assert.equal(reachableInnerBreakFail.diagnostics.filter((d) => d.code === 'AD002').length, 1);

  const labeledReturnPass = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['labeled-return-ok.js', `
        window.OpenDesignGameSDK.lifecycle.ready();
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        async function labeledAlwaysReturn() {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (!res.rewarded) { guard: { return; } }
          revivePlayer();
        }
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
    ]),
  });
  assert.equal(labeledReturnPass.passed, true, JSON.stringify(labeledReturnPass.diagnostics));

  const whileLabeledBreakFail = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['while-labeled-break.js', `
        window.OpenDesignGameSDK.lifecycle.ready();
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        async function whileLabeledBreakGuard(cond) {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (!res.rewarded) {
            guard: {
              while (cond) {
                break guard;
              }
              return;
            }
          }
          revivePlayer();
        }
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
    ]),
  });
  assert.equal(whileLabeledBreakFail.passed, false);
  assert.equal(whileLabeledBreakFail.diagnostics.filter((d) => d.code === 'AD002').length, 1);

  const tryFinallyOverridesBreakPass = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['finally-return.js', `
        window.OpenDesignGameSDK.lifecycle.ready();
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        async function finallyReturnOverridesBreak() {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (!res.rewarded) {
            guard: {
              try {
                break guard;
              } finally {
                return;
              }
            }
          }
          revivePlayer();
        }
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
    ]),
  });
  assert.equal(tryFinallyOverridesBreakPass.passed, true, JSON.stringify(tryFinallyOverridesBreakPass.diagnostics));
});

test('AD001 ignores third-party <script src> literals inside inline JS strings', () => {
  const result = lintGameAds({
    manifest: TILE_MANIFEST,
    indexHtml: `<!doctype html>
      <html>
        <head>
          <script>
            const tpl = '<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js">';
            window.OpenDesignGameSDK.lifecycle.ready();
          </script>
        </head>
        <body></body>
      </html>`,
    moduleSources: new Map([
      ['main.js', `
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
    ]),
  });
  assert.equal(result.diagnostics.filter((d) => d.code === 'AD001').length, 0);
});

test('AD002 accepts Boolean() wrappers and promise/await aliases while rejecting unguarded aliases', () => {
  const guarded = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['boolean-wrap.js', `
        window.OpenDesignGameSDK.lifecycle.ready();
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        async function booleanWrap() {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          if (Boolean(res.rewarded)) revivePlayer();
        }
        async function booleanAlias() {
          const res = await window.GameBridge.ads.showRewarded('refill_prop');
          const earned = Boolean(res.rewarded);
          if (earned) refillProp();
        }
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
      ['promise-alias.js', `
        window.OpenDesignGameSDK.lifecycle.ready();
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        async function awaitAlias() {
          const pending = window.OpenDesignGameSDK.ads.showRewarded('revive');
          const res = await pending;
          if (res.rewarded) revivePlayer();
        }
        async function assignedAlias() {
          let pending;
          pending = window.OpenGameSDK.ads.showRewarded('refill_prop');
          let res;
          res = await pending;
          if (Boolean(res.rewarded)) refillProp();
        }
        async function awaitedMember() {
          const pending = window.OpenDesignGamePlaygama.ads.showRewarded('revive');
          if ((await pending).rewarded) revivePlayer();
        }
        function thenAlias() {
          const pending = window.OpenDesignGameSDK.ads.showRewarded('revive');
          pending.then(function (r) {
            if (r.rewarded) revivePlayer();
          });
        }
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
    ]),
  });
  assert.equal(guarded.diagnostics.filter((d) => d.code === 'AD002').length, 0, JSON.stringify(guarded.diagnostics));

  const unguarded = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['boolean-read-only.js', `
        window.OpenDesignGameSDK.lifecycle.ready();
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        async function booleanReadOnly() {
          const res = await window.OpenDesignGameSDK.ads.showRewarded('revive');
          console.log(Boolean(res.rewarded));
          revivePlayer();
        }
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
      ['promise-alias-unguarded.js', `
        window.OpenDesignGameSDK.lifecycle.ready();
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        async function awaitAliasUnguarded() {
          const pending = window.GameBridge.ads.showRewarded('revive');
          const res = await pending;
          revivePlayer();
        }
        function thenAliasUnguarded() {
          const pending = window.OpenGameSDK.ads.showRewarded('refill_prop');
          pending.then(function () { refillProp(); });
        }
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
    ]),
  });
  const unguardedFindings = unguarded.diagnostics.filter((d) => d.code === 'AD002');
  assert.equal(unguardedFindings.length, 3, JSON.stringify(unguarded.diagnostics));
});

test('SDK001 warns on bare localStorage in regular games while allowing OpenDesignGameSDK.storage fallback patterns and playableAd', async () => {
  const bare = lintGameAds({
    moduleSources: new Map([
      ['client.js', `
        const saved = localStorage.getItem('best');
        window.localStorage.setItem('best', String(Number(saved || 0) + 1));
      `],
      ['shop.js', `
        const ls = globalThis.localStorage;
        ls.removeItem('cart');
      `],
      ['reset.js', `
        const { clear } = window.localStorage;
        clear();
      `],
    ]),
  });
  assert.equal(bare.passed, true, 'SDK001 must remain a non-blocking warning');
  const sdk001 = bare.diagnostics.filter((d) => d.code === 'SDK001');
  assert.equal(sdk001.length, 3);
  assert.ok(sdk001.every((d) => d.severity === 'warning'));
  assert.deepEqual(sdk001.map((d) => d.path).sort(), ['client.js', 'reset.js', 'shop.js']);

  // Canonical game-sdk.md fallback pattern via zero-arg getSdk() helper must NOT false-positive.
  const canonicalFallback = lintGameAds({
    moduleSources: new Map([
      ['save.js', `
        const getSdk = () => window.OpenDesignGameSDK;
        export async function loadSave(key, fallback) {
          const storage = getSdk()?.storage;
          if (storage?.getJson) return storage.getJson(key, fallback);
          try {
            const raw = window.localStorage?.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
          } catch (_) {
            return fallback;
          }
        }
        export async function writeSave(key, value) {
          const storage = getSdk()?.storage;
          if (storage?.setJson) return storage.setJson(key, value);
          try {
            window.localStorage?.setItem(key, JSON.stringify(value));
          } catch (_) {}
        }
      `],
      ['destructured.js', `
        const { storage } = window.OpenGameSDK ?? {};
        export async function readKey(k) {
          if (storage?.get) return storage.get(k);
          return localStorage.getItem(k);
        }
      `],
    ]),
  });
  assert.equal(canonicalFallback.diagnostics.filter((d) => d.code === 'SDK001').length, 0);

  // Dead SDK reference without .storage does NOT suppress SDK001.
  const deadRef = lintGameAds({
    moduleSources: new Map([
      ['client.js', `
        const sdk = window.OpenDesignGameSDK;
        sdk?.lifecycle?.ready?.();
        localStorage.setItem('best', '10');
      `],
    ]),
  });
  assert.equal(deadRef.diagnostics.filter((d) => d.code === 'SDK001').length, 1);

  // playableAd manifests skip SDK001 (playable-ad compliance handles storage separately).
  const playable = lintGameAds({
    manifest: { playableAd: true },
    moduleSources: new Map([['client.js', `localStorage.getItem('x');`]]),
  });
  assert.equal(playable.diagnostics.filter((d) => d.code === 'SDK001').length, 0);

  // Starter arcade-2d/client.js emits zero lint diagnostics.
  const starterSource = await readFile(
    path.resolve(import.meta.dirname, '..', 'templates', 'game-kits', 'arcade-2d', 'client.js'),
    'utf8',
  );
  const starterAudit = lintGameAds({
    moduleSources: new Map([['client.js', starterSource]]),
  });
  assert.equal(starterAudit.passed, true);
  assert.deepEqual(starterAudit.diagnostics, []);
});

test('SDK002 warns when OpenDesignGameSDK.ads is called without platform audio/pause listeners', () => {
  const missingHooks = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['client.js', `
        window.OpenDesignGameSDK.lifecycle.ready();
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        async function end() {
          await window.OpenDesignGameSDK.ads.showInterstitial('level_end');
        }
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
    ]),
  });
  assert.equal(missingHooks.passed, true, 'SDK002 must remain a non-blocking warning');
  const sdk002 = missingHooks.diagnostics.filter((d) => d.code === 'SDK002');
  assert.equal(sdk002.length, 1);
  assert.equal(sdk002[0].severity, 'warning');
  assert.match(sdk002[0].fix, /onAudioChange/);
  assert.match(sdk002[0].fix, /onPauseChange/);
  assert.match(sdk002[0].fix, /new Audio\(\)/);

  // Subscribing via zero-arg getSdk() helper satisfies SDK002.
  const viaGetter = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['client.js', `
        const getSdk = () => window.OpenDesignGameSDK;
        getSdk()?.platform?.onAudioChange?.(() => {});
        getSdk()?.lifecycle?.ready?.();
        getSdk()?.lifecycle?.gameplayStart?.();
        export async function end() {
          await getSdk()?.ads?.showInterstitial('level_end');
        }
        getSdk()?.lifecycle?.gameplayStop?.();
      `],
    ]),
  });
  assert.equal(viaGetter.diagnostics.filter((d) => d.code === 'SDK002').length, 0);

  // No ad calls -> no SDK002 warning even if placements exist in manifest.
  const noCalls = lintGameAds({
    manifest: TILE_MANIFEST,
    moduleSources: new Map([
      ['client.js', `
        window.OpenDesignGameSDK.lifecycle.ready();
        window.OpenDesignGameSDK.lifecycle.gameplayStart();
        window.OpenDesignGameSDK.lifecycle.gameplayStop();
      `],
    ]),
  });
  assert.equal(noCalls.diagnostics.filter((d) => d.code === 'SDK002').length, 0);
});
