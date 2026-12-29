import type { ChatMessage, ChatToolCall, ChatToolDefinition } from '../providers/atlascloud.ts';

// Character budgets cover tool traffic only. The current turn, including user
// decisions, lives outside this window and survives every history reduction.
const RESULT_CHARS = 4096;
const WINDOW_CHARS = 24_000;
type Data = Record<string, unknown>;
const record = (value: unknown): Data =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {};
const clipped = (value: string, max: number) => value.length <= max ? value : value.slice(0, max) + '…';

export const READ_TOOL_RESULT: ChatToolDefinition = {
  type: 'function',
  function: {
    name: 'read_tool_result',
    description: 'Read a page of a partial JSON result from this turn without repeating the action. Use readMore.callId and nextOffset.',
    parameters: {
      type: 'object',
      properties: { callId: { type: 'string' }, offset: { type: 'integer', minimum: 0 } },
      required: ['callId'],
    },
  },
};

// Shrink individual contracts before dropping choices. The complete result
// remains available via readMore, including voices and resolution profiles.
function modelPreview(value: unknown, chars: number): Data | undefined {
  const source = record(value);
  const rows = Array.isArray(value) ? value : source.models;
  if (!Array.isArray(rows) || rows.length < 2) return;
  const meta = {
    totalCount: source.totalCount ?? rows.length, availableCount: source.availableCount,
    unavailableCount: source.unavailableCount, partial: true, originalChars: chars,
  };
  const models = rows.map(item => {
    const { id, providerId, modality, available, isUserDefault, costTier, supportedModes,
      supportsReferenceImages, supportsFirstLastFrame, supportsAudioOutput } = record(item);
    return { id, providerId, modality, available, isUserDefault, costTier, supportedModes,
      supportsReferenceImages, supportsFirstLastFrame, supportsAudioOutput };
  });
  const key = Array.isArray(value) ? 'items' : 'models';
  const budget = RESULT_CHARS - 256;
  const detailed = { ...meta, [key]: models };
  if (JSON.stringify(detailed).length <= budget) return detailed;

  const choices: Data[] = [];
  let remaining = budget - JSON.stringify({ ...meta, [key]: [] }).length;
  for (const { id, providerId, modality, available, isUserDefault } of models) {
    const choice = { id, providerId, modality, available, isUserDefault };
    remaining -= JSON.stringify(choice).length + 1;
    if (remaining < 0) break;
    choices.push(choice);
  }
  return { ...meta, [key]: choices };
}

export function previewToolResult(name: string, value: unknown, chars: number): Data {
  if (name === 'opentv_list_models' || name === 'list_models') {
    const catalog = modelPreview(value, chars);
    if (catalog) return catalog;
  }
  const source = Array.isArray(value) ? { items: value, totalCount: value.length } : record(value);
  const meta = { partial: true, originalChars: chars };
  // Keep valid JSON and exact identifiers. Large arrays get progressively
  // smaller previews, while a node's output and job remain independently visible.
  for (const limit of [16, 6, 2, 1]) {
    const json = JSON.stringify(source, (key, item) => {
      if (Array.isArray(item)) return item.slice(0, limit);
      if (key === 'idMap' || key === 'refIdMap') return Object.fromEntries(Object.entries(record(item)).slice(0, limit));
      if (typeof item === 'string' && !/id$|revision$|path$/i.test(key)) {
        return clipped(item, limit * 64);
      }
      return item;
    });
    if (json.length < RESULT_CHARS - 100) return { ...JSON.parse(json), ...meta };
  }
  const { id, canvasId, canvasRevision, revision, jobId, status, error, code } = source;
  return { id, canvasId, canvasRevision, revision, jobId, status, error, code, ...meta };
}

function stageFor(name: string, node: Data): string | undefined {
  switch (name) {
    case 'create_canvas_node': case 'update_canvas_node': case 'create_story_entity': case 'write_canvas_file':
    case 'add_node': case 'update_node': case 'delete_node': case 'connect_nodes':
    case 'disconnect_nodes': case 'batch_build_workflow': case 'import_asset':
    case 'extract_entities': case 'instantiate_template': return 'editing';
    case 'run_node': return node.type === 'editor' ? 'assembly' : 'generation';
    case 'run_workflow': return 'generation';
    case 'stitch_video_clips': case 'stitch_video': case 'export_project': return 'assembly';
    case 'inspect_media': return 'verification';
  }
}

// One instance per native turn or reliably bound Studio MCP invocation. Never
// share the brief, observed outcomes or cached pages across different tasks.
export class TurnProgress {
  private readonly brief: Data = {};
  private stage = 'inspection';
  private lastRemindedStage = this.stage;
  private readonly reminded = new Set<string>();
  private steps = 0;
  private chars = 0;
  private readonly outcomes: Data[] = [];
  private readonly pages = new Map<string, string>();
  private readonly groups: { messages: ChatMessage[]; chars: number; outcomes: Data[] }[] = [];
  private recovered: Data[] = [];

  constructor(turn = '') {
    for (const field of ['user_query', 'user_focus', 'explicit_settings', 'confirmed_decision']) {
      const text = turn.match(new RegExp(`<${field}>([\\s\\S]*?)</${field}>`))?.[1];
      if (text) this.brief[field] = clipped(text, 320);
    }
  }

