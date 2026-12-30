import assert from 'node:assert/strict';
import test from 'node:test';
import { createHttpLlmBrainPort } from '../src/personal-agent/llm-client.ts';
import { odiTurnModelId } from '../studio/src/motion/personal-agent/odiTurnModel.ts';

test('Odi removes only the Pilot provider and leaves default model discovery to the gateway', () => {
  assert.equal(odiTurnModelId('vendor/org/model'), 'org/model');
  assert.equal(odiTurnModelId('plain-id'), 'plain-id');
  assert.equal(odiTurnModelId('default'), undefined);
  assert.equal(odiTurnModelId(), undefined);
});

test('Odi sends the public Pilot model ID to AMR Link for both replies and conversation summaries', async () => {
  const requests: Array<{ url: string; model: string }> = [];
  const brain = createHttpLlmBrainPort(
    () => ({
      protocol: 'openai', provider: 'amr', authMode: 'internal-token',
      baseUrl: 'https://link.example.test/v1', apiKey: 'test-token', model: 'fallback',
    }),
    async (url, init) => {
      requests.push({ url: String(url), model: JSON.parse(String(init?.body)).model });
      return Response.json({ choices: [{ message: { role: 'assistant', content: 'ok' } }] });
    },
    { cloudMode: true },
  );
  const request = {
    owner: { workspaceId: 'workspace', ownerId: 'user' },
    instructions: 'Reply briefly.',
    userText: 'Hello',
    preferredModel: odiTurnModelId('anthropic/claude-sonnet-5.6'),
  };
  await brain.runTurn({
    ...request, contextBlock: '', history: [], tools: [],
    async executeTool() { throw new Error('Unexpected tool call'); },
  });
  await brain.summarize!(request);
  const expected = { url: 'https://link.example.test/v1/chat/completions', model: 'claude-sonnet-5.6' };
  assert.deepEqual(requests, [expected, expected]);
});
