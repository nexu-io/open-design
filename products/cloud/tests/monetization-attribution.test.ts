import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { designProjectsFor } from '../design-projects.ts';
import { GameProjects } from '../game-projects.ts';
import {
  AccountRequestError,
  MCP_BALANCE_LOW_UPGRADE_URL,
  MCP_PLAN_UPGRADE_URL,
  OpenDesignAccount,
  accountTerminalTaskMessage,
  type SignInRecord,
} from '../gateway/account.ts';
import { accountPaths } from '../gateway/account-paths.ts';
import { resetBalanceLowRecords } from '../gateway/media-use.ts';
import { gatewayFor } from '../gateway/service.ts';
import { pluginRoot } from '../hyperframes.ts';
import { dispatchKernelTool } from '../kernel-dispatcher.ts';
import { rpc } from '../mcp.ts';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import { Phase1Service } from '../phase1.ts';
import {
  buildPlacementId,
  cleanBillingUrl,
  decodeMonetizationShortlink,
  directAttributedBillingUrl,
  encodeMonetizationShortlink,
  PRODUCT_ID,
} from '../shared/product-identity.ts';
import { saveTrackingPreference } from '../shared/tracking.ts';
import { createTracker, deviceContext, type PendingEvent, validProperties } from '../tracking/core.ts';
import { omEvents } from '../tracking/events.ts';
import { previewTrackingContext } from '../tracking/host.ts';
import { createPosthogSender, posthogCommonProperties } from '../tracking/node.ts';
import { fixture, pollUntil } from './fixtures.ts';
import { transport } from './http.ts';

const accountFixtureBinary = path.resolve(import.meta.dirname, 'fixtures/account-cli.mjs');

function coreTracker(send: (batch: PendingEvent[]) => Promise<'accepted'>) {
  return createTracker({ registry: omEvents, entrypoint: 'mcp', enabled: true, flushIntervalMs: 0, send });
}

async function withTelemetryEnvUnlocked<T>(fn: () => Promise<T>): Promise<T> {
  const prevTelemetry = process.env.APP_TELEMETRY;
  const prevDnt = process.env.DO_NOT_TRACK;
  delete process.env.APP_TELEMETRY;
  delete process.env.DO_NOT_TRACK;
  try {
    return await fn();
  } finally {
    if (prevTelemetry === undefined) delete process.env.APP_TELEMETRY;
    else process.env.APP_TELEMETRY = prevTelemetry;
    if (prevDnt === undefined) delete process.env.DO_NOT_TRACK;
    else process.env.DO_NOT_TRACK = prevDnt;
  }
}

test('buildPlacementId sanitizes segments, collapses underscores, enforces length caps, and applies defaults', () => {
  assert.equal(buildPlacementId(), 'unknown__unknown__unknown__all');
  assert.equal(buildPlacementId('', null, undefined, ''), 'unknown__unknown__unknown__all');
  assert.equal(
    buildPlacementId('MCP_HTTP', 'Claude Code!!', '  Design--Studio  ', 'VIDEO'),
    'mcp_http__claude_code__design--studio__video',
  );
  assert.equal(buildPlacementId('a___b', '---cursor---', 'game///v2', 'Audio'), 'a_b__cursor__game_v2__audio');
  const longSeg = 'a'.repeat(50);
  const capped = buildPlacementId(longSeg, longSeg, longSeg, longSeg);
  assert.ok(capped.length <= 128);
  const parts = capped.split('__');
  assert.equal(parts.length, 4);
  for (const part of parts) assert.ok(part.length <= 31, part);
});

test('buildPlacementId appends 5th/6th context segments, collapses double underscores, and never drops tpl_/hub_/skl_ under the 128-char cap', () => {
  assert.equal(
    buildPlacementId('gui', 'studio', 'game', 'all', { gameId: 'gold__miner', subGate: 'hero__cta' }),
    'gui__studio__game__all__tpl_gold_miner__hero_cta',
  );
  assert.equal(
    buildPlacementId('gui', 'studio', 'model_hub', 'video', { hubId: 'fable__5_2', subGate: 'hero' }),
    'gui__studio__model_hub__video__hub_fable_5_2__hero',
  );
  assert.equal(
    buildPlacementId('mcp_http', 'claude_code', 'motion', 'image', { skillId: 'kinetic__type' }),
    'mcp_http__claude_code__motion__image__skl_kinetic_type',
  );
  // A subGate without any template/game/hub/skill context must stay 4-segment and never occupy the 5th slot.
  assert.equal(
    buildPlacementId('gui', 'studio', 'game', 'all', { subGate: 'failure_topup' }),
    'gui__studio__game__all',
  );

  // Prefix segments are compressed before the 5th context segment when the combined length would exceed 128 chars.
  const longChannel = 'very_long_channel_segment_name';
  const longSurface = 'very_long_surface_host_segment';
  const longStudio = 'very_long_studio_segment_name';
  const tplId = 'template-alpha-1234567890-beta-9876543210';
  const bounded = buildPlacementId(longChannel, longSurface, longStudio, 'video', {
    templateId: tplId,
    subGate: 'failure_topup',
  });
  assert.ok(bounded.length <= 128, `expected <= 128 chars, got ${bounded.length}: ${bounded}`);
  assert.ok(bounded.includes(`__tpl_${tplId}`), `context segment must survive prefix compression: ${bounded}`);
  assert.equal(bounded.includes('___'), false);

  // Even an extreme template ID stays within 128 chars while keeping the tpl_ prefix intact.
  const ultraLongTpl = `tpl_extreme_${'x'.repeat(160)}`;
  const ultraBounded = buildPlacementId(longChannel, longSurface, longStudio, 'video', {
    templateId: ultraLongTpl,
    subGate: 'modal_cta',
  });
  assert.ok(ultraBounded.length <= 128, `expected <= 128 chars, got ${ultraBounded.length}`);
  assert.ok(ultraBounded.split('__').some(segment => segment.startsWith('tpl_')), ultraBounded);

  // directAttributedBillingUrl forwards 5th/6th placement segments into od_placement_id.
  const billed = new URL(directAttributedBillingUrl({
    target: 'r',
    entryId: '7d1c6f4e-6a1f-4c55-9a43-0c7a4a0a8f11',
    product: 'opengame',
    channel: 'gui',
    host: 'studio',
    touchpoint: 'failure_card_topup',
    studioId: 'game',
    modality: 'all',
    templateId: 'gold-miner',
    subGate: 'failure_topup',
  }, '2026-12-19T00:00:00.000Z'));
  assert.equal(billed.searchParams.get('od_entry_source'), 'failure_card_topup');
  assert.equal(billed.searchParams.get('od_placement_id'), 'gui__studio__game__all__tpl_gold-miner__failure_topup');
});

