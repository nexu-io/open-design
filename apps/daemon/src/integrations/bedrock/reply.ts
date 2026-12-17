import type { Route } from './route.js';
import type { Wire } from './request.js';

export function finishReason(reason: string | undefined, tools: boolean) {
  if (['max_tokens', 'max_output_tokens', 'length', 'model_context_window_exceeded'].includes(reason ?? ''))
    return 'length';
  if (['content_filter', 'content_filtered', 'guardrail_intervened', 'refusal'].includes(reason ?? ''))
    return 'content_filter';
  return tools || reason === 'tool_calls' || reason === 'tool_use' ? 'tool_calls' : 'stop';
}

export function usage(data: Wire = {}) {
  const prompt = data.inputTokens ?? data.input_tokens ?? data.prompt_tokens ?? 0;
  const answer = data.outputTokens ?? data.output_tokens ?? data.completion_tokens ?? 0;
  return { prompt_tokens: prompt, completion_tokens: answer, total_tokens: prompt + answer };
}

export function toolCall(id: string, name: string, args: string) {
  return { id, type: 'function', function: { name, arguments: args } };
}

export function responsesStop(data: Wire): string {
  if (data.status === 'completed') return 'stop';
  if (data.status === 'incomplete') return data.incomplete_details?.reason ?? 'length';
  throw new Error('Bedrock Responses did not complete');
}

export function hasReasoningPrefix(route: Route) {
  return route.runtime && route.api === 'chat' && route.model.startsWith('openai.gpt-oss-');
}

export function completion(route: Route, data: Wire): Wire {
  if (data.error) throw new Error('Bedrock returned an error');
  if (route.api === 'chat') {
    if (hasReasoningPrefix(route)) {
      for (const choice of data.choices ?? []) {
        const msg = choice.message;
        if (typeof msg?.content === 'string' && msg.content.trimStart().startsWith('<reasoning>')) {
          const end = msg.content.indexOf('</reasoning>');
          msg.content = end < 0 ? '' : msg.content.slice(end + '</reasoning>'.length).trimStart();
        }
      }
    }
    return data;
  }

  let blocks: Wire[];
  let stop: string;
  if (route.api === 'responses') {
    blocks = data.output;
    stop = responsesStop(data);
  } else if (route.api === 'converse' || route.nova) {
    blocks = data.output.message.content;
    stop = data.stopReason;
  } else {
    blocks = data.content;
    stop = data.stop_reason;
  }

  const calls = [];
  let content = '';
  for (const block of blocks) {
    if (block.type === 'message') {
      for (const part of block.content) content += part.text ?? part.refusal ?? '';
    } else if (block.type === 'function_call') {
      calls.push(toolCall(block.call_id, block.name, block.arguments));
    } else if (block.type === 'tool_use') {
      calls.push(toolCall(block.id, block.name, JSON.stringify(block.input)));
    } else if (block.toolUse) {
      const call = block.toolUse;
      calls.push(toolCall(call.toolUseId, call.name, JSON.stringify(call.input)));
    } else if (block.text) content += block.text;
  }
  const message = { role: 'assistant', content, ...(calls.length ? { tool_calls: calls } : {}) };
  return {
    id: data.id ?? 'bedrock',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: route.model,
    usage: usage(data.usage),
    choices: [{ index: 0, message, finish_reason: finishReason(stop, calls.length > 0) }],
  };
}
