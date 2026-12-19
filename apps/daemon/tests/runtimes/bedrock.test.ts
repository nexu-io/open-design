import { afterEach, describe, expect, it, vi } from 'vitest';
import { byokProviderFromCliOptions } from '../../src/runtimes/byok-cli.js';
import { bedrockConfig } from '../../src/integrations/bedrock/settings.js';
import { routeFor } from '../../src/integrations/bedrock/route.js';
import {
  buildOpenCodeByokProviderConfig,
  BYOK_OPENCODE_API_KEY_ENV,
  BYOK_OPENCODE_PROVIDER_ID,
} from '../../src/runtimes/byok-opencode.js';

const baseUrl = 'https://bedrock-runtime.us-east-1.amazonaws.com';
const model = 'converse/us.amazon.nova-lite-v1:0';
const localFetch = globalThis.fetch;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Bedrock on the OpenCode BYOK path', () => {
  it('accepts the OpenAI namespace on an explicit Mantle service URL', () => {
    const base = 'https://bedrock-mantle.us-east-1.api.aws/openai/v1';
    const config = bedrockConfig({ baseUrl: base + '/', apiKey: 'fixture' });
    expect(routeFor(config, 'responses/example', false).url.href).toBe(base + '/responses');
    expect(() => bedrockConfig({ baseUrl: baseUrl + '/openai/v1', apiKey: 'fixture' })).toThrow();
  });

  it('keeps both secrets and non-AWS endpoints out of OpenCode configuration', () => {
    const provider = byokProviderFromCliOptions(
      { protocol: 'bedrock', baseUrl, keyEnv: 'KEY' },
      { KEY: 'fixture-key' },
    );
    const prepared = buildOpenCodeByokProviderConfig(provider, model);
    expect(prepared?.startBedrock).toBeTypeOf('function');
    expect(JSON.stringify(prepared)).not.toContain('fixture-key');
    expect(JSON.stringify(prepared)).not.toContain(baseUrl);
    for (const invalid of [
      'http://bedrock-runtime.us-east-1.amazonaws.com',
      baseUrl + '.invalid',
      baseUrl + '/redirect',
    ]) {
      expect(
        buildOpenCodeByokProviderConfig(
          {
            protocol: 'bedrock',
            apiKey: 'fixture-key',
            baseUrl: invalid,
          },
          model,
        ),
      ).toBeNull();
    }
    expect(
      buildOpenCodeByokProviderConfig(
        {
          protocol: 'bedrock',
          apiKey: 'fixture-key',
          baseUrl: 'https://bedrock-mantle.us-east-1.api.aws',
        },
        model,
      ),
    ).toBeNull();
  });

  it('requires the daemon operator to enable signing for keyless requests', () => {
    const provider = byokProviderFromCliOptions({ protocol: 'bedrock', keyless: true }, {});
    vi.stubEnv('OD_BEDROCK_IAM', undefined);
    expect(buildOpenCodeByokProviderConfig(provider, model)).toBeNull();
    vi.stubEnv('OD_BEDROCK_IAM', '1');
    expect(buildOpenCodeByokProviderConfig(provider, model)?.startBedrock).toBeTypeOf('function');
  });

  it('authorizes only the run token, binds the model and shuts down on close', async () => {
    const prepared = buildOpenCodeByokProviderConfig(
      {
        protocol: 'bedrock',
        apiKey: 'fixture-key',
        baseUrl,
      },
      model,
    )!;
    const stop = await prepared.startBedrock!();
    const config = prepared.config as {
      provider: Record<string, { options: { baseURL: string } }>;
    };
    const url = config.provider[BYOK_OPENCODE_PROVIDER_ID]!.options.baseURL + '/chat/completions';
    const token = prepared.env[BYOK_OPENCODE_API_KEY_ENV];
    const upstream = vi.fn(async () =>
      Response.json({
        output: { message: { content: [{ text: 'OK' }] } },
        stopReason: 'end_turn',
      }),
    );
    vi.stubGlobal('fetch', upstream);
    const send = (credential?: string, requested = model) =>
      localFetch(url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: requested, messages: [{ role: 'user', content: 'Reply OK' }] }),
      });
    try {
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1\/chat\/completions$/);
      expect(token).toBeTruthy();
      expect(token).not.toBe('fixture-key');
      expect((await send('wrong')).status).toBe(401);
      expect((await send(token, 'another-model')).status).toBe(400);
      expect(upstream).not.toHaveBeenCalled();
      expect(await (await send(token)).json()).toMatchObject({ choices: [{ message: { content: 'OK' } }] });
      expect(upstream).toHaveBeenCalledWith(
        baseUrl + '/model/us.amazon.nova-lite-v1%3A0/converse',
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer fixture-key' }),
        }),
      );
    } finally {
      stop();
    }
    await expect(send(token)).rejects.toThrow();
  });
});