test('gateway account 402 and plan-entitlement errors embed clickable MCP upgrade shortlinks', () => {
  for (const code of ['insufficient_balance', 'quota_exceeded'] as const) {
    const reqErr = new AccountRequestError(`Request failed (${code}, HTTP 402)`, { media: true });
    assert.equal(reqErr.status, 402);
    assert.equal(reqErr.code, code);
    assert.ok(reqErr.message.includes(MCP_BALANCE_LOW_UPGRADE_URL), `${code} request message missing URL: ${reqErr.message}`);
    assert.ok(
      accountTerminalTaskMessage(code).includes(MCP_BALANCE_LOW_UPGRADE_URL),
      `${code} terminal task message missing URL`,
    );
  }

  for (const code of ['tier_model_not_entitled', 'tier_request_kind_not_entitled', 'model_access_denied'] as const) {
    const reqErr = new AccountRequestError(`Request failed (${code}, HTTP 403)`, { media: true });
    assert.equal(reqErr.status, 403);
    assert.equal(reqErr.code, code);
    assert.ok(reqErr.message.includes(MCP_PLAN_UPGRADE_URL), `${code} request message missing URL: ${reqErr.message}`);
    assert.match(reqErr.message, /Plus or above/i);
    assert.doesNotMatch(reqErr.message, /Go Plus/i);
    assert.ok(
      accountTerminalTaskMessage(code).includes(MCP_PLAN_UPGRADE_URL),
      `${code} terminal task message missing URL`,
    );
  }
});

test('9-segment monetization shortlink codec matches RFC 4648 Base64URL byte-for-byte with zero query string', () => {
  const entryId = '7d1c6f4e-6a1f-4c55-9a43-0c7a4a0a8f11';
  const expectedUuidB64Url = Buffer.from(entryId.replace(/-/g, ''), 'hex').toString('base64url');
  assert.equal(expectedUuidB64Url.length, 22);

  for (const [target, expectedDest] of [
    ['d', 'https://open-design.ai/cloud/dashboard?billing=plan'],
    ['r', 'https://open-design.ai/cloud/dashboard?billing=recharge'],
    ['p', 'https://open-design.ai/pricing/'],
  ] as const) {
    assert.equal(cleanBillingUrl(target), expectedDest);
    const url = encodeMonetizationShortlink({
      target,
      entryId,
      product: 'opengame',
      channel: 'mcp_http',
      host: 'claude_code',
      touchpoint: 'agent_media_balance_low',
      studioId: 'motion',
      modality: 'video',
    });
    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://open-design.ai');
    assert.equal(parsed.search, '');
    assert.equal(parsed.hash, '');
    assert.ok(parsed.pathname.startsWith('/t/'));

    const token = parsed.pathname.slice(3);
    const expectedPlaintext = `v1|${target}|${expectedUuidB64Url}|opengame|mcp_http|claude_code|agent_media_balance_low|motion|video`;
    assert.equal(token, Buffer.from(expectedPlaintext, 'utf8').toString('base64url'));
    assert.equal(token.includes('='), false);
    assert.equal(token.includes('+'), false);
    assert.equal(token.includes('/'), false);

    assert.deepEqual(decodeMonetizationShortlink(url), {
      version: 'v1',
      target,
      entryId,
      product: 'opengame',
      channel: 'mcp_http',
      host: 'claude_code',
      touchpoint: 'agent_media_balance_low',
      studioId: 'motion',
      modality: 'video',
      placementId: 'mcp_http__claude_code__motion__video',
      destinationUrl: expectedDest,
    });
    assert.deepEqual(decodeMonetizationShortlink(token), decodeMonetizationShortlink(url));
  }

  // Reject malformed URLs, query strings, wrong version, wrong segment counts, bad target/product/UUID.
  assert.equal(decodeMonetizationShortlink(''), null);
  assert.equal(decodeMonetizationShortlink('https://evil.example/t/abc'), null);
  assert.equal(decodeMonetizationShortlink(`${encodeMonetizationShortlink({ target: 'd', entryId })}?utm_source=x`), null);
  assert.equal(decodeMonetizationShortlink(Buffer.from(`v2|d|${expectedUuidB64Url}|opengame|mcp_stdio|codex|t|motion|all`).toString('base64url')), null);
  assert.equal(decodeMonetizationShortlink(Buffer.from(`v1|x|${expectedUuidB64Url}|opengame|mcp_stdio|codex|t|motion|all`).toString('base64url')), null);
  assert.equal(decodeMonetizationShortlink(Buffer.from(`v1|d|${expectedUuidB64Url}|unknownprod|mcp_stdio|codex|t|motion|all`).toString('base64url')), null);
  assert.equal(decodeMonetizationShortlink(Buffer.from('v1|d|short|opengame|mcp_stdio|codex|t|motion|all').toString('base64url')), null);
  assert.equal(decodeMonetizationShortlink(Buffer.from('v1|d|only|four').toString('base64url')), null);
});

