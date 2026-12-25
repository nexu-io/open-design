/** Opt-in, billable check. Nothing from the model, input or credentials is logged. */
import { bedrockModels } from '../../src/integrations/bedrock/client.js';
import { bedrockConfig } from '../../src/integrations/bedrock/settings.js';
import type { Wire } from '../../src/integrations/bedrock/request.js';
import {
  buildOpenCodeByokProviderConfig,
  BYOK_OPENCODE_PROVIDER_ID,
  BYOK_OPENCODE_API_KEY_ENV,
} from '../../src/runtimes/byok-opencode.js';

async function readCompletion(response: Response, stream: boolean): Promise<Wire> {
  if (!response.ok) throw new Error('Bedrock proxy failed (HTTP ' + response.status + ')');
  if (!stream) return (await response.json()) as Wire;
  const events = (await response.text())
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => line.slice(6));
  if (events.pop() !== '[DONE]') throw new Error('Missing end of stream');
  const message: Wire = { content: '', tool_calls: [] };
  let finish = '';
  for (const data of events) {
    const choice = JSON.parse(data).choices[0];
    if (choice.finish_reason) finish = choice.finish_reason;
    message.content += choice.delta.content ?? '';
    for (const part of choice.delta.tool_calls ?? []) {
      const tool = (message.tool_calls[part.index] ??= { function: { name: '', arguments: '' } });
      if (part.id) tool.id = part.id;
      tool.function.name += part.function?.name ?? '';
      tool.function.arguments += part.function?.arguments ?? '';
    }
  }
  if (!finish || (message.tool_calls.length && finish !== 'tool_calls'))
    throw new Error('Missing finish reason');
  return { choices: [{ message }] };
}

async function run() {
  const [service = '', api = ''] = (process.env.BEDROCK_TEST_SURFACE ?? '').split('-');
  const mode = process.env.BEDROCK_TEST_MODE ?? 'text';
  const model = process.env.BEDROCK_TEST_MODEL;
  const stream = process.env.BEDROCK_TEST_STREAM === '1';
  const key = process.env.AWS_BEARER_TOKEN_BEDROCK;
  if (
    !model ||
    !['runtime', 'mantle'].includes(service) ||
    !['chat', 'responses', 'messages', 'converse', 'invoke'].includes(api)
  ) {
    throw new Error('Select a service, API and model');
  }
  const baseUrl =
    service === 'mantle'
      ? 'https://bedrock-mantle.us-east-1.api.aws'
      : 'https://bedrock-runtime.us-east-1.amazonaws.com';
  const provider = { protocol: 'bedrock' as const, baseUrl, apiKey: key ?? '' };
  const config = bedrockConfig(provider);
  const signal = AbortSignal.timeout(45000);
  if (mode === 'list') {
    if (!(await bedrockModels(config, signal)).includes(model)) throw new Error('Model missing from catalog');
    return;
  }
  const input: Wire = {
    model: api + '/' + model,
    max_tokens: mode === 'tool' && ['chat', 'responses'].includes(api) ? 512 : 128,
    messages: [{ role: 'user', content: 'Reply only OK.' }],
  };
  if (mode === 'tool') {
    input.messages[0].content = 'Call the locate tool once with {"city":"Paris"}. Do not answer in words.';
    input.tools = [
      {
        type: 'function',
        function: {
          name: 'locate',
          description: 'Locate a city',
          parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
        },
      },
    ];
  } else if (mode === 'image') {
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAQUlEQVR4nO3OQQ0AMBAEofNvupWx8yBBAHf3YvYDISEhoZj9QEhISChmPxASEhKK2Q+EhISEYvYDISEhoZj9oB368AX3eWaj93YAAAAASUVORK5CYII=';
    input.messages[0].content = [
      { type: 'text', text: 'Reply in one word with the main color shown.' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,' + png } },
    ];
  }
  const prepared = buildOpenCodeByokProviderConfig(provider, input.model);
  if (!prepared?.startBedrock) throw new Error('Bedrock provider was not configured');
  const stop = await prepared.startBedrock();
  let result: Wire;
  try {
    const url = (prepared.config as Wire).provider[BYOK_OPENCODE_PROVIDER_ID].options.baseURL;
    const response = await fetch(url + '/chat/completions', {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + prepared.env[BYOK_OPENCODE_API_KEY_ENV],
      },
      body: JSON.stringify({ ...input, stream }),
    });
    result = await readCompletion(response, stream);
  } finally {
    stop();
  }
  const message = result.choices[0].message;
  if (mode === 'tool') {
    const call = message.tool_calls?.[0]?.function;
    if (call?.name !== 'locate' || JSON.parse(call.arguments).city !== 'Paris')
      throw new Error('Unexpected tool call');
  } else {
    const answer = String(message.content ?? '').toLowerCase();
    if (stream && !answer) throw new Error('Missing streamed text');
    if (!answer.includes(mode === 'image' ? 'blue' : 'ok') || answer.includes('<reasoning>'))
      throw new Error('Unexpected answer');
  }
}

run()
  .then(() => console.log('Bedrock check passed'))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : 'Bedrock request failed');
    process.exitCode = 1;
  });
