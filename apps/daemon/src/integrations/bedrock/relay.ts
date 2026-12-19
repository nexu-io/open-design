import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { BedrockError, bedrockChat, bedrockStream } from './client.js';
import type { BedrockConfig } from './route.js';
import type { Wire } from './request.js';

/**
 * OpenCode runs in a separate process with a Chat Completions provider.
 * Bind one capability to one model and the lifetime of that child. AWS
 * credentials and the choice of AWS host stay in the parent process.
 */
export async function startBedrockRelay(config: BedrockConfig, model: string) {
  const token = randomBytes(32).toString('hex');
  const server = createServer(async (req, res) => {
    const fail = (status: number, message: string) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message } }));
    };
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return fail(404, 'Unknown request');
    if (req.headers.authorization !== 'Bearer ' + token) return fail(401, 'Invalid run token');

    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const { signal } = controller;
    try {
      const buffers: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 32 * 1024 * 1024) return fail(413, 'Bedrock input exceeds 32 MiB');
        buffers.push(chunk);
      }
      const input: Wire = JSON.parse(Buffer.concat(buffers).toString('utf8'));
      if (input.model !== model || !Array.isArray(input.messages))
        return fail(400, 'Invalid model or messages');
      if (input.stream !== true) {
        const result = await bedrockChat(config, input, signal);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(result));
        return;
      }
      res.setHeader('content-type', 'text/event-stream');
      for await (const chunk of bedrockStream(config, input, signal)) {
        if (!res.write('data: ' + JSON.stringify(chunk) + '\n\n')) await once(res, 'drain', { signal });
      }
      res.end('data: [DONE]\n\n');
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      if (error instanceof BedrockError) return fail(error.status, error.message);
      if (error instanceof SyntaxError) return fail(400, 'Invalid JSON');
      fail(502, 'Bedrock request failed. Check credentials, model, API and region.');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Unable to bind Bedrock relay');
  return {
    baseURL: 'http://127.0.0.1:' + address.port + '/v1',
    token,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