test('directAttributedBillingUrl formats direct billing destinations with full od_* attribution and zero utm_* params', () => {
  const entryId = '7d1c6f4e-6a1f-4c55-9a43-0c7a4a0a8f11';
  const nowIso = '2026-11-27T04:00:00.000Z';

  const planUrl = new URL(directAttributedBillingUrl({
    target: 'd',
    entryId,
    product: 'opengame',
    channel: 'mcp_stdio',
    host: 'codex',
    touchpoint: 'agent_media_upgrade_free',
    studioId: 'motion',
    modality: 'video',
  }, nowIso));
  assert.equal(`${planUrl.origin}${planUrl.pathname}`, 'https://open-design.ai/cloud/dashboard');
  assert.equal(planUrl.searchParams.get('billing'), 'plan');
  assert.equal(planUrl.searchParams.get('od_origin'), 'opengame');
  assert.equal(planUrl.searchParams.get('od_entry_id'), `opengame-${entryId}`);
  assert.equal(planUrl.searchParams.get('od_entry_source'), 'agent_media_upgrade_free');
  assert.equal(planUrl.searchParams.get('od_entry_at'), nowIso);
  assert.equal(planUrl.searchParams.get('od_placement_id'), 'mcp_stdio__codex__motion__video');
  for (const key of planUrl.searchParams.keys()) {
    assert.equal(key.startsWith('utm_'), false, `unexpected utm param: ${key}`);
  }

  const rechargeUrl = new URL(directAttributedBillingUrl({
    target: 'r',
    entryId,
    product: 'openmotion',
    channel: 'mcp_http',
    host: 'claude_code',
    touchpoint: 'agent_media_balance_low',
    studioId: 'game',
    modality: 'audio',
  }, nowIso));
  assert.equal(`${rechargeUrl.origin}${rechargeUrl.pathname}`, 'https://open-design.ai/cloud/dashboard');
  assert.equal(rechargeUrl.searchParams.get('billing'), 'recharge');
  assert.equal(rechargeUrl.searchParams.get('od_origin'), 'openmotion');
  assert.equal(rechargeUrl.searchParams.get('od_entry_id'), entryId);
  assert.equal(rechargeUrl.searchParams.get('od_placement_id'), 'mcp_http__claude_code__game__audio');

  assert.throws(() => directAttributedBillingUrl({ target: 'x' as any, entryId }));
  assert.throws(() => directAttributedBillingUrl({ target: 'd', entryId: 'not-a-uuid' }));
});

test('posthogCommonProperties stamps resolved product and source_product, and preserves event channel', async () => {
  const installationId = randomUUID();
  const baseInput = {
    endpoint: { env: 'test' as const },
    identity: { installation_id: installationId, created_at: new Date().toISOString() },
    device: deviceContext(),
    appVersion: '1.0.0',
    source: 'direct',
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    entrypoint: 'mcp' as const,
    deviceTimezone: 'UTC',
    utcOffsetMinutes: 0,
  };
  const common = posthogCommonProperties(baseInput);
  assert.equal(common.product, PRODUCT_ID);
  assert.equal(common.source_product, PRODUCT_ID);
  assert.ok(common.product === 'openmotion' || common.product === 'opengame');
  assert.equal(common.channel, 'standalone');

  const priorProductEnv = process.env.APP_PRODUCT;
  try {
    for (const override of ['openmotion', 'opengame'] as const) {
      process.env.APP_PRODUCT = override;
      const overridden = posthogCommonProperties(baseInput);
      assert.equal(overridden.product, override);
      assert.equal(overridden.source_product, override);
    }
  } finally {
    if (priorProductEnv === undefined) delete process.env.APP_PRODUCT;
    else process.env.APP_PRODUCT = priorProductEnv;
  }

  const batches: any[] = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint: 'mcp',
    enabled: true,
    flushIntervalMs: 0,
    send: createPosthogSender({
      identity: { installation_id: installationId, created_at: new Date().toISOString() },
      appVersion: '1.0.0',
      env: 'test',
      host: 'https://collector.example',
      token: 'phc_test',
      fetch: async (_url, init) => {
        batches.push(JSON.parse(String(init?.body)));
        return Response.json({ status: 1 });
      },
    }),
  });
  try {
    tracking.track('upgrade_link_result', {
      entry_from: 'agent_media_balance_low',
      outcome: 'success',
      entry_id: randomUUID(),
      channel: 'mcp_http',
      studio_id: 'motion',
      modality: 'video',
    });
    tracking.track('provider_setup_opened', {
      entry_from: 'agent_game_publish_signed_out',
      presentation: 'foreground',
      embedded: true,
      studio_id: 'game',
    });
    assert.equal(await tracking.flush(), 'accepted');
    assert.equal(batches.length, 1);
    const [upgradeEvent, setupEvent] = batches[0].batch;
    assert.equal(upgradeEvent.event, 'upgrade_link_result');
    assert.equal(upgradeEvent.properties.product, PRODUCT_ID);
    assert.equal(upgradeEvent.properties.source_product, PRODUCT_ID);
    assert.equal(upgradeEvent.properties.channel, 'mcp_http');
    assert.equal(upgradeEvent.properties.studio_id, 'motion');
    assert.equal(upgradeEvent.properties.modality, 'video');

    assert.equal(setupEvent.event, 'provider_setup_opened');
    assert.equal(setupEvent.properties.product, PRODUCT_ID);
    assert.equal(setupEvent.properties.source_product, PRODUCT_ID);
    assert.equal(setupEvent.properties.channel, 'standalone');
    assert.equal(setupEvent.properties.studio_id, 'game');
  } finally {
    tracking.close();
  }
});

