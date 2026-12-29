import { createParser } from 'eventsource-parser';

const maxBytes = 4 * 1024 * 1024;

function invalid(): never {
  // Upstream errors and even JSON parse messages can include private text.
  throw new Error('Invalid adaptation completion stream');
}

// Text-only Chat Completions. Director tool calls use the non-streaming API.
export async function readCompletion(response: Response) {
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (mime !== 'text/event-stream') return response.json();
  if (!response.ok || !response.body) invalid();

  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0, content = '', stopped = false, done = false;
  const parser = createParser({
    maxBufferSize: maxBytes,
    onError: invalid,
    onEvent({ event, data }) {
      if (done || event === 'error') invalid();
      if (data.trim() === '[DONE]') {
        done = true;
        return;
      }
      let chunk;
      try { chunk = JSON.parse(data); } catch { invalid(); }
      if (chunk?.error != null || !Array.isArray(chunk?.choices)) invalid();
      // Some providers send a usage-only frame just before [DONE].
      if (!chunk.choices.length && chunk.usage) return;
      const choice = chunk.choices[0];
      if (stopped || chunk.choices.length !== 1 || !choice || (choice.index ?? 0) !== 0 || choice.error != null) invalid();
      const { delta, finish_reason: rawReason } = choice;
      const reason = typeof rawReason === 'string' && rawReason.trim() ? rawReason.trim().toLowerCase() : null;
      if (reason === 'length' || reason === 'max_tokens') throw new Error('Adapt output truncated');
      if (reason != null && reason !== 'stop') invalid();
      if (delta?.error != null || delta?.refusal || delta?.tool_calls || delta?.function_call) invalid();
      if (delta?.content != null) {
        if (typeof delta.content !== 'string') invalid();
        content += delta.content;
      }
      if (reason === 'stop') stopped = true;
    },
  });
  const reader = response.body.getReader();
  try {
    while (!done) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxBytes) throw new Error('Adapt completion stream too large');
      parser.feed(decoder.decode(part.value, { stream: true }));
    }
    parser.feed(decoder.decode());
    if (!stopped || !done || !content.trim()) throw new Error('Incomplete adaptation completion stream');
    return { choices: [{ message: { content }, finish_reason: 'stop' }] };
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function extractMessageContent(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) {
    return raw
      .map(part => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('');
  }
  return '';
}
