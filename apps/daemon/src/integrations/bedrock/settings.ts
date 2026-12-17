import { origin, type BedrockConfig } from './route.js';

export const DEFAULT_BEDROCK_URL = 'https://bedrock-runtime.us-east-1.amazonaws.com';

/** Only a regional AWS origin may receive a Bedrock key or a signed request. */
export function bedrockConfig(input: { baseUrl?: string; apiKey: string }): BedrockConfig {
  const url = (input.baseUrl?.trim() || DEFAULT_BEDROCK_URL).replace(/\/+$/, '');
  const mantleOpenAI = url.startsWith('https://bedrock-mantle.') && url.endsWith('/openai/v1');
  const base = mantleOpenAI ? url.slice(0, -'/openai/v1'.length) : url;
  const match = /^https:\/\/bedrock-(runtime|mantle)\.([a-z0-9-]+)\.(?:amazonaws\.com|api\.aws)$/.exec(base);
  if (!match) throw new Error('Enter a regional Bedrock Runtime or Mantle URL');
  const key = input.apiKey.trim();
  const config: BedrockConfig = {
    service: match[1] === 'runtime' ? 'runtime' : 'mantle',
    region: match[2]!,
    ...(mantleOpenAI ? { mantleOpenAI } : {}),
    auth: key ? { type: 'key', key } : { type: 'iam' },
  };
  if (origin(config) !== base) throw new Error('Invalid Bedrock service host');
  if (!key && process.env.OD_BEDROCK_IAM !== '1') {
    throw new Error('Enter a Bedrock API key or enable OD_BEDROCK_IAM=1 on the daemon');
  }
  return config;
}

/** Offer valid protocol prefixes with the account's exact ID, including profile prefixes. */
export function modelOptions(service: BedrockConfig['service'], ids: string[]) {
  return ids.flatMap((id) => {
    const runtime = service === 'runtime';
    const claude = id.includes('anthropic.claude');
    const nova = id.includes('amazon.nova-');
    const apis: string[] = [];
    if (runtime && !id.includes('openai.')) apis.push('converse');
    if (runtime && (claude || nova)) apis.push('invoke');
    if (claude) apis.push('messages');
    if (!claude && (!runtime || id.includes('openai.'))) {
      if (!runtime || id.includes('gpt-oss')) apis.push('chat');
      if (!runtime || !id.includes('gpt-oss')) apis.push('responses');
    }
    return apis.map((api) => ({ id: api + '/' + id, label: api + '/' + id }));
  });
}
