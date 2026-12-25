export type BedrockConfig = {
  service: 'runtime' | 'mantle';
  region: string;
  // Node's fetch supports a dispatcher. DOM-only builds lack this extension.
  dispatcher?: RequestInit[Extract<keyof RequestInit, 'dispatcher'>];
  fetchImpl?: typeof globalThis.fetch;
  auth: { type: 'key'; key: string } | { type: 'iam' };
  /** Some Mantle models use /openai/v1 rather than /v1. */
  mantleOpenAI?: boolean;
};

export type Api = 'chat' | 'responses' | 'messages' | 'invoke' | 'converse';
export type Route = {
  api: Api;
  model: string;
  nova: boolean;
  runtime: boolean;
  url: URL;
};

export function origin(config: BedrockConfig): string {
  if (!/^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/.test(config.region))
    throw new Error('Enter an AWS Region such as us-east-1');
  if (config.service === 'runtime') return 'https://bedrock-runtime.' + config.region + '.amazonaws.com';
  if (config.service === 'mantle') return 'https://bedrock-mantle.' + config.region + '.api.aws';
  throw new Error('Unknown Bedrock service');
}

function defaultApi(runtime: boolean, id: string): Api {
  if (!runtime || id.startsWith('openai.gpt-oss-')) return 'chat';
  return /^(?:us\.|global\.)?openai\./.test(id) ? 'responses' : 'converse';
}

export function routeFor(config: BedrockConfig, id: string, stream: boolean): Route {
  const runtime = config.service === 'runtime';
  const match = /^(invoke|converse|chat|messages|responses)\//.exec(id);
  const api = match ? (match[1] as Api) : defaultApi(runtime, id);
  const model = match ? id.slice(match[0].length) : id;
  if (!model?.trim() || model === '.' || model === '..') throw new Error('Missing Bedrock model ID');
  const nova = api === 'invoke' && model.includes('amazon.nova-');
  let path: string;

  if (api === 'invoke' || api === 'converse') {
    if (!runtime) throw new Error('InvokeModel and Converse require Bedrock Runtime');
    if (api === 'invoke' && !nova && !model.includes('anthropic.') && !model.startsWith('arn:')) {
      throw new Error('Invoke accepts Claude or Nova. Use Converse for other model families.');
    }
    const action = stream ? (api === 'invoke' ? 'invoke-with-response-stream' : 'converse-stream') : api;
    path = '/model/' + encodeURIComponent(model) + '/' + action;
  } else if (api === 'messages') {
    path = '/anthropic/v1/messages';
  } else {
    const hostedGpt = /^openai\.gpt-(?:[56](?:[.-]|$)|daybreak-)/.test(model);
    const base = runtime || config.mantleOpenAI || hostedGpt ? '/openai/v1/' : '/v1/';
    path = base + (api === 'responses' ? 'responses' : 'chat/completions');
  }
  return { api, model, nova, runtime, url: new URL(origin(config) + path) };
}
