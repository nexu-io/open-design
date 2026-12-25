import type { ReadableStreamDefaultReader } from 'node:stream/web';
import { EventStreamCodec, getChunkedStream } from '@smithy/core/event-streams';
import { fromUtf8, toUtf8 } from '@smithy/core/serde';
import { finishReason, hasReasoningPrefix, responsesStop, toolCall, usage } from './reply.js';
import type { Wire } from './request.js';
import type { Route } from './route.js';

async function* bytes(reader: ReadableStreamDefaultReader<Uint8Array>) {
  while (true) {
    const result = await reader.read();
    if (result.done) return;
    yield result.value;
  }
}

async function* events(route: Route, source: AsyncIterable<Uint8Array>): AsyncGenerator<Wire> {
  if (route.api === 'invoke' || route.api === 'converse') {
    const codec = new EventStreamCodec(toUtf8, fromUtf8);
    for await (const frame of getChunkedStream(source)) {
      const { headers, body } = codec.decode(frame);
      if (headers[':message-type']?.value !== 'event') {
        throw new Error('Bedrock stream error: ' + String(headers[':exception-type']?.value ?? 'unknown'));
      }
      const payload = JSON.parse(toUtf8(body));
      if (route.api === 'converse') {
        yield { type: headers[':event-type']?.value, ...payload };
      } else {
        const native = JSON.parse(Buffer.from(payload.bytes, 'base64').toString('utf8'));
        if (route.nova) {
          const type = Object.keys(native)[0]!;
          yield { type, ...native[type] };
        } else yield native;
      }
    }
    return;
  }

  const decoder = new TextDecoder();
  let pending = '';
  for await (const chunk of source) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const value = line.slice(5).trim();
      if (value === '[DONE]') {
        yield { type: 'done' };
        return;
      }
      if (value) yield JSON.parse(value);
    }
  }
}

export async function* streamChunks(
  route: Route,
  reader: ReadableStreamDefaultReader<Uint8Array>,
): AsyncGenerator<Wire> {
  const indices = new Map<number, number>();
  const counts: Wire = {};
  let stop = 'stop';
  let ended = false;
  let prefix: string | null = hasReasoningPrefix(route) ? '' : null;
  const chunk = (delta: Wire, finish: string | null = null) => ({
    object: 'chat.completion.chunk',
    id: 'bedrock',
    created: Math.floor(Date.now() / 1000),
    model: route.model,
    choices: [{ index: 0, delta, finish_reason: finish }],
    ...(finish && Object.keys(counts).length ? { usage: usage(counts) } : {}),
  });

  try {
    for await (const event of events(route, bytes(reader))) {
      const type = event.type;
      if (event.error || type === 'response.failed' || type === 'error')
        throw new Error('Bedrock returned a stream error');
      Object.assign(counts, event.usage, event.message?.usage, event.response?.usage);
      if (type === 'done') {
        ended = true;
        continue;
      }
      if (route.api === 'chat') {
        const choice = event.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) {
          stop = choice.finish_reason;
          ended = true;
        }
        const delta = choice.delta ?? {};
        if (prefix !== null && delta.content) {
          prefix += delta.content;
          const start = prefix.trimStart();
          if ('<reasoning>'.startsWith(start)) continue;
          if (start.startsWith('<reasoning>')) {
            const end = start.indexOf('</reasoning>');
            if (end < 0) continue;
            delta.content = start.slice(end + '</reasoning>'.length).trimStart();
          } else delta.content = prefix;
          prefix = null;
        }
        if (Object.keys(delta).length) yield chunk(delta);
        continue;
      }

      const index = event.contentBlockIndex ?? event.index ?? event.output_index ?? 0;
      const block = event.start?.toolUse ?? event.content_block ?? event.item;
      if (
        block &&
        (type === 'contentBlockStart' ||
          (type === 'content_block_start' && block.type === 'tool_use') ||
          (type === 'response.output_item.added' && block.type === 'function_call'))
      ) {
        indices.set(index, indices.size);
        const call = toolCall(block.call_id ?? block.toolUseId ?? block.id, block.name, '');
        yield chunk({ tool_calls: [{ ...call, index: indices.get(index) }] });
      }
      if (type === 'response.output_text.delta' || type === 'response.refusal.delta') {
        yield chunk({ content: event.delta });
      }
      if ((type === 'content_block_delta' || type === 'contentBlockDelta') && event.delta?.text) {
        yield chunk({ content: event.delta.text });
      }
      const args =
        type === 'response.function_call_arguments.delta'
          ? event.delta
          : (event.delta?.toolUse?.input ?? event.delta?.partial_json);
      if (typeof args === 'string') {
        if (!indices.has(index)) throw new Error('Bedrock tool arguments have no call ID');
        yield chunk({ tool_calls: [{ index: indices.get(index), function: { arguments: args } }] });
      }
      if (type === 'message_delta') stop = event.delta?.stop_reason ?? stop;
      if (type === 'message_stop' || type === 'messageStop') {
        stop = event.stopReason ?? stop;
        ended = true;
      } else if (type === 'response.completed' || type === 'response.incomplete') {
        stop = responsesStop(event.response);
        ended = true;
      }
    }
    if (!ended) throw new Error('Bedrock stream ended before its final event');
    yield chunk({}, finishReason(stop, indices.size > 0));
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