  private observe(tool: string, result: unknown): Data | undefined {
    const name = tool.replace(/^opentv_/, '');
    const data = record(result);
    const node = record(data.node ?? data.updatedNode ?? data.addedNode);
    const job = record(data.job);
    const stage = stageFor(name, node);
    const status = job.status ?? data.jobStatus ?? data.status;
    const failed = data.error || data.ok === false || status === 'error' || status === 'cancelled';
    if (!stage && !failed && !job.id) return;
    if (stage && !failed) this.stage = stage;
    const outputs = data.outputs ?? node.outputs ?? record(node.data).outputAssets;
    const outcome = {
      tool: name, nodeId: node.id ?? data.nodeId ?? data.deletedNodeId ?? job.nodeId,
      jobId: job.id ?? data.jobId, status, ok: data.ok, assetId: record(data.asset).id,
      created: Array.isArray(data.createdNodeIds) ? data.createdNodeIds.slice(0, 4) : undefined,
      outputs: Array.isArray(outputs) ? outputs.slice(0, 3).map(a => record(a).id) : undefined,
      error: failed ? clipped(String(data.error ?? job.error ?? status ?? 'check failed'), 120) : undefined,
    };
    this.outcomes.push(outcome);
    if (this.outcomes.length > 5) this.outcomes.shift();
    return outcome;
  }

  private reminder(reduced = false): Data {
    const changed = this.stage !== this.lastRemindedStage;
    this.steps++;
    const due = reduced || this.chars >= WINDOW_CHARS * 0.8 || (changed && this.steps >= 3);
    if (!due || this.reminded.has(this.stage)) return {};
    this.lastRemindedStage = this.stage;
    this.reminded.add(this.stage);
    const summary = JSON.stringify({ ...this.brief, recentToolOutcomes: this.outcomes })
      .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    return { task_reminder: `<task_reminder>Progress only. No additional authorization. ${summary}</task_reminder>` };
  }

  private partial(name: string, result: unknown, text: string, tool: string, callId?: string): Data {
    const body = previewToolResult(name, result, text.length);
    if (callId) {
      this.pages.set(callId, text);
      if (this.pages.size > 8) this.pages.delete(this.pages.keys().next().value!);
      body.readMore = { tool, callId, offset: 0 };
    }
    return body;
  }

  // MCP errors have a fixed wire format. Count the step and keep its sanitized
  // outcome without consuming a pending reminder before it can be delivered.
  recordToolFailure(name: string, message: string): void {
    this.observe(name, { error: message });
    this.steps++;
    this.chars += message.length;
  }

  // External hosts control message order and compaction. Only return a short
  // reminder alongside the current tool result, never another user message.
  onToolResult(name: string, result: unknown, callId?: string): Data {
    this.observe(name, result);
    const text = JSON.stringify(result);
    const body = text.length > RESULT_CHARS
      ? this.partial(name, result, text, 'opentv_read_tool_result', callId)
      : Array.isArray(result) ? { items: result } : record(result);
    this.chars += JSON.stringify(body).length;
    return { ...body, ...this.reminder() };
  }

  readPage(args: Data): Data {
    const page = typeof args.callId === 'string' && this.pages.get(args.callId);
    const offset = args.offset ?? 0;
    if (!page || typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset >= page.length) {
      return { error: 'Unknown result or invalid offset for this turn.' };
    }
    const end = offset + 2048;
    return { callId: args.callId, offset, text: page.slice(offset, end), nextOffset: end < page.length ? end : null };
  }

  // Wait for ALL replies to a model message before adding progress. Compaction
  // can drop a whole old exchange, never an isolated tool call or response.
  appendNativeBatch(content: string | null, calls: ChatToolCall[], results: unknown[]): ChatMessage[] {
    const messages: ChatMessage[] = [{ role: 'assistant', content, tool_calls: calls }];
    const outcomes: Data[] = [];
    for (const [i, call] of calls.entries()) {
      const name = call.function.name;
      const result = results[i];
      const outcome = this.observe(name, result);
      if (outcome) outcomes.push(outcome);
      let text = JSON.stringify(result);
      if (text.length > RESULT_CHARS && name !== READ_TOOL_RESULT.function.name) {
        text = JSON.stringify(this.partial(name, result, text, READ_TOOL_RESULT.function.name, call.id));
      }
      messages.push({ role: 'tool', tool_call_id: call.id, name, content: text });
    }
    const chars = JSON.stringify(messages).length;
    this.groups.push({ messages, chars, outcomes });
    this.chars += chars;
    let reduced = false;
    while (this.groups.length > 1 && this.chars > WINDOW_CHARS) {
      const dropped = this.groups.shift()!;
      this.chars -= dropped.chars;
      this.recovered = [...this.recovered, ...dropped.outcomes].slice(-5);
      reduced = true;
    }
    const continuation = this.groups.flatMap(group => group.messages);
    const extra = this.reminder(reduced);
    if (this.recovered.length) {
      const missing = this.recovered.filter(item => !extra.task_reminder || !this.outcomes.includes(item));
      if (missing.length) extra.recoveredToolOutcomes = missing;
    }
    if (Object.keys(extra).length) {
      // Only the next inference sees this reminder. Do not persist it into
      // history, treat it as a user instruction or introduce a dangling call.
      const last = continuation.at(-1)!;
      const value = JSON.parse(last.content!);
      const body = Array.isArray(value) ? { items: value } : record(value);
      continuation[continuation.length - 1] = { ...last, content: JSON.stringify({ ...body, ...extra }) };
    }
    return continuation;
  }
}
