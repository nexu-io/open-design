import { bedrockStream } from '../../src/integrations/bedrock/client.js';
import type { Wire } from '../../src/integrations/bedrock/request.js';
import type { BedrockConfig } from '../../src/integrations/bedrock/route.js';

// Keep the same assistant history the tool loop would get from an ordinary reply.
export async function collectTurn(
  config: BedrockConfig,
  input: Wire,
  onText: (text: string) => void,
  signal?: AbortSignal,
) {
  const calls = new Map<number, Wire>();
  let text = '';
  let reason = '';
  let usage: Wire | undefined;
  for await (const chunk of bedrockStream(config, input, signal)) {
    const { delta, finish_reason: finish } = chunk.choices[0];
    if (finish) reason = finish;
    if (chunk.usage) usage = chunk.usage;
    if (delta.content) {
      text += delta.content;
      onText(delta.content);
    }
    for (const part of delta.tool_calls ?? []) {
      const index = part.index ?? 0;
      const call = calls.get(index) ?? { id: '', type: 'function', function: { name: '', arguments: '' } };
      if (part.id) call.id = part.id;
      if (part.function?.name) call.function.name += part.function.name;
      if (part.function?.arguments) call.function.arguments += part.function.arguments;
      calls.set(index, call);
    }
  }
  const tools = [...calls.values()];
  for (const call of tools) {
    if (!call.id || !call.function.name || reason === 'length' || reason === 'content_filter') {
      throw new Error('Incomplete Bedrock tool call');
    }
    const args = JSON.parse(call.function.arguments || '{}');
    if (!args || typeof args !== 'object' || Array.isArray(args))
      throw new Error('Invalid Bedrock tool arguments');
  }
  const message = { role: 'assistant', content: text, ...(tools.length ? { tool_calls: tools } : {}) };
  return { choices: [{ message, finish_reason: reason }], usage };
}