test('HTTP MCP BALANCE_LOW status deduplicates per job.id while direct WebMCP calls do not consume the slot', t => withTelemetryEnvUnlocked(() => fixture(async store => {
  resetBalanceLowRecords();
  const events: PendingEvent[] = [];
  const tracking = coreTracker(async batch => { events.push(...batch); return 'accepted'; });
  store.tracking = tracking;
  const gateway = gatewayFor(store, tracking);
  const projectId = store.projectCatalog().activeId;
  const failedJob = {
    id: 'job-http-mcp-balance-1',
    state: 'failed' as const,
    phase: 'submitting' as const,
    projectId,
    modality: 'image' as const,
    prompt: 'hero icon',
    model: { id: 'account:flux', provider: 'account', modelId: 'flux', label: 'Flux', modality: 'image' as const, source: 'live' as const },
    errorCode: 'BALANCE_LOW',
    error: 'Your OpenDesign balance is too low for this request. Top up, then try again.',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  t.mock.method(gateway, 'getJob', async () => failedJob);
  const http = transport(store, { tracking, runtimeRoot: pluginRoot });
  const upgradeEvents = () => events.filter(event => event.event === 'upgrade_link_result');
  try {
    // 1. Direct /motion-api/phase1/call (WebMCP): strips _upgradeLinkResult, emits 0 events, does NOT consume MCP dedup.
    const webRes = await http('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'openmotion_media_use', arguments: { action: 'status', projectId, jobId: failedJob.id } }),
    });
    assert.equal(webRes.status, 200);
    const webJson: any = await webRes.json();
    assert.ok(webJson.topup);
    assert.equal(Object.hasOwn(webJson, '_upgradeLinkResult'), false);
    await tracking.flush();
    assert.equal(upgradeEvents().length, 0);

    // 2. First Streamable HTTP /mcp poll records upgrade_link_result once with channel='mcp_http'.
    const { token } = await mcpHttpFor(store).tokenStore.create('MCP tracking fixture', 'write', 'http://localhost:4173/mcp');
    const poll = (id: string) => http('/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name: 'openmotion_media_use', arguments: { action: 'status', projectId, jobId: failedJob.id } },
      }),
    });
    const firstRes = await poll('poll-1');
    assert.equal(firstRes.status, 200);
    const firstJson: any = await firstRes.json();
    const firstStructured = firstJson.result.structuredContent;
    assert.ok(firstStructured.topup);
    assert.equal(Object.hasOwn(firstStructured, '_upgradeLinkResult'), false);
    assert.deepEqual(firstStructured.settingsHandoff, {
      tool: 'openmotion_open_preview',
      arguments: { target: 'providers', entry: 'agent_media_balance_low' },
    });
    await tracking.flush();
    assert.equal(upgradeEvents().length, 1);
    assert.deepEqual(upgradeEvents()[0].properties, {
      entry_from: 'agent_media_balance_low',
      entry_id: firstStructured.topup.entryId,
      outcome: 'success',
      channel: 'mcp_http',
      studio_id: 'motion',
      modality: 'image',
    });

    // 3. Repeated /mcp polls return the same topup link and emit 0 additional upgrade_link_result events.
    const secondRes = await poll('poll-2');
    const secondStructured = (await secondRes.json() as any).result.structuredContent;
    assert.deepEqual(secondStructured.topup, firstStructured.topup);
    await tracking.flush();
    assert.equal(upgradeEvents().length, 1);

    // 4. Opt-out stops /t/ shortlink generation on subsequent status polls.
    await saveTrackingPreference(store.directory, false);
    const thirdRes = await poll('poll-3');
    const thirdStructured = (await thirdRes.json() as any).result.structuredContent;
    assert.equal(thirdStructured.topup.url, cleanBillingUrl('r'));
  } finally {
    await gateway.close();
    tracking.close();
  }
})));

test('upgrade links accept the canonical Super Agent studio only among underscored IDs', () => {
  const fields = { entry_from: 'agent_media_upgrade_free', outcome: 'success' };
  assert.equal(validProperties(omEvents, 'upgrade_link_result', { ...fields, studio_id: 'super_agent' }), true);
  assert.equal(validProperties(omEvents, 'upgrade_link_result', { ...fields, studio_id: 'unknown_studio' }), false);
});

test('picker sign-in preserves the canonical Super Agent studio in account telemetry', t => fixture(async store => {
  await chmod(accountFixtureBinary, 0o755);
  const records: SignInRecord[] = [];
  const account = new OpenDesignAccount(store.directory, { binary: accountFixtureBinary, track: record => records.push(record) });
  t.after(() => account.close());
  const entryId = randomUUID();
  await account.login({ hookId: 'header_pricing', entryId, studioId: 'super_agent', modality: 'all' });
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'authorize'), 'yes');
  await pollUntil(() => account.summary(), summary => summary.state === 'signed-in');
  assert.equal(records.length, 1);
  assert.equal(records[0].entry_id, entryId);
  assert.equal(records[0].studio_id, 'super_agent');
  assert.equal(validProperties(omEvents, 'account_sign_in_result', records[0]), true);
  assert.equal(validProperties(omEvents, 'account_sign_in_result', { ...records[0], studio_id: 'other_studio' }), false);
}));

