import { defaultProvider } from '@aws-sdk/credential-provider-node';
import { SignatureV4 } from '@smithy/signature-v4';
import { HttpRequest } from '@smithy/core/protocols';
import { Sha256 } from '@smithy/core/checksum';
import { origin, routeFor } from './route.js';
import type { BedrockConfig, Route } from './route.js';
import { completion } from './reply.js';
import { requestBody } from './request.js';
import type { Wire } from './request.js';
import { streamChunks } from './stream.js';

const credentials = defaultProvider();

export class BedrockError extends Error {
  constructor(
    readonly status: number,
    operation: string,
  ) {
    super('Bedrock ' + operation + ' failed (HTTP ' + status + ')');
  }
}

async function send(
  config: BedrockConfig,
  url: URL,
  signal?: AbortSignal,
  chat?: { route: Route; body: string; stream: boolean },
): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const method = chat ? 'POST' : 'GET';
  const api = chat?.route.api;
  if (chat?.stream) {
    headers.Accept =
      api === 'invoke' || api === 'converse' ? 'application/vnd.amazon.eventstream' : 'text/event-stream';
  }
  if (api === 'messages') headers['anthropic-version'] = '2023-06-01';

  if (config.auth.type === 'key') {
    const key = config.auth.key?.trim();
    if (!key) throw new Error('A Bedrock API key is required');
    if (api === 'messages') headers['x-api-key'] = key;
    else headers.Authorization = 'Bearer ' + key;
  } else if (config.auth.type === 'iam') {
    const signer = new SignatureV4({
      credentials,
      region: config.region,
      service: config.service === 'runtime' ? 'bedrock' : 'bedrock-mantle',
      sha256: Sha256,
    });
    const signed = await signer.sign(
      new HttpRequest({
        method,
        protocol: url.protocol,
        hostname: url.hostname,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        headers: { ...headers, host: url.host },
        body: chat?.body,
      }),
    );
    Object.assign(headers, signed.headers);
  } else {
    throw new Error('Select Bedrock API key or IAM authentication');
  }

  // Only generated regional URLs reach this function. Never follow a redirect with signed credentials.
  const fetchImpl = config.fetchImpl ?? globalThis.fetch;
  return fetchImpl(url.href, {
    method,
    headers,
    ...(chat ? { body: chat.body } : {}),
    ...(signal ? { signal } : {}),
    ...(config.dispatcher ? { dispatcher: config.dispatcher } : {}),
    redirect: 'error',
  });
}

export async function bedrockModels(config: BedrockConfig, signal?: AbortSignal): Promise<string[]> {
  const host = origin(config);
  const read = async (url: string, optional = false): Promise<Wire> => {
    const response = await send(config, new URL(url), signal);
    if (optional && response.status === 403) return {};
    if (!response.ok) throw new BedrockError(response.status, 'discovery');
    return (await response.json()) as Wire;
  };
  const ids = new Set<string>();
  if (config.service === 'mantle') {
    const payload = await read(host + '/v1/models');
    for (const row of payload.data ?? []) if (row.id) ids.add(row.id);
  } else {
    const base = 'https://bedrock.' + config.region + '.amazonaws.com';
    const payload = await read(base + '/foundation-models?byOutputModality=TEXT');
    for (const row of payload.modelSummaries ?? []) if (row.modelId) ids.add(row.modelId);
    const query = new URLSearchParams({ maxResults: '1000', type: 'SYSTEM_DEFINED' });
    while (true) {
      const profiles = await read(base + '/inference-profiles?' + query, true);
      for (const row of profiles.inferenceProfileSummaries ?? [])
        if (row.inferenceProfileId) ids.add(row.inferenceProfileId);
      if (!profiles.nextToken) break;
      query.set('nextToken', profiles.nextToken);
    }
  }
  return [...ids].sort();
}

async function start(config: BedrockConfig, input: Wire, signal?: AbortSignal) {
  const stream = input.stream === true;
  const route = routeFor(config, input.model, stream);
  const body = JSON.stringify(requestBody(route, input));
  const response = await send(config, route.url, signal, { route, body, stream });
  if (!response.ok) {
    await response.body?.cancel();
    throw new BedrockError(response.status, route.api);
  }
  return { response, route };
}

export async function bedrockChat(config: BedrockConfig, input: Wire, signal?: AbortSignal): Promise<Wire> {
  const { response, route } = await start(config, { ...input, stream: false }, signal);
  return completion(route, (await response.json()) as Wire);
}

export async function* bedrockStream(
  config: BedrockConfig,
  input: Wire,
  signal?: AbortSignal,
): AsyncGenerator<Wire> {
  const { response, route } = await start(config, { ...input, stream: true }, signal);
  if (!response.body) throw new Error('Empty Bedrock response');
  yield* streamChunks(route, response.body.getReader());
}
