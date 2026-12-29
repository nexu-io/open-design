import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import { serializeJob } from '../../src/entrypoints/media-job-response.ts';
import { buildMediaSubmitRequest } from '../../src/services/media-submit-request.ts';
import { GatewayError, type GatewaySubmitInput } from '../../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import { createVelaCloudClient } from '../../src/services/vela-cloud-client.ts';
import { processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { TerminalMediaJobError } from '../../src/workers/media-job-failure.ts';
import { FakeLibraryFileStore } from './fake-library-store.ts';
import { createStatefulJobDb, JID, makeJobRow, SILENT_LOGGER, WID } from './media-queue-test-helpers.ts';

const options = {
  apiUrl: 'https://media.example.test', linkUrl: 'https://link.example.test',
  consoleUrl: 'https://account.example.test/cloud',
  fetcher: async (): Promise<Response> => assert.fail('Unexpected direct HTTP call'),
};
const ctx = {
  mediaSdkEnabled: true,
  workspaceId: WID, externalWorkspaceId: 'team&billing=other',
  amrWorkspaceMemberId: 'member', amrWorkspaceRole: 'member', idempotencyKey: 'stable',
} as const;
const input: GatewaySubmitInput = {
  jobId: JID, modality: 'image', modelId: 'image', mode: 'text-to-image', prompt: 'private prompt',
  parameters: { resolution: '4K' }, inputs: [], requireSignupGrant: true,
};

it('prefers one SDK preflight, preserving actor, grant, validated payload order and submit-only key', async () => {
  const calls: string[] = [];
  const factory = createVelaCloudClient({
    ...options, timeoutMs: 4000,
    headers: actor => ({ 'x-internal-token': 'fixture', 'x-vela-workspace-id': String(actor.externalWorkspaceId) }),
  }, config => {
    assert.equal(config.consoleUrl, options.consoleUrl);
    assert.equal(config.auth.headers['x-vela-workspace-id'], ctx.externalWorkspaceId);
    assert.equal(typeof config.onPreflight, 'function');
    return {
      async prepare() { assert.fail('Duplicate prepare'); },
      async preflight({ operation, request }, controls) {
        calls.push(operation);
        assert.equal(controls?.headers['x-vela-require-signup-grant'], 'true');
        assert.ok(!Object.hasOwn(controls!, 'idempotencyKey'));
        return { ok: true, prepared: { operation, request: { model: request.model, ...request }, rule_version: 'v1' } };
      },
      async submitPrepared(prepared, controls) {
        calls.push('submit');
        assert.equal(controls.idempotencyKey, 'stable');
        assert.equal(controls.headers['x-vela-require-signup-grant'], 'true');
        assert.equal(JSON.stringify(prepared.request), '{"resolution":"4K","model":"image","prompt":"private prompt"}');
        return { taskId: 'accepted' };
      },
    };
  });
  const gateway = new OpenDesignModelGateway({ ...options, velaClient: factory });
  assert.deepEqual(await gateway.submitTask(ctx, input), { remoteTaskId: 'accepted' });
  assert.deepEqual(calls, ['images.generations', 'submit']);
});

for (const [action, stage, code] of [
  ['upgrade', 'preflight', 'signup_grant_restricted'],
  ['topup', 'preflight', 'insufficient_balance'],
  ['topup', 'submit', 'insufficient_credits'],
] as const) {
  it(`persists safe ${action} guidance after ${stage} rejection without additional submissions`, async t => {
    const events: Array<{ event: string; properties: Record<string, unknown> }> = [];
    const cloudTracking = createCloudTracking('2.2.0', {
      APP_TRACKING_ENABLED: '1', APP_TRACKING_ENV: 'test', APP_POSTHOG_TOKEN: ['phc', 't'.repeat(16)].join('_'),
    }, {
      posthogFetch: async (_url, init) => {
        events.push(...JSON.parse(String(init?.body)).batch);
        return Response.json({ status: 1 });
      },
    });
    t.after(() => cloudTracking.shutdown());
    const candidate = { model: 'image', parameters: { resolution: '1K' }, provisional: false };
    const alternatives: Array<{ model: string; parameters: Record<string, string>; provisional: boolean; prompt?: string }> = action === 'upgrade' ? [
      { ...candidate, prompt: 'private prompt' },
      { model: 'unsafe', parameters: { token: 'private_token' }, provisional: false },
      { model: 'image', parameters: { quality: 'https://untrusted.invalid' }, provisional: false },
    ] : [];
    const calls: string[] = [];
    const gateway = new OpenDesignModelGateway({
      ...options,
      velaClient: () => ({
        guidanceFor: rawCode => rawCode !== code ? undefined : ({
          action, upgradeUrl: 'https://account.example.test/pricing/',
          ...(action === 'topup' ? { rechargeUrl: 'https://account.example.test/cloud/dashboard?workspaceId=team%26billing%3Dother&billing=recharge' } : {}),
        }),
        async preflight(envelope) {
          calls.push(envelope.operation);
          if (stage === 'submit') return { ok: true, prepared: { ...envelope, rule_version: 'v1' } };
          return { ok: false, code, action, alternatives, guidance: { upgradeUrl: 'https://untrusted.invalid' } };
        },
        async prepare() { assert.fail('Unexpected prepare'); },
        async submitPrepared() {
          calls.push('submit');
          throw { code, status: 402, guidance: { rechargeUrl: 'https://untrusted.invalid' } };
        },
      }),
    });
    const row = makeJobRow({ inputPayload: { __velaRoute: 'sdk', ...input, ...ctx, appUserId: 'actor', assetName: 'Image', caller: 'own_agent' } });
    await assert.rejects(processMediaGenerateJob({
      db: createStatefulJobDb({ row }), storage: {} as never,
      library: new FakeLibraryFileStore(),
      eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
      workerId: 'preflight-worker', logger: SILENT_LOGGER,
      gateway, cloudTracking,
    }, 'generate_media', { jobId: JID, workspaceId: WID }), (err: unknown) => {
      assert.ok(err instanceof TerminalMediaJobError);
      assert.equal(err.rejected, true);
      assert.ok(err.cause instanceof GatewayError);
      assert.equal(err.cause.status, action === 'topup' ? 402 : 403);
      assert.equal(err.cause.upstreamCode, code);
      assert.equal(err.cause.outcomeUnknown, false);
      assert.equal(err.cause.preflight?.action, action);
      assert.equal(err.cause.retryable, false);
      return true;
    });
    assert.deepEqual(calls, stage === 'submit' ? ['images.generations', 'submit'] : ['images.generations']);
    await cloudTracking.flush();
    assert.deepEqual(events.map(e => [e.event, e.properties.outcome]), [['generation_finished', 'failure']]);
    if (stage === 'submit') {
      assert.equal(events[0]!.properties.failure_code, 'insufficient_balance');
      assert.equal(row.errorCode, 'insufficient_balance');
    }
    assert.equal(row.state, 'failed');
    assert.equal(row.remoteId, null);
    assert.deepEqual(row.inputPayload.parameters, { resolution: '4K' });
    const job = serializeJob(row as Parameters<typeof serializeJob>[0]);
    assert.equal(job.retryable, false);
    assert.equal(job.upgradeUrl, 'https://account.example.test/pricing/');
    assert.equal(job.topupUrl, action === 'topup'
      ? 'https://account.example.test/cloud/dashboard?workspaceId=team%26billing%3Dother&billing=recharge' : undefined);
    if (action === 'topup') assert.partialDeepStrictEqual(job.topup, { url: job.topupUrl });
    assert.deepEqual(job.alternatives, action === 'upgrade' ? [candidate] : []);
    assert.deepEqual(job.preflight, row.resultJson?.preflight);
    assert.doesNotMatch(JSON.stringify([row.resultJson, row.errorMessage]), /private|untrusted/);
  });
}

it('fails closed on a changed preflight payload even if the legacy prepare method could succeed', async () => {
  const calls: string[] = [];
  const gateway = new OpenDesignModelGateway({
    ...options,
    velaClient: () => ({
      async preflight(envelope) {
        calls.push('preflight');
        return { ok: true, prepared: { ...envelope, request: { ...envelope.request, resolution: '1K' }, rule_version: 'v2' } };
      },
      async prepare(envelope) { calls.push('prepare'); return { ...envelope, rule_version: 'v1' }; },
      async submitPrepared() { calls.push('submit'); return { taskId: 'unexpected' }; },
    }),
  });
  await assert.rejects(gateway.submitTask(ctx, input), { status: 502 });
  assert.deepEqual(calls, ['preflight']);
});

for (const code of ['request_state_unknown', 'unexpected_business_code', undefined]) {
  it(`does not infer billing guidance from an HTTP 402 with ${code ?? 'no code'}`, async () => {
    const calls: string[] = [];
    const gateway = new OpenDesignModelGateway({
      ...options,
      velaClient: () => ({
        async prepare(envelope) { return { ...envelope, rule_version: 'v1' }; },
        async submitPrepared(_prepared, controls) {
          calls.push('submit');
          controls.onSubmissionKey?.({ idempotencyKey: controls.idempotencyKey, fingerprint: 'a'.repeat(64) });
          throw { code, status: 402, guidance: { action: 'topup', rechargeUrl: 'https://untrusted.invalid' } };
        },
        guidanceFor() { calls.push('guidance'); return undefined; },
        images: { async recover() { calls.push('recover'); return { status: 'pending', taskId: 'unconfirmed' }; } },
      }),
    });
    await assert.rejects(gateway.submitTask(ctx, input), (error: unknown) => {
      assert.ok(error instanceof GatewayError);
      assert.equal(error.status, 402);
      assert.equal(error.outcomeUnknown, code === 'request_state_unknown');
      assert.equal(error.preflight, undefined);
      assert.doesNotMatch(error.message, /untrusted/);
      return true;
    });
    assert.deepEqual(calls, code === 'request_state_unknown' ? ['submit', 'recover'] : code ? ['submit', 'guidance'] : ['submit']);
  });
}

for (const modelId of ['elevenlabs-v3', 'byteplus-tts-2']) {
  it(`keeps the legacy ${modelId} voice on SDK preflight and submit only when omitted`, async () => {
    const model = {
      id: `opendesign:${modelId}`, modelId, provider: 'opendesign', label: modelId,
      modality: 'audio', mode: 'text-to-speech', source: 'live',
    } as const;
    const speech = {
      jobId: JID, modality: 'audio', mode: 'text-to-speech', modelId, prompt: 'Hello', inputs: [],
    } as const;
    const defaults = { voice: 'saved-voice', speed: 1.2 };
    const legacy = buildMediaSubmitRequest({ ...speech, parameters: {} }, model, false);
    assert.equal(typeof legacy.payload.voice, 'string');
    for (const [parameters, saved, expected] of [
      [{}, undefined, legacy.payload.voice],
      [{}, defaults, defaults.voice],
      [{ voice: 'explicit-voice' }, defaults, 'explicit-voice'],
    ] as const) {
      const calls: string[] = [];
      const gateway = new OpenDesignModelGateway({
        ...options,
        velaClient: () => ({
          async prepare() { assert.fail('Unexpected prepare'); },
          async preflight(envelope) {
            calls.push(envelope.operation);
            assert.deepEqual(envelope.request, { model: modelId, voice: expected, parameters: { text: speech.prompt } });
            return { ok: true, prepared: { ...envelope, rule_version: 'v1' } };
          },
          async submitPrepared(prepared) {
            calls.push('submit');
            assert.equal(prepared.request.voice, expected);
            return { taskId: 'accepted' };
          },
        }),
      });
      await gateway.submitTask(ctx, { ...speech, parameters, model: { ...model, defaults: saved } });
      assert.deepEqual(calls, ['audio.speech', 'submit']);
    }
    for (const voice of ['', ' ', null, 42]) {
      assert.throws(() => buildMediaSubmitRequest({ ...speech, parameters: { voice } }, model, true), /provider voice ID/);
    }
  });
}