test('previewTrackingContext preserves /settings/providers tracking_context and Settings login emits full account_sign_in_result with host_agent', t => fixture(async store => {
  await chmod(accountFixtureBinary, 0o755);
  const origin = 'http://localhost:4173';
  const sampleToken = randomUUID();
  const tagged = previewTrackingContext(
    { previewUrl: `${origin}/settings/providers?provider=account&entry_from=agent_game_publish_signed_out` },
    origin,
    sampleToken,
  );
  const taggedUrl = new URL(tagged.previewUrl);
  assert.equal(taggedUrl.pathname, '/settings/providers');
  assert.equal(taggedUrl.searchParams.get('provider'), 'account');
  assert.equal(taggedUrl.searchParams.get('entry_from'), 'agent_game_publish_signed_out');
  assert.equal(taggedUrl.searchParams.get('tracking_context'), sampleToken);

  const events: PendingEvent[] = [];
  const tracking = coreTracker(async batch => { events.push(...batch); return 'accepted'; });
  store.tracking = tracking;
  const gateway = gatewayFor(store, tracking);
  gateway.account = new OpenDesignAccount(store.directory, { binary: accountFixtureBinary });
  const http = transport(store, { tracking, runtimeRoot: pluginRoot });
  const callPhase1 = async (payload: unknown) => {
    const response = await http('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(response.status, 200);
    return response.json();
  };

  try {
    await rpc({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { clientInfo: { name: 'codex-mcp-client', version: '1.2.3' } } }, store);
    const openedGame: any = await rpc({
      jsonrpc: '2.0',
      id: 'open-game-providers',
      method: 'tools/call',
      params: { name: 'openmotion_open_preview', arguments: { target: 'providers', entry: 'agent_game_publish_signed_out' } },
    }, store, undefined, undefined, undefined, { callPhase1 });
    const previewUrl = new URL(openedGame.result.structuredContent.previewUrl);
    assert.equal(previewUrl.pathname, '/settings/providers');
    assert.equal(previewUrl.searchParams.get('provider'), 'account');
    assert.equal(previewUrl.searchParams.get('entry_from'), 'agent_game_publish_signed_out');
    const contextToken = previewUrl.searchParams.get('tracking_context');
    assert.ok(contextToken, 'MCP-opened /settings/providers must carry tracking_context');

    await rpc({
      jsonrpc: '2.0',
      id: 'open-design-providers',
      method: 'tools/call',
      params: { name: 'openmotion_open_preview', arguments: { target: 'providers', entry: 'agent_design_deploy_signed_out' } },
    }, store, undefined, undefined, undefined, { callPhase1 });
    await tracking.flush();
    const setupOpened = events.filter(event => event.event === 'provider_setup_opened');
    assert.equal(setupOpened.length, 2);
    assert.deepEqual(setupOpened[0].properties, {
      entry_from: 'agent_game_publish_signed_out',
      presentation: 'foreground',
      embedded: true,
      studio_id: 'game',
    });
    assert.equal(setupOpened[0].host_context?.host_agent, 'codex');
    assert.deepEqual(setupOpened[1].properties, {
      entry_from: 'agent_design_deploy_signed_out',
      presentation: 'foreground',
      embedded: true,
      studio_id: 'design',
    });

    // POST /motion-api/settings/account/login with X-Tracking-Context header emits account_sign_in_result with codex host + full 4D attribution.
    const entryId = randomUUID();
    const loginRes = await http('/motion-api/settings/account/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-tracking-context': contextToken,
      },
      body: JSON.stringify({
        hookId: 'studio_generate',
        entryId,
        studioId: 'game',
        modality: 'video',
        entryFrom: 'agent_game_publish_signed_out',
      }),
    });
    assert.equal(loginRes.status, 200);
    await mkdir(gateway.account.home, { recursive: true });
    await writeFile(path.join(gateway.account.home, 'authorize'), 'yes');
    await pollUntil(() => gateway.account.summary(), summary => summary.state === 'signed-in');
    assert.equal((await gateway.account.summary()).state, 'signed-in');
    await tracking.flush();
    const signInEvent = events.find(event => event.event === 'account_sign_in_result');
    assert.ok(signInEvent, 'account_sign_in_result must be emitted');
    assert.equal(signInEvent.host_context?.host_agent, 'codex');
    assert.equal(signInEvent.properties.source_product, PRODUCT_ID);
    assert.equal(signInEvent.properties.hook_id, 'studio_generate');
    assert.equal(signInEvent.properties.entry_id, entryId);
    assert.equal(signInEvent.properties.entry_from, 'agent_game_publish_signed_out');
    assert.equal(signInEvent.properties.studio_id, 'game');
    assert.equal(signInEvent.properties.modality, 'video');
    assert.equal(validProperties(omEvents, 'account_sign_in_result', signInEvent.properties), true);
  } finally {
    await rm(path.join(gateway.account.home, 'authorize'), { force: true }).catch(() => {});
    await gateway.close();
    tracking.close();
  }
}));

