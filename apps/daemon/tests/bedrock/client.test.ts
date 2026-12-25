import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventStreamCodec } from '@smithy/core/event-streams';
import { fromUtf8, toUtf8 } from '@smithy/core/serde';
import { bedrockChat, bedrockModels, bedrockStream } from '../../src/integrations/bedrock/client.js';
import { collectTurn } from './collect.js';
import { requestBody } from '../../src/integrations/bedrock/request.js';
import { routeFor, type BedrockConfig } from '../../src/integrations/bedrock/route.js';

const runtime: BedrockConfig = {
  region: 'us-west-2',
  service: 'runtime',
  auth: { type: 'key', key: 'fixture' },
};
const mantle: BedrockConfig = { ...runtime, service: 'mantle' };
const messages = [{ role: 'user', content: 'Hello' }];
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock.mockReset());
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test-access');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test-secret');
  vi.stubEnv('AWS_SESSION_TOKEN', 'temporary');
  vi.stubEnv('AWS_PROFILE', undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Bedrock routing', () => {
  it.each([
    [runtime, 'invoke/anthropic.fixture:0', '/model/anthropic.fixture%3A0/invoke'],
    [runtime, 'converse/amazon.fixture:0', '/model/amazon.fixture%3A0/converse'],
    [runtime, 'messages/anthropic.fixture', '/anthropic/v1/messages'],
    [runtime, 'responses/openai.fixture', '/openai/v1/responses'],
    [runtime, 'chat/openai.fixture', '/openai/v1/chat/completions'],
    [mantle, 'messages/anthropic.fixture', '/anthropic/v1/messages'],
    [mantle, 'responses/openai.fixture', '/v1/responses'],
    [mantle, 'responses/openai.gpt-5.4', '/openai/v1/responses'],
    [mantle, 'chat/openai.gpt-6.2-astra', '/openai/v1/chat/completions'],
    [mantle, 'chat/openai.fixture', '/v1/chat/completions'],
  ] as const)('routes each auth mode to %s %s', async (config, model, path) => {
    const data = {
      output: model.startsWith('responses/')
        ? [{ type: 'message', content: [{ text: 'OK' }] }]
        : { message: { content: [{ text: 'OK' }] } },
      content: [{ type: 'text', text: 'OK' }],
      choices: [{ message: { content: 'OK' } }],
      status: 'completed',
      stop_reason: 'end_turn',
      stopReason: 'end_turn',
    };
    fetchMock.mockImplementation(async () => Response.json(data));
    for (const auth of [config.auth, { type: 'iam' } as const]) {
      const reply = await bedrockChat({ ...config, auth }, { model, messages, max_tokens: 45 });
      expect(reply.choices[0].message.content).toBe('OK');
    }
    const [key = [], signed = []] = fetchMock.mock.calls;
    const host =
      config.service === 'runtime'
        ? 'bedrock-runtime.us-west-2.amazonaws.com'
        : 'bedrock-mantle.us-west-2.api.aws';
    expect(key[0]).toBe('https://' + host + path);
    expect(signed[0]).toBe(key[0]);
    expect(signed[1].body).toBe(key[1].body);
    expect(key[1].redirect).toBe('error');
    const headers = new Headers(key[1].headers);
    if (model.startsWith('messages/')) {
      expect(headers.get('x-api-key')).toBe('fixture');
      expect(headers.has('authorization')).toBe(false);
    } else expect(headers.get('authorization')).toBe('Bearer fixture');
    const aws = new Headers(signed[1].headers);
    expect(aws.get('x-amz-security-token')).toBe('temporary');
    expect(aws.get('authorization')).toContain(
      '/us-west-2/' + (config.service === 'runtime' ? 'bedrock' : 'bedrock-mantle') + '/aws4_request',
    );
    expect(aws.has('x-api-key')).toBe(false);
    const payload = JSON.parse(key[1].body);
    if (model.startsWith('responses/'))
      expect(payload).toMatchObject({ store: false, max_output_tokens: 45 });
    if (model.startsWith('invoke/')) expect(payload.anthropic_version).toBe('bedrock-2023-05-31');
  });

  it('does not send credentials to an arbitrary endpoint or use an unsupported route', async () => {
    await expect(
      bedrockChat({ ...runtime, region: 'us-west-2.example/path' }, { model: 'chat/x', messages }),
    ).rejects.toThrow();
    await expect(bedrockChat(mantle, { model: 'converse/x', messages })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    const arn = 'arn:aws:bedrock:us-west-2:123456789012:inference-profile/name:1';
    expect(routeFor(runtime, 'converse/' + arn, true).url.href).toContain(
      'profile%2Fname%3A1/converse-stream',
    );
  });

  it('keeps tool history and the inline image on native routes', () => {
    const call = { id: 'call-a', function: { name: 'locate', arguments: '{"city":"Paris"}' } };
    const input = {
      messages: [
        { role: 'system', content: 'system' },
        { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,YQ==' } }] },
        { role: 'assistant', tool_calls: [call] },
        { role: 'tool', tool_call_id: 'call-a', content: 'France' },
      ],
    };
    const request = requestBody(routeFor(runtime, 'converse/amazon.model', false), input);
    expect(request.messages[0].content[0].image.source.bytes).toBe('YQ==');
    expect(request.messages[1].content[0].toolUse.input.city).toBe('Paris');
    expect(request.messages[2].content[0].toolResult.toolUseId).toBe('call-a');
    const anthropic = requestBody(routeFor(mantle, 'messages/anthropic.model', false), input);
    expect(anthropic.messages[0].content[0].source.media_type).toBe('image/png');
    expect(anthropic.messages[2].content[0].tool_use_id).toBe('call-a');
  });

  it.each(['converse/amazon.fixture', 'invoke/anthropic.fixture'])(
    'decodes split event frames from %s',
    async (model) => {
      const codec = new EventStreamCodec(toUtf8, fromUtf8);
      const frame = (type: string, body: object) =>
        codec.encode({
          headers: {
            ':message-type': { type: 'string', value: 'event' },
            ':event-type': { type: 'string', value: type },
          },
          body: fromUtf8(JSON.stringify(body)),
        });
      const chunk = (data: object) =>
        frame('chunk', { bytes: Buffer.from(JSON.stringify(data)).toString('base64') });
      const parts = model.startsWith('invoke/')
        ? [chunk({ type: 'content_block_delta', delta: { text: '蓝' } }), chunk({ type: 'message_stop' })]
        : [
            frame('contentBlockDelta', { delta: { text: '蓝' } }),
            frame('messageStop', { stopReason: 'end_turn' }),
          ];
      const stream = new ReadableStream({
        start(c) {
          for (const part of parts) for (const byte of part) c.enqueue(Uint8Array.of(byte));
          c.close();
        },
      });
      fetchMock.mockResolvedValue(new Response(stream));
      const answer = await collectTurn(runtime, { model, messages }, () => {});
      expect(answer.choices[0]!.message.content).toBe('蓝');
      expect(fetchMock.mock.calls[0]![0]).toContain(
        model.startsWith('invoke/') ? '/invoke-with-response-stream' : '/converse-stream',
      );
    },
  );

  it('preserves the call id and split arguments in Responses and rejects a partial call', async () => {
    const events = [
      {
        type: 'response.output_item.added',
        output_index: 2,
        item: { type: 'function_call', call_id: 'call-1', name: 'locate' },
      },
      { type: 'response.function_call_arguments.delta', output_index: 2, delta: '{"city":' },
      { type: 'response.function_call_arguments.delta', output_index: 2, delta: '"Paris"}' },
      { type: 'response.completed', response: { status: 'completed' } },
    ];
    const reply = (entries: object[]) =>
      new Response(entries.map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(''));
    fetchMock.mockResolvedValueOnce(reply(events)).mockResolvedValueOnce(reply(events.slice(0, 2)));
    const input = { model: 'responses/model', messages };
    const result = await collectTurn(mantle, input, () => {});
    expect(result.choices[0]!.message.tool_calls?.[0]).toMatchObject({
      id: 'call-1',
      function: { name: 'locate', arguments: '{"city":"Paris"}' },
    });
    await expect(collectTurn(mantle, input, () => {})).rejects.toThrow(/ended/);
  });

  it('hides a split Runtime GPT-OSS reasoning prefix', async () => {
    const contents = ['<reas', 'oning>hidden</reas', 'oning>visible'];
    fetchMock.mockResolvedValue(
      new Response(
        contents
          .map((content) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n')
          .join('') + 'data: [DONE]\n\n',
      ),
    );
    const chunks = [];
    for await (const item of bedrockStream(runtime, { model: 'chat/openai.gpt-oss-20b-1:0', messages }))
      chunks.push(item);
    expect(chunks[0]!.choices[0].delta.content).toBe('visible');
    expect(JSON.stringify(chunks)).not.toContain('hidden');
  });

  it('lists foundation models and system inference profiles without conflating their IDs', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ modelSummaries: [{ modelId: 'base' }] }))
      .mockResolvedValueOnce(
        Response.json({ inferenceProfileSummaries: [{ inferenceProfileId: 'us.base' }] }),
      );
    expect(await bedrockModels(runtime)).toEqual(['base', 'us.base']);
  });
});
