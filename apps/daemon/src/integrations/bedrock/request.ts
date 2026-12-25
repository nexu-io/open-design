import type { Route } from './route.js';

// JSON at the boundary with the Chat Completions client and model-specific APIs.
export type Wire = Record<string, any>;

function imageData(url: string) {
  const match = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(url);
  if (!match) throw new Error('Use an inline PNG, JPEG, GIF or WebP for this Bedrock API');
  return { format: match[1]!, data: match[2]!.replace(/\s/g, '') };
}

function textOf(content: string | Wire[] | undefined) {
  return typeof content === 'string'
    ? content
    : (content ?? [])
        .map((p) => p.text)
        .filter(Boolean)
        .join('\n');
}

function parts(content: string | Wire[] | null, converse: boolean): Wire[] {
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : (content ?? []);
  const result: Wire[] = [];
  for (const block of blocks) {
    if (block.text) result.push(converse ? { text: block.text } : { type: 'text', text: block.text });
    if (block.type !== 'image_url') continue;
    const { format, data } = imageData(block.image_url?.url);
    result.push(
      converse
        ? { image: { format, source: { bytes: data } } }
        : { type: 'image', source: { type: 'base64', media_type: 'image/' + format, data } },
    );
  }
  return result;
}

function nativeMessages(chat: Wire, converse: boolean): Wire {
  const system: string[] = [];
  const messages: Wire[] = [];

  for (const item of chat.messages) {
    if (item.role === 'system' || item.role === 'developer') {
      const text = textOf(item.content);
      if (text) system.push(text);
      continue;
    }
    const role = item.role === 'tool' ? 'user' : item.role;
    let content = parts(item.content, converse);
    if (item.role === 'tool') {
      content = [
        converse
          ? { toolResult: { toolUseId: item.tool_call_id, content } }
          : { type: 'tool_result', tool_use_id: item.tool_call_id, content },
      ];
    }
    for (const call of item.tool_calls ?? []) {
      const args = call.function.arguments || '{}';
      const spec = { name: call.function.name, input: typeof args === 'string' ? JSON.parse(args) : args };
      content.push(
        converse ? { toolUse: { toolUseId: call.id, ...spec } } : { type: 'tool_use', id: call.id, ...spec },
      );
    }
    if (!content.length) continue;
    const previous = messages[messages.length - 1];
    if (previous && previous.role === role) previous.content.push(...content);
    else messages.push({ role, content });
  }
  const body: Wire = { messages };
  if (system.length) body.system = converse ? [{ text: system.join('\n\n') }] : system.join('\n\n');

  if (chat.tools?.length && chat.tool_choice !== 'none') {
    const tools = chat.tools.map(({ function: fn }: Wire) => {
      const definition = { name: fn.name, description: fn.description || fn.name };
      const schema = fn.parameters ?? { type: 'object', properties: {} };
      return converse
        ? { toolSpec: { ...definition, inputSchema: { json: schema } } }
        : { ...definition, input_schema: schema };
    });
    const target = converse ? (body.toolConfig = { tools } as Wire) : body;
    target.tools = tools;
    const field = converse ? 'toolChoice' : 'tool_choice';
    if (chat.tool_choice === 'required') target[field] = converse ? { any: {} } : { type: 'any' };
    const name = chat.tool_choice?.function?.name;
    if (name) target[field] = converse ? { tool: { name } } : { type: 'tool', name };
  }
  return body;
}

function responses(chat: Wire): Wire {
  const input: Wire[] = [];
  for (const item of chat.messages) {
    const { role, content } = item;
    if (role === 'tool') {
      input.push({ type: 'function_call_output', call_id: item.tool_call_id, output: textOf(content) });
      continue;
    }
    if (content) {
      input.push({
        role,
        content: Array.isArray(content)
          ? content.map((part) =>
              part.type === 'image_url'
                ? { type: 'input_image', image_url: part.image_url.url }
                : { type: role === 'assistant' ? 'output_text' : 'input_text', text: part.text },
            )
          : content,
      });
    }
    for (const call of item.tool_calls ?? []) {
      input.push({
        type: 'function_call',
        call_id: call.id,
        name: call.function.name,
        arguments: call.function.arguments,
      });
    }
  }
  const body: Wire = { input, store: false };
  if (chat.tools?.length) {
    body.tools = chat.tools.map((tool: Wire) => ({ type: 'function', strict: false, ...tool.function }));
    const choice = chat.tool_choice;
    if (choice)
      body.tool_choice = choice.function ? { type: 'function', name: choice.function.name } : choice;
  }
  if (chat.response_format) {
    const format = chat.response_format;
    body.text = { format: format.json_schema ? { type: 'json_schema', ...format.json_schema } : format };
  }
  return body;
}

export function requestBody(route: Route, chat: Wire): Wire {
  const { api, model, nova } = route;
  const stream = chat.stream === true;
  const budget = chat.max_completion_tokens ?? chat.max_tokens;
  if (api === 'chat') {
    const body: Wire = { ...chat, model, stream };
    delete body.max_tokens;
    if (budget) body.max_completion_tokens = budget;
    return body;
  }
  if (api === 'responses') {
    const body = responses(chat);
    if (budget) body.max_output_tokens = Math.max(budget, 16);
    return { ...body, model, stream };
  }
  const converse = nova || api === 'converse';
  const body = nativeMessages(chat, converse);
  if (converse) {
    const config: Wire = {};
    if (budget) config.maxTokens = budget;
    if (chat.temperature != null) config.temperature = chat.temperature;
    if (chat.top_p != null) config.topP = chat.top_p;
    if (chat.stop) config.stopSequences = [chat.stop].flat();
    if (Object.keys(config).length) body.inferenceConfig = config;
    if (nova) body.schemaVersion = 'messages-v1';
  } else {
    body.max_tokens = budget || 4096;
    if (chat.stop) body.stop_sequences = [chat.stop].flat();
    if (api === 'invoke') body.anthropic_version = 'bedrock-2023-05-31';
    else Object.assign(body, { model, stream });
  }
  return body;
}