test('signed-out MCP game web_publish and design deploy preserve OPENDESIGN_SIGN_IN_REQUIRED and settingsHandoff while HTTP keeps 401 AUTH_REQUIRED', t => fixture(async store => {
  const events: PendingEvent[] = [];
  const tracking = coreTracker(async batch => { events.push(...batch); return 'accepted'; });
  store.tracking = tracking;
  const gateway = gatewayFor(store, tracking);
  t.mock.method(gateway.account, 'summary', async () => ({ state: 'signed-out', billingUnavailable: false }));
  const games = new GameProjects(store.directory);
  const createdGame = (await games.create({ prompt: 'Signed Out Arcade', multiplayer: false, genre: 'shooter' })).game;
  const designs = designProjectsFor(store.directory);
  const createdDesign = await designs.create({ scenario: 'prototype', title: 'Signed Out Prototype', requestId: randomUUID() });
  const http = transport(store, { tracking, runtimeRoot: pluginRoot });
  const callPhase1 = async (payload: unknown) => {
    const response = await http('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await response.json();
    if (!response.ok) {
      throw Object.assign(new Error(body.error || 'Tool failed'), {
        code: body.code,
        settingsHandoff: body.settingsHandoff,
        applied: body.applied,
      });
    }
    return body;
  };

  try {
    // 1. Signed-out MCP game web_publish -> OPENDESIGN_SIGN_IN_REQUIRED + agent_game_publish_signed_out
    const gameRes: any = await rpc({
      jsonrpc: '2.0',
      id: 'game-publish-signed-out',
      method: 'tools/call',
      params: {
        name: 'openmotion_assets_use',
        arguments: {
          action: 'web_publish',
          webPublish: { command: 'publish', targetKind: 'game', targetId: createdGame.id },
        },
      },
    }, store, undefined, undefined, undefined, { callPhase1 });
    assert.equal(gameRes.result.isError, true);
    assert.equal(gameRes.result.structuredContent.error.code, 'OPENDESIGN_SIGN_IN_REQUIRED');
    assert.match(gameRes.result.structuredContent.error.message, /^OPENDESIGN_SIGN_IN_REQUIRED:/);
    assert.deepEqual(gameRes.result.structuredContent.error.settingsHandoff, {
      tool: 'openmotion_open_preview',
      arguments: { target: 'providers', entry: 'agent_game_publish_signed_out' },
    });

    // 2. Signed-out MCP design deploy -> OPENDESIGN_SIGN_IN_REQUIRED + agent_design_deploy_signed_out
    const designRes: any = await rpc({
      jsonrpc: '2.0',
      id: 'design-deploy-signed-out',
      method: 'tools/call',
      params: {
        name: 'openmotion_design_project',
        arguments: {
          action: 'deploy',
          projectId: createdDesign.id,
        },
      },
    }, store, undefined, undefined, undefined, { callPhase1 });
    assert.equal(designRes.result.isError, true);
    assert.equal(designRes.result.structuredContent.error.code, 'OPENDESIGN_SIGN_IN_REQUIRED');
    assert.match(designRes.result.structuredContent.error.message, /^OPENDESIGN_SIGN_IN_REQUIRED:/);
    assert.deepEqual(designRes.result.structuredContent.error.settingsHandoff, {
      tool: 'openmotion_open_preview',
      arguments: { target: 'providers', entry: 'agent_design_deploy_signed_out' },
    });

    await tracking.flush();
    const finished = events.filter(event => event.event === 'mcp_tool_finished');
    assert.equal(finished.length, 2);
    assert.equal(finished[0].properties.error_code, 'OPENDESIGN_SIGN_IN_REQUIRED');
    assert.equal(finished[1].properties.error_code, 'OPENDESIGN_SIGN_IN_REQUIRED');

    // 3. Studio HTTP endpoints still return HTTP 401 AUTH_REQUIRED for UI compatibility.
    const httpGameRes = await http(`/motion-api/web-publish/game/${encodeURIComponent(createdGame.id)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(httpGameRes.status, 401);
    assert.equal((await httpGameRes.json() as any).error.code, 'AUTH_REQUIRED');

    const httpDesignRes = await http(`/motion-api/design/projects/${encodeURIComponent(createdDesign.id)}/deploy`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(httpDesignRes.status, 401);
    assert.equal((await httpDesignRes.json() as any).error.code, 'AUTH_REQUIRED');
  } finally {
    await gateway.close();
    tracking.close();
  }
}));

test('Kernel v2 opendesign_discover(describe) and opendesign_present(providers) emit attributed upgrade/topup links across Free, Go, signed-out, and balance-low paywalls', t => withTelemetryEnvUnlocked(() => fixture(async store => {
  const events: PendingEvent[] = [];
  const tracking = coreTracker(async batch => { events.push(...batch); return 'accepted'; });
  store.tracking = tracking;
  const gateway = gatewayFor(store, tracking);
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:43123',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async task => task(),
    cancel: async () => ({}),
    tracking,
  });
  const host = { host_agent: 'codex', host_agent_source: 'mcp_client_info' as const };
  let accountState: { state: 'signed-in' | 'signed-out'; billingUnavailable: boolean; plan?: string; balance?: string } = {
    state: 'signed-in',
    billingUnavailable: false,
    plan: 'free',
    balance: '0',
  };
  // Simulate local Codex image generation available while audio/video remain unentitled.
  t.mock.method(gateway, 'agents', async () => ([
    { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGenerationEnabled: true, available: true },
  ]));
  t.mock.method(gateway.account, 'summary', async () => accountState as any);
  t.mock.method(gateway, 'models', async () => ([
    { id: 'codex:image-generation', provider: 'codex', modelId: 'image-generation', label: 'Codex Image', modality: 'image', mode: 'text-to-image', source: 'builtin' },
  ] as any));

  try {
    // 1. Free user + Codex image available: audio list/describe/providers all return agent_media_upgrade_free + upgrade.url.
    const audioList: any = await dispatchKernelTool(phase1, 'opendesign_discover', {
      target: 'capabilities',
      action: 'list',
      modality: 'audio',
    }, { channel: 'mcp', mcpChannel: 'mcp_stdio', host });
    assert.equal(audioList.settingsHandoff?.arguments?.entry, 'agent_media_upgrade_free');
    assert.ok(audioList.upgrade?.url, 'audio list should include upgrade.url for signed-in Free user');
    const audioListUrl = new URL(audioList.upgrade.url);
    assert.equal(`${audioListUrl.origin}${audioListUrl.pathname}`, 'https://open-design.ai/pricing/');
    assert.equal(audioListUrl.searchParams.get('od_entry_source'), 'agent_media_upgrade_free');
    assert.match(audioListUrl.searchParams.get('od_placement_id') ?? '', /__audio$/);
    assert.equal(audioList._upgradeLinkResult?.entry_from, 'agent_media_upgrade_free');

    const musicDescribe: any = await dispatchKernelTool(phase1, 'opendesign_discover', {
      target: 'capabilities',
      action: 'describe',
      id: 'music',
    }, { channel: 'mcp', mcpChannel: 'mcp_stdio', host });
    assert.equal(musicDescribe.capability.available, false);
    assert.equal(musicDescribe.settingsHandoff?.arguments?.entry, 'agent_media_upgrade_free');
    assert.ok(musicDescribe.upgrade?.url, 'unavailable music describe should include upgrade.url');
    assert.equal(new URL(musicDescribe.upgrade.url).pathname, '/pricing/');

    const audioProviders: any = await dispatchKernelTool(phase1, 'opendesign_discover', {
      target: 'providers',
      modality: 'audio',
    }, { channel: 'mcp', mcpChannel: 'mcp_stdio', host });
    assert.equal(audioProviders.settingsHandoff?.arguments?.entry, 'agent_media_upgrade_free');
    assert.ok(audioProviders.upgrade?.url, 'audio-scoped providers discover should include upgrade.url');

    // Image modality is satisfied by local Codex -> no paywall or upgrade link.
    const imageList: any = await dispatchKernelTool(phase1, 'opendesign_discover', {
      target: 'capabilities',
      action: 'list',
      modality: 'image',
    }, { channel: 'mcp', mcpChannel: 'mcp_stdio', host });
    assert.equal(imageList.settingsHandoff?.arguments?.entry, undefined);
    assert.equal(imageList.upgrade, undefined);

    // 2. Go user: audio describe emits agent_media_upgrade_go + upgrade.url.
    accountState = { state: 'signed-in', billingUnavailable: false, plan: 'go', balance: '0' };
    const goDescribe: any = await dispatchKernelTool(phase1, 'opendesign_discover', {
      target: 'capabilities',
      action: 'describe',
      id: 'music',
    }, { channel: 'mcp', mcpChannel: 'mcp_http', host });
    assert.equal(goDescribe.settingsHandoff?.arguments?.entry, 'agent_media_upgrade_go');
    assert.equal(new URL(goDescribe.upgrade.url).searchParams.get('od_entry_source'), 'agent_media_upgrade_go');
    assert.equal(goDescribe._upgradeLinkResult?.channel, 'mcp_http');

    // 3. Signed-out user: audio describe emits agent_media_signed_out without upgrade.url.
    accountState = { state: 'signed-out', billingUnavailable: false };
    const signedOutDescribe: any = await dispatchKernelTool(phase1, 'opendesign_discover', {
      target: 'capabilities',
      action: 'describe',
      id: 'music',
    }, { channel: 'mcp', mcpChannel: 'mcp_stdio', host });
    assert.equal(signedOutDescribe.settingsHandoff?.arguments?.entry, 'agent_media_signed_out');
    assert.equal(signedOutDescribe.upgrade, undefined);

    // 4. opendesign_present(surface=providers) attaches upgrade/topup URLs on MCP, and omits them on GUI or signed-out.
    const presentUpgrade: any = await dispatchKernelTool(phase1, 'opendesign_present', {
      target: 'workspace_surface',
      surface: 'providers',
      entry: 'agent_media_upgrade_free',
    }, { channel: 'mcp', mcpChannel: 'mcp_stdio', host });
    assert.match(presentUpgrade.previewUrl, /\/settings\/providers\?provider=account&entry_from=agent_media_upgrade_free/);
    assert.ok(presentUpgrade.upgrade?.url);
    assert.equal(new URL(presentUpgrade.upgrade.url).pathname, '/pricing/');

    const presentTopup: any = await dispatchKernelTool(phase1, 'opendesign_present', {
      target: 'workspace_surface',
      surface: 'providers',
      entry: 'agent_media_balance_low',
    }, { channel: 'mcp', mcpChannel: 'mcp_stdio', host });
    assert.ok(presentTopup.topup?.url);
    assert.equal(new URL(presentTopup.topup.url).searchParams.get('billing'), 'recharge');

    const presentSignedOut: any = await dispatchKernelTool(phase1, 'opendesign_present', {
      target: 'workspace_surface',
      surface: 'providers',
      entry: 'agent_media_signed_out',
    }, { channel: 'mcp', mcpChannel: 'mcp_stdio', host });
    assert.equal(presentSignedOut.upgrade, undefined);
    assert.equal(presentSignedOut.topup, undefined);

    const presentGui: any = await dispatchKernelTool(phase1, 'opendesign_present', {
      target: 'workspace_surface',
      surface: 'providers',
      entry: 'agent_media_upgrade_free',
    }, { channel: 'gui', mcpChannel: 'mcp_stdio', host });
    assert.equal(presentGui.upgrade, undefined);
    assert.equal(presentGui._upgradeLinkResult, undefined);

    // 5. Telemetry opt-out degrades upgrade/topup URLs to clean billing URLs without _upgradeLinkResult.
    await saveTrackingPreference(store.directory, false);
    const cleanUpgrade: any = await dispatchKernelTool(phase1, 'opendesign_present', {
      target: 'workspace_surface',
      surface: 'providers',
      entry: 'agent_media_upgrade_free',
    }, { channel: 'mcp', mcpChannel: 'mcp_stdio', host });
    assert.equal(cleanUpgrade.upgrade?.url, 'https://open-design.ai/pricing/');
    assert.equal(cleanUpgrade._upgradeLinkResult, undefined);

    const cleanTopup: any = await dispatchKernelTool(phase1, 'opendesign_present', {
      target: 'workspace_surface',
      surface: 'providers',
      entry: 'agent_media_balance_low',
    }, { channel: 'mcp', mcpChannel: 'mcp_stdio', host });
    assert.equal(cleanTopup.topup?.url, 'https://open-design.ai/cloud/dashboard?billing=recharge');
    assert.equal(cleanTopup._upgradeLinkResult, undefined);
  } finally {
    await gateway.close();
    tracking.close();
  }
})));

test('local /api/settings/account/login and subscription routes forward hubId, skillId, subGate, placementId, campaignId, and billing mode', t => fixture(async store => {
  const gateway = gatewayFor(store);
  const realOpenSubscription = gateway.account.openSubscription.bind(gateway.account);
  const loginCalls: Array<Record<string, unknown> | undefined> = [];
  t.mock.method(gateway.account, 'login', async (attribution?: Record<string, unknown>) => {
    loginCalls.push(attribution);
    return { state: 'authorizing', billingUnavailable: false } as any;
  });
  t.mock.method(gateway.account, 'openSubscription', async (_launch?: unknown, attribution?: Parameters<typeof realOpenSubscription>[1]) => (
    realOpenSubscription(async () => {}, attribution)
  ));
  const http = transport(store, { runtimeRoot: pluginRoot });

  try {
    // 1. Login route forwards 5th/6th placement context and explicit placementId + campaignId.
    const loginEntryId = randomUUID();
    const loginRes = await http(accountPaths.settingsLogin, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        hookId: 'model_hub_signin',
        entryId: loginEntryId,
        studioId: 'game',
        modality: 'video',
        hubId: 'fable-5-2',
        skillId: 'skill-a',
        subGate: 'hero',
        placementId: 'local_app__mcp__all__media__mcp_402',
        campaignId: 'camp-2026',
      }),
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginCalls.length, 1);
    assert.deepEqual(loginCalls[0], {
      hookId: 'model_hub_signin',
      entryId: loginEntryId,
      studioId: 'game',
      modality: 'video',
      entryFrom: undefined,
      gameId: undefined,
      templateId: undefined,
      hubId: 'fable-5-2',
      skillId: 'skill-a',
      subGate: 'hero',
      placementId: 'local_app__mcp__all__media__mcp_402',
      campaignId: 'camp-2026',
    });

    // 2. Subscription route builds 6-segment hub_fable-5-2__hero placement and defaults to billing=plan.
    const hubEntryId = randomUUID();
    const hubSubRes = await http(accountPaths.settingsSubscription, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        hookId: 'model_hub_upgrade',
        entryId: hubEntryId,
        studioId: 'model_hub',
        modality: 'video',
        hubId: 'fable-5-2',
        subGate: 'hero',
        campaignId: 'camp-2026',
        billing: 'plan',
      }),
    });
    assert.equal(hubSubRes.status, 200);
    const hubSubUrl = new URL((await hubSubRes.json() as { url: string }).url);
    assert.equal(hubSubUrl.searchParams.get('billing'), 'plan');
    assert.equal(hubSubUrl.searchParams.get('od_entry_source'), 'model_hub_upgrade');
    assert.equal(hubSubUrl.searchParams.get('od_placement_id'), 'gui__studio__model_hub__video__hub_fable-5-2__hero');
    assert.equal(hubSubUrl.searchParams.get('hub_id'), 'fable-5-2');
    assert.equal(hubSubUrl.searchParams.get('od_campaign_id'), 'camp-2026');

    // 3. Subscription route preserves explicit MCP placementId and billing=recharge for balance-low recovery.
    const mcpEntryId = randomUUID();
    const mcpSubRes = await http(accountPaths.settingsSubscription, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        hookId: 'mcp_balance_low',
        entryId: mcpEntryId,
        studioId: 'mcp',
        modality: 'all',
        placementId: 'local_app__mcp__all__media__mcp_402',
        billing: 'recharge',
      }),
    });
    assert.equal(mcpSubRes.status, 200);
    const mcpSubUrl = new URL((await mcpSubRes.json() as { url: string }).url);
    assert.equal(mcpSubUrl.searchParams.get('billing'), 'recharge');
    assert.equal(mcpSubUrl.searchParams.get('od_entry_source'), 'mcp_balance_low');
    assert.equal(mcpSubUrl.searchParams.get('od_placement_id'), 'local_app__mcp__all__media__mcp_402');

    // 4. Invalid billing values safely fall back to billing=plan.
    const invalidSubRes = await http(accountPaths.settingsSubscription, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        hookId: 'settings_subscription',
        billing: 'unexpected',
      }),
    });
    assert.equal(invalidSubRes.status, 200);
    assert.equal(new URL((await invalidSubRes.json() as { url: string }).url).searchParams.get('billing'), 'plan');

    // 5. Subscription route preserves recommendedPlan and billingCycle on local links and ignores invalid values.
    const preselectedRes = await http(accountPaths.settingsSubscription, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        hookId: 'studio_res_gate',
        entryId: randomUUID(),
        studioId: 'game',
        modality: 'video',
        recommendedPlan: 'pro',
        billingCycle: 'yearly',
      }),
    });
    assert.equal(preselectedRes.status, 200);
    const preselectedUrl = new URL((await preselectedRes.json() as { url: string }).url);
    assert.equal(preselectedUrl.searchParams.get('plan'), 'pro');
    assert.equal(preselectedUrl.searchParams.get('plan_id'), 'pro');
    assert.equal(preselectedUrl.searchParams.get('interval'), 'yearly');
    assert.equal(preselectedUrl.searchParams.get('billing_interval'), 'yearly');
    assert.equal(preselectedUrl.searchParams.get('billing_cycle'), 'yearly');

    const invalidPreselectedRes = await http(accountPaths.settingsSubscription, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        hookId: 'studio_res_gate',
        recommendedPlan: 'enterprise',
        billingCycle: 'weekly',
      }),
    });
    assert.equal(invalidPreselectedRes.status, 200);
    const invalidPreselectedUrl = new URL((await invalidPreselectedRes.json() as { url: string }).url);
    assert.equal(invalidPreselectedUrl.searchParams.has('plan'), false);
    assert.equal(invalidPreselectedUrl.searchParams.has('plan_id'), false);
    assert.equal(invalidPreselectedUrl.searchParams.has('interval'), false);
    assert.equal(invalidPreselectedUrl.searchParams.has('billing_interval'), false);
    assert.equal(invalidPreselectedUrl.searchParams.has('billing_cycle'), false);
  } finally {
    await gateway.close();
  }
}));

test('OpenDesignAccount login accepts underscore studioId (super_agent) for AMR placement and emits schema-valid sign-in telemetry', t => fixture(async store => {
  await chmod(accountFixtureBinary, 0o755);
  const { spawn } = await import('node:child_process');
  let spawnedEnv: NodeJS.ProcessEnv | undefined;
  const records: Array<Record<string, unknown>> = [];
  const entryId = randomUUID();
  const account = new OpenDesignAccount(store.directory, {
    binary: accountFixtureBinary,
    track: record => records.push(record),
    spawn: ((command, args, options) => {
      spawnedEnv = options?.env;
      return spawn(command, args, options);
    }) as typeof spawn,
  });
  t.after(() => account.close());

  await account.login({
    hookId: 'studio_generate',
    entryId,
    studioId: 'super_agent',
    modality: 'all',
  });
  await pollUntil(() => account.summary(), summary => Boolean(summary.authorizationUrl));
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'authorize'), 'yes');
  await pollUntil(() => account.summary(), summary => summary.state === 'signed-in');

  assert.equal(spawnedEnv?.OPEN_DESIGN_AMR_PLACEMENT_ID, 'gui__studio__super_agent__all');
  assert.equal(records.length, 1);
  assert.equal(records[0].studio_id, 'super_agent');
  assert.equal(validProperties(omEvents, 'account_sign_in_result', records[0]), true, JSON.stringify(records[0]));
}));
