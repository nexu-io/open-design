import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readCompletion } from './completion.ts';

function stream(text: string, width = Infinity) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + width));
      offset += width;
    },
  }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

const event = (data: unknown) => 'data: ' + JSON.stringify(data) + '\r\n\r\n';
const frame = (delta: object, reason: string | null = null) =>
  event({ choices: [{ index: 0, delta, finish_reason: reason }] });
const stop = frame({}, 'stop');
const done = 'data: [DONE]\n\n';

it('joins split UTF-8, CRLF and content chunks without exposing reasoning or usage', async () => {
  const text = ': ping\r\n\r\n' + frame({ role: 'assistant', content: null }) + frame({ reasoning_content: 'private' }) +
    frame({ content: '{"line":"你' }) + frame({ content: '好。"}', reasoning: 'private' }, 'stop') +
    event({ choices: [], usage: { completion_tokens: 4 } }) + done;
  assert.deepEqual(await readCompletion(stream(text, 1)), {
    choices: [{ message: { content: '{"line":"你好。"}' }, finish_reason: 'stop' }],
  });
});

it('preserves the complete JSON response for non-streaming clients', async () => {
  const payload = { id: 'completion', choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }], usage: { total_tokens: 9 } };
  assert.deepEqual(await readCompletion(Response.json(payload)), payload);
});

it('rejects hidden provider errors and invalid events even after valid text, without leaking data', async () => {
  for (const bad of [
    event({ error: { message: 'private' }, choices: [] }), 'event: error\n' + frame({ content: 'private' }),
    frame({ error: 'private' }), frame({ refusal: 'private' }), frame({ tool_calls: [{}] }),
    'data: private malformed json\n\n', frame({}, 'content_filter'),
  ]) {
    await assert.rejects(readCompletion(stream(frame({ content: '{}' }) + bad + stop + done, 7)),
      { message: 'Invalid adaptation completion stream' });
  }
});

it('never accepts a truncated result, missing finish marker or reasoning alone', async () => {
  const text = frame({ content: '{}' });
  for (const reason of ['length', 'max_tokens']) {
    await assert.rejects(readCompletion(stream(text + frame({}, reason) + done)), /truncated/);
  }
  for (const partial of [text, text + done, text + stop, text + stop + 'data: [DON', frame({ reasoning: 'private' }) + stop + done]) {
    await assert.rejects(readCompletion(stream(partial)), /Incomplete/);
  }
});

it('bounds all incoming bytes, including comments and ignored reasoning', async () => {
  const text = ':' + 'x'.repeat(4 * 1024 * 1024) + '\n\n' + frame({ content: '{}' }) + stop + done;
  await assert.rejects(readCompletion(stream(text, 65536)), /too large/);
});
