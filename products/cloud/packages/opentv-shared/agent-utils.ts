import type {
  AgentApproval,
  AgentChoiceCard,
  AgentChoiceGroup,
  AgentChoiceOption,
  AgentErrorCode,
  AgentFileOperation,
  AgentModelOption,
  AgentToolCategory,
  AgentToolEvent,
} from './agent-types.ts';
import type { AgentMessage, LocalAgentInfo } from './types.ts';
import { mediaLimitMessage } from './media-limit.ts';
export {
  isSessionSnapshotStale,
  resolveLegacyCanvasId,
  sessionBelongsToCanvas,
  summarizeAgentSession,
} from './agent-session-utils.ts';

export const DEFAULT_CHOICE_CARD_ACTION_LABEL = 'Start with defaults';
export const MAX_CHOICE_CARD_GROUPS = 3;
export const MAX_CHOICE_CARD_OPTIONS_PER_GROUP = 6;

const BINARY_FILE_RE =
  /\.(?:png|jpe?g|webp|gif|avif|ico|bmp|ktx2|mp3|wav|ogg|m4a|aac|flac|mp4|webm|mov|woff2?|ttf|otf|wasm|glb|bin|pdf|zip)$/i;

export function isBinaryFilePath(filePath: string): boolean {
  return BINARY_FILE_RE.test(filePath.trim());
}

/**
 * Strip host-specific MCP prefixes from an OpenTV tool name so every engine
 * reports the canonical `opentv_*` name.
 */
export function normalizeOpenTvToolName(toolName: string): string {
  return (toolName || '')
    .trim()
    .replace(/^mcp_+opentv(?:_session)?_+/, '')
    .replace(/^(?:mcp[_.:/-]+)?opentv(?:_session)?(?:_+|[.:/-]+)(?=opentv_)/, '');
}

export function countUnifiedDiffStats(unifiedDiff: string): { addedLines: number; removedLines: number } {
  let addedLines = 0;
  let removedLines = 0;
  for (const line of unifiedDiff.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue;
    if (line.startsWith('+')) addedLines += 1;
    else if (line.startsWith('-')) removedLines += 1;
  }
  return { addedLines, removedLines };
}

export function buildUnifiedDiffPreview(
  oldText: string,
  newText: string,
  maxChars = 4000,
): { addedLines: number; removedLines: number; diffPreview: string } {
  const normOld = (oldText || '').replace(/\r\n/g, '\n');
  const normNew = (newText || '').replace(/\r\n/g, '\n');
  if (normOld === normNew) {
    return { addedLines: 0, removedLines: 0, diffPreview: '' };
  }
  const oldLines = normOld ? normOld.split('\n') : [];
  const newLines = normNew ? normNew.split('\n') : [];

  if (!oldLines.length) {
    const out = newLines.map((line) => `+${line}`).join('\n');
    return {
      addedLines: newLines.length,
      removedLines: 0,
      diffPreview: out.length > maxChars ? `${out.slice(0, maxChars)}\n…` : out,
    };
  }
  if (!newLines.length) {
    const out = oldLines.map((line) => `-${line}`).join('\n');
    return {
      addedLines: 0,
      removedLines: oldLines.length,
      diffPreview: out.length > maxChars ? `${out.slice(0, maxChars)}\n…` : out,
    };
  }

  if (oldLines.length * newLines.length > 90_000) {
    let prefix = 0;
    while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix += 1;
    let suffix = 0;
    while (
      suffix < oldLines.length - prefix &&
      suffix < newLines.length - prefix &&
      oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
    ) {
      suffix += 1;
    }
    const removed = oldLines.slice(prefix, oldLines.length - suffix);
    const added = newLines.slice(prefix, newLines.length - suffix);
    const joined = [
      `@@ -${prefix + 1},${removed.length} +${prefix + 1},${added.length} @@`,
      ...removed.map((line) => `-${line}`),
      ...added.map((line) => `+${line}`),
    ].join('\n');
    return {
      addedLines: added.length,
      removedLines: removed.length,
      diffPreview: joined.length > maxChars ? `${joined.slice(0, maxChars)}\n…` : joined,
    };
  }

  const m = oldLines.length;
  const n = newLines.length;
  const dp = new Int32Array((m + 1) * (n + 1));
  const width = n + 1;
  for (let i = m - 1; i >= 0; i -= 1) {
    const row = i * width;
    const nextRow = (i + 1) * width;
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[row + j] =
        oldLines[i] === newLines[j]
          ? dp[nextRow + j + 1] + 1
          : Math.max(dp[nextRow + j], dp[row + j + 1]);
    }
  }

  const ops: Array<{ type: 'eq' | 'del' | 'add'; line: string }> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ type: 'eq', line: oldLines[i] });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
      ops.push({ type: 'del', line: oldLines[i] });
      i += 1;
    } else {
      ops.push({ type: 'add', line: newLines[j] });
      j += 1;
    }
  }
  while (i < m) ops.push({ type: 'del', line: oldLines[i++] });
  while (j < n) ops.push({ type: 'add', line: newLines[j++] });

  let addedLines = 0;
  let removedLines = 0;
  const rendered: string[] = [];
  for (let idx = 0; idx < ops.length; idx += 1) {
    const op = ops[idx];
    if (op.type === 'add') {
      addedLines += 1;
      rendered.push(`+${op.line}`);
    } else if (op.type === 'del') {
      removedLines += 1;
      rendered.push(`-${op.line}`);
    } else {
      const nearChange = ops.slice(Math.max(0, idx - 2), Math.min(ops.length, idx + 3)).some((o) => o.type !== 'eq');
      if (nearChange) rendered.push(` ${op.line}`);
    }
  }
  const diffPreview = rendered.join('\n');
  return {
    addedLines,
    removedLines,
    diffPreview: diffPreview.length > maxChars ? `${diffPreview.slice(0, maxChars)}\n…` : diffPreview,
  };
}

export type ToolClassificationMeta = {
  kind?: string;
  title?: string;
  locations?: Array<{ path?: string; line?: number }>;
  diffs?: Array<{ path?: string; oldText?: string; newText?: string }>;
};

function firstString(...candidates: unknown[]): string | undefined {
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return undefined;
}

function firstNumber(...candidates: unknown[]): number | undefined {
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return undefined;
}

function shortTargetName(filePath: string): string {
  const parts = filePath.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || filePath;
}

export function classifyAgentTool(
  tool: string,
  args: Record<string, unknown> = {},
  meta?: ToolClassificationMeta,
): {
  category: AgentToolCategory;
  label: string;
  readOnly: boolean;
  healKey: string;
  summary?: string;
  command?: string;
  nodeId?: string;
  fileOp?: AgentFileOperation;
  files?: AgentFileOperation[];
} {
  const rawName = (tool || 'tool').trim();
  const normalized = normalizeOpenTvToolName(rawName);
  const lower = normalized.toLowerCase();
  const canonicalOpenTv = normalized.startsWith('opentv_') ? normalized : `opentv_${normalized}`;

  const opentvNodeId = firstString(args.nodeId, args.target, args.source);
  const nodeLabel = firstString(args.label, args.name, args.title);

  // 1. OpenTV first-class canvas, media, project & workflow tools
  switch (canonicalOpenTv) {
    case 'opentv_get_canvas':
    case 'opentv_get_project_snapshot':
      return {
        category: 'canvas',
        label: 'Inspected canvas workflow',
        readOnly: true,
        healKey: 'opentv:get_canvas',
        summary: firstString(args.canvasId),
      };
    case 'opentv_update_plan':
      return {
        category: 'canvas',
        label: 'Updated execution plan',
        readOnly: true,
        healKey: 'opentv:update_plan',
      };
    case 'opentv_list_models':
      return {
        category: 'mcp',
        label: 'Checked available AI models',
        readOnly: true,
        healKey: 'opentv:list_models',
        summary: firstString(args.modality, args.query),
      };
    case 'opentv_list_assets':
      return {
        category: 'mcp',
        label: 'Listed project assets',
        readOnly: true,
        healKey: 'opentv:list_assets',
        summary: firstString(args.category),
      };
    case 'opentv_list_projects':
      return {
        category: 'mcp',
        label: 'Listed studio projects',
        readOnly: true,
        healKey: 'opentv:list_projects',
      };
    case 'opentv_list_canvases':
      return {
        category: 'canvas',
        label: 'Listed project canvases',
        readOnly: true,
        healKey: 'opentv:list_canvases',
      };
    case 'opentv_list_templates':
      return {
        category: 'mcp',
        label: 'Browsed workflow templates',
        readOnly: true,
        healKey: 'opentv:list_templates',
      };
    case 'opentv_create_project':
      return {
        category: 'mcp',
        label: nodeLabel ? `Created project: ${nodeLabel}` : 'Created project',
        readOnly: false,
        healKey: 'opentv:create_project',
        summary: nodeLabel,
      };
    case 'opentv_open_project':
      return {
        category: 'mcp',
        label: 'Inspected project details',
        readOnly: true,
        healKey: 'opentv:open_project',
        summary: firstString(args.projectId),
      };
    case 'opentv_export_project':
      return {
        category: 'mcp',
        label: 'Exported project archive',
        readOnly: true,
        healKey: 'opentv:export_project',
      };
    case 'opentv_create_canvas':
      return {
        category: 'canvas',
        label: nodeLabel ? `Created canvas: ${nodeLabel}` : 'Created canvas',
        readOnly: false,
        healKey: 'opentv:create_canvas',
        summary: nodeLabel,
      };
    case 'opentv_add_node':
    case 'opentv_create_canvas_node':
      return {
        category: 'canvas',
        label: nodeLabel ? `Added node: ${nodeLabel}` : `Added ${firstString(args.type) ?? 'canvas'} node`,
        readOnly: false,
        healKey: `opentv:add_node:${firstString(args.type) ?? 'node'}`,
        summary: firstString(args.model, args.type),
        ...(opentvNodeId ? { nodeId: opentvNodeId } : {}),
      };
    case 'opentv_update_node':
    case 'opentv_update_canvas_node':
      return {
        category: 'canvas',
        label: nodeLabel ? `Updated node: ${nodeLabel}` : 'Updated canvas node',
        readOnly: false,
        healKey: `opentv:update_node:${opentvNodeId ?? 'node'}`,
        summary: firstString(args.model, opentvNodeId),
        ...(opentvNodeId ? { nodeId: opentvNodeId } : {}),
      };
    case 'opentv_delete_node':
      return {
        category: 'canvas',
        label: 'Removed canvas node',
        readOnly: false,
        healKey: `opentv:delete_node:${opentvNodeId ?? 'node'}`,
        summary: opentvNodeId,
      };
    case 'opentv_connect_nodes':
      return {
        category: 'canvas',
        label: 'Connected workflow nodes',
        readOnly: false,
        healKey: 'opentv:connect_nodes',
        summary:
          args.source && args.target ? `${String(args.source)} → ${String(args.target)}` : undefined,
        ...(opentvNodeId ? { nodeId: opentvNodeId } : {}),
      };
    case 'opentv_disconnect_nodes':
      return {
        category: 'canvas',
        label: 'Disconnected workflow nodes',
        readOnly: false,
        healKey: 'opentv:disconnect_nodes',
      };
    case 'opentv_batch_build_workflow': {
      const nodeCount = Array.isArray(args.nodes) ? args.nodes.length : 0;
      const edgeCount = Array.isArray(args.edges) ? args.edges.length : 0;
      return {
        category: 'canvas',
        label: nodeCount > 0 ? `Built workflow (${nodeCount} nodes)` : 'Built canvas workflow',
        readOnly: false,
        healKey: 'opentv:batch_build_workflow',
        summary: nodeCount > 0 ? `${nodeCount} nodes · ${edgeCount} edges` : undefined,
      };
    }
    case 'opentv_run_node':
      return {
        category: 'media',
        label: 'Generate node output',
        readOnly: false,
        healKey: `opentv:run_node:${opentvNodeId ?? 'node'}`,
        summary: opentvNodeId,
        ...(opentvNodeId ? { nodeId: opentvNodeId } : {}),
      };
    case 'opentv_run_workflow':
      return {
        category: 'media',
        label: 'Run canvas workflow',
        readOnly: false,
        healKey: 'opentv:run_workflow',
        summary: Array.isArray(args.nodeIds) ? `${args.nodeIds.length} nodes` : undefined,
      };
    case 'opentv_stitch_video':
    case 'opentv_stitch_video_clips':
      return {
        category: 'media',
        label: 'Stitched final video',
        readOnly: false,
        healKey: 'opentv:stitch_video',
        summary: firstString(args.outputFilename, args.outputTitle, args.aspectRatio),
      };
    case 'opentv_extract_entities':
    case 'opentv_create_story_entity':
      return {
        category: 'canvas',
        label: 'Extracted characters & story entities',
        readOnly: false,
        healKey: 'opentv:extract_entities',
      };
    case 'opentv_instantiate_template':
      return {
        category: 'canvas',
        label: 'Applied workflow template',
        readOnly: false,
        healKey: 'opentv:instantiate_template',
        summary: firstString(args.templateId, args.name),
      };
    case 'opentv_cancel_job':
      return {
        category: 'media',
        label: 'Cancelled background job',
        readOnly: false,
        healKey: 'opentv:cancel_job',
        summary: firstString(args.jobId),
      };
    case 'opentv_write_canvas_file': {
      const relPath = firstString(args.relativePath, args.path, args.filePath);
      return {
        category: 'file_write',
        label: relPath ? `Wrote ${shortTargetName(relPath)}` : 'Wrote canvas file',
        readOnly: false,
        healKey: `opentv:write_canvas_file:${relPath ?? 'file'}`,
        summary: relPath,
      };
    }
    default:
      break;
  }

  const buildDiffFiles = (): AgentFileOperation[] | undefined => {
    if (!meta?.diffs?.length) return undefined;
    return meta.diffs
      .filter((d) => typeof d.path === 'string' && d.path.trim())
      .map((d) => {
        const oldStr = typeof d.oldText === 'string' ? d.oldText : '';
        const newStr = typeof d.newText === 'string' ? d.newText : '';
        const act: AgentFileOperation['action'] = !oldStr ? 'create' : !newStr ? 'delete' : 'edit';
        const stats = buildUnifiedDiffPreview(oldStr, newStr);
        return {
          action: act,
          path: d.path!.trim(),
          addedLines: stats.addedLines,
          removedLines: stats.removedLines,
          ...(stats.diffPreview ? { diffPreview: stats.diffPreview } : {}),
        };
      });
  };

  const argPath = firstString(
    args.Path,
    args.path,
    args.TargetFile,
    args.target_file,
    args.file_path,
    args.filePath,
    args.AbsolutePath,
    args.DirectoryPath,
    args.SearchPath,
    meta?.locations?.[0]?.path,
  );
  const startLine = firstNumber(args.StartLine, args.start_line, args.offset, meta?.locations?.[0]?.line);
  const endLine = firstNumber(args.EndLine, args.end_line);
  const cmdStr = firstString(args.CommandLine, args.command, args.cmd);

  // 2. Shell / command execution
  if (
    lower === 'run_command' ||
    lower === 'bash' ||
    lower === 'commandexecution' ||
    lower === 'command_execution' ||
    lower === 'shell' ||
    lower === 'exec' ||
    meta?.kind === 'execute' ||
    Boolean(cmdStr && lower.includes('command'))
  ) {
    const command = cmdStr || firstString(meta?.title) || rawName;
    const label =
      meta?.title && meta.title !== rawName
        ? meta.title
        : firstString(args.toolSummary, args.description) || 'Executed command';
    return {
      category: 'command',
      label,
      readOnly: false,
      healKey: `cmd:${command.split(/\s+/)[0] ?? 'exec'}`,
      command,
      summary: command,
    };
  }

  // 3. File creation
  if (lower === 'write_to_file' || lower === 'write_file' || lower === 'write' || lower === 'create_file') {
    const content = firstString(args.CodeContent, args.Content, args.content);
    const addedLines = content ? content.replace(/\r\n/g, '\n').split('\n').length : 0;
    const diffPreview = content ? buildUnifiedDiffPreview('', content).diffPreview : undefined;
    const files =
      buildDiffFiles() ??
      (argPath
        ? [
            {
              action: 'create' as const,
              path: argPath,
              addedLines,
              removedLines: 0,
              ...(diffPreview ? { diffPreview } : {}),
            },
          ]
        : undefined);
    return {
      category: 'file_write',
      label: argPath ? `Created ${shortTargetName(argPath)}` : meta?.title || 'Created file',
      readOnly: false,
      healKey: `file_write:${argPath ?? 'file'}`,
      summary: argPath,
      ...(files?.[0] ? { fileOp: files[0] } : {}),
      ...(files ? { files } : {}),
    };
  }

  // 4. File edit
  if (
    lower === 'edit' ||
    lower === 'multiedit' ||
    lower === 'edit_file' ||
    lower === 'replace_file_content' ||
    lower === 'multi_replace_file_content' ||
    lower === 'sed_file' ||
    lower === 'filechange' ||
    lower === 'file_change' ||
    meta?.kind === 'edit' ||
    meta?.kind === 'move'
  ) {
    const oldChunk = firstString(args.old_string, args.TargetContent, args.Target) ?? '';
    const newChunk = firstString(args.new_string, args.ReplacementContent, args.Replacement) ?? '';
    const diffFromArgs = oldChunk || newChunk ? buildUnifiedDiffPreview(oldChunk, newChunk) : undefined;
    const files =
      buildDiffFiles() ??
      (argPath
        ? [
            {
              action: 'edit' as const,
              path: argPath,
              ...(startLine !== undefined ? { lineStart: startLine } : {}),
              ...(endLine !== undefined ? { lineEnd: endLine } : {}),
              ...(diffFromArgs
                ? {
                    addedLines: diffFromArgs.addedLines,
                    removedLines: diffFromArgs.removedLines,
                    diffPreview: diffFromArgs.diffPreview,
                  }
                : {}),
            },
          ]
        : undefined);
    return {
      category: 'file_edit',
      label: argPath ? `Edited ${shortTargetName(argPath)}` : meta?.title || 'Updated project files',
      readOnly: false,
      healKey: `file_edit:${argPath ?? 'file'}`,
      summary: argPath,
      ...(files?.[0] ? { fileOp: files[0] } : {}),
      ...(files ? { files } : {}),
    };
  }

  // 5. File delete
  if (lower === 'delete_file' || lower === 'remove_file' || meta?.kind === 'delete') {
    const files = buildDiffFiles() ?? (argPath ? [{ action: 'delete' as const, path: argPath }] : undefined);
    return {
      category: 'file_delete',
      label: argPath ? `Deleted ${shortTargetName(argPath)}` : meta?.title || 'Deleted file',
      readOnly: false,
      healKey: `file_delete:${argPath ?? 'file'}`,
      summary: argPath,
      ...(files?.[0] ? { fileOp: files[0] } : {}),
      ...(files ? { files } : {}),
    };
  }

  // 6. File / dir read
  if (
    lower === 'read_file' ||
    lower === 'view_file' ||
    lower === 'read' ||
    lower === 'ls' ||
    lower === 'list_dir' ||
    meta?.kind === 'read'
  ) {
    const isDir = lower === 'ls' || lower === 'list_dir';
    const op: AgentFileOperation | undefined = argPath
      ? {
          action: 'read',
          path: argPath,
          ...(startLine !== undefined ? { lineStart: startLine } : {}),
          ...(endLine !== undefined ? { lineEnd: endLine } : {}),
        }
      : undefined;
    return {
      category: 'file_read',
      label: argPath
        ? `${isDir ? 'Listed' : 'Read'} ${shortTargetName(argPath)}`
        : meta?.title || (isDir ? 'Listed directory' : 'Read file'),
      readOnly: true,
      healKey: `file_read:${argPath ?? 'dir'}`,
      summary: argPath,
      ...(op ? { fileOp: op } : {}),
    };
  }

  // 7. Search
  if (
    lower === 'grep_search' ||
    lower === 'grep' ||
    lower === 'glob' ||
    lower === 'find_by_name' ||
    lower === 'search_files' ||
    meta?.kind === 'search'
  ) {
    const q = firstString(args.Query, args.Pattern, args.pattern, args.query, argPath);
    return {
      category: 'search',
      label: q ? `Searched ${q}` : meta?.title || 'Searched workspace',
      readOnly: true,
      healKey: 'search',
      summary: q,
    };
  }

  // 8. Web
  if (
    lower === 'search_web' ||
    lower === 'websearch' ||
    lower === 'web_search' ||
    lower === 'webfetch' ||
    lower === 'web_fetch' ||
    lower === 'read_url_content' ||
    meta?.kind === 'fetch'
  ) {
    const q = firstString(args.query, args.url, args.Url);
    return {
      category: 'web',
      label: q ? (lower.includes('search') ? `Searched web: ${q}` : `Fetched ${q}`) : meta?.title || 'Web tool',
      readOnly: true,
      healKey: 'web',
      summary: q,
    };
  }

  // 9. Fallback MCP / generic tool
  return {
    category: normalized.includes('mcp') || rawName.startsWith('mcp') ? 'mcp' : 'tool',
    label: meta?.title || normalized.replaceAll('_', ' '),
    readOnly: false,
    healKey: normalized,
    summary: firstString(argPath, args.title, args.name, args.action),
  };
}

// ==================== Choice Card Parsing & Helpers ====================

const CHOICE_CARD_FENCE_TAGS = [
  'opentv-choice-card',
  'opentv-choices',
  'opendesign-choice-card',
  'openmotion-choice-card',
  'choice-card',
] as const;

const CHOICE_CARD_COMPLETE_FENCE_RE =
  /```(?:opentv-choice-card|opentv-choices|opendesign-choice-card|openmotion-choice-card|choice-card)[ \t]*\r?\n([\s\S]*?)```/gi;
const CHOICE_CARD_OPEN_TAIL_RE =
  /```(?:opentv-choice-card|opentv-choices|opendesign-choice-card|openmotion-choice-card|choice-card)(?:[ \t]*\r?\n[\s\S]*)?$/i;
const CHOICE_CARD_FENCE_START_RE =
  /```(?:opentv-choice-card|opentv-choices|opendesign-choice-card|openmotion-choice-card|choice-card)(?:[ \t]*\r?\n|$)/i;

function cleanText(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

function cleanId(value: unknown, fallback: string, maxLen = 64): string {
  if (typeof value === 'string') {
    const cleaned = value
      .trim()
      .replace(/[^\w.:-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, maxLen);
    if (cleaned) return cleaned;
  }
  return fallback;
}

function allocateUniqueId(baseId: string, used: Set<string>, startSuffix: number, maxLen = 60): string {
  let candidate = baseId;
  let suffix = startSuffix;
  while (used.has(candidate)) {
    const tail = `-${suffix}`;
    candidate = `${baseId.slice(0, Math.max(1, maxLen - tail.length))}${tail}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

export function sanitizeChoiceCard(raw: unknown, fallbackId = 'choice-card'): AgentChoiceCard | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const title = cleanText(obj.title, 120);
  if (!title) return undefined;

  const rawGroups = Array.isArray(obj.groups) ? obj.groups : [];
  const groups: AgentChoiceGroup[] = [];
  const usedGroupIds = new Set<string>();

  for (let gi = 0; gi < rawGroups.length && groups.length < MAX_CHOICE_CARD_GROUPS; gi += 1) {
    const rawGroup = rawGroups[gi];
    if (!rawGroup || typeof rawGroup !== 'object' || Array.isArray(rawGroup)) continue;
    const g = rawGroup as Record<string, unknown>;
    const label = cleanText(g.label ?? g.title, 80);
    if (!label) continue;

    const rawOptions = Array.isArray(g.options) ? g.options : [];
    const optionsList: AgentChoiceOption[] = [];
    const usedOptionIds = new Set<string>();

    for (let oi = 0; oi < rawOptions.length && optionsList.length < MAX_CHOICE_CARD_OPTIONS_PER_GROUP; oi += 1) {
      const rawOpt = rawOptions[oi];
      let optIdRaw: unknown;
      let optLabelRaw: unknown;
      let optDescRaw: unknown;
      if (typeof rawOpt === 'string') {
        optLabelRaw = rawOpt;
      } else if (rawOpt && typeof rawOpt === 'object' && !Array.isArray(rawOpt)) {
        const o = rawOpt as Record<string, unknown>;
        optIdRaw = o.id ?? o.value;
        optLabelRaw = o.label ?? o.title ?? o.name;
        optDescRaw = o.description ?? o.hint;
      } else {
        continue;
      }
      const optLabel = cleanText(optLabelRaw, 80);
      if (!optLabel) continue;
      const optId = allocateUniqueId(cleanId(optIdRaw, `opt-${oi + 1}`, 60), usedOptionIds, oi + 1, 60);
      const description = cleanText(optDescRaw, 140);
      optionsList.push({
        id: optId,
        label: optLabel,
        ...(description ? { description } : {}),
      });
    }

    if (optionsList.length < 2) continue;

    const groupId = allocateUniqueId(cleanId(g.id, `group-${groups.length + 1}`, 60), usedGroupIds, groups.length + 1, 60);
    const selectionMode: 'single' | 'multi' =
      g.selectionMode === 'multi' || g.multi === true || g.multiple === true ? 'multi' : 'single';

    const validIds = new Set(optionsList.map((opt) => opt.id));
    const rawDefaults: unknown[] = Array.isArray(g.defaultOptionIds)
      ? g.defaultOptionIds
      : Array.isArray(g.defaults)
        ? g.defaults
        : typeof g.defaultOptionId === 'string'
          ? [g.defaultOptionId]
          : typeof g.default === 'string'
            ? [g.default]
            : [];
    const matchedDefaults: string[] = [];
    for (const candidate of rawDefaults) {
      if (typeof candidate !== 'string') continue;
      const trimmed = candidate.trim();
      const matched = validIds.has(trimmed)
        ? trimmed
        : optionsList.find((opt) => opt.id === cleanId(trimmed, '', 60) || opt.label.toLowerCase() === trimmed.toLowerCase())?.id;
      if (matched && !matchedDefaults.includes(matched)) {
        matchedDefaults.push(matched);
      }
    }
    const defaultOptionIds =
      matchedDefaults.length > 0
        ? selectionMode === 'single'
          ? [matchedDefaults[0]]
          : matchedDefaults
        : [optionsList[0].id];

    groups.push({
      id: groupId,
      label,
      selectionMode,
      options: optionsList,
      defaultOptionIds,
    });
  }

  if (groups.length === 0) return undefined;

  const id = cleanId(obj.id, fallbackId, 80);
  const subtitle = cleanText(obj.subtitle, 240);
  const defaultActionLabel = cleanText(obj.defaultActionLabel, 60) ?? DEFAULT_CHOICE_CARD_ACTION_LABEL;
  const confirmActionLabel = cleanText(obj.confirmActionLabel, 60);

  return {
    id,
    title,
    ...(subtitle ? { subtitle } : {}),
    groups,
    defaultActionLabel,
    ...(confirmActionLabel ? { confirmActionLabel } : {}),
  };
}

export function hasStreamingChoiceCardFence(text: string): boolean {
  return Boolean(text && text.includes('```') && CHOICE_CARD_FENCE_START_RE.test(text));
}

function isChoiceCardFenceTagPrefix(rawTag: string): boolean {
  const lower = rawTag.toLowerCase();
  if (!lower) return true;
  return CHOICE_CARD_FENCE_TAGS.some((tag) => tag.startsWith(lower));
}

export function stripStreamingChoiceCardFence(text: string): string {
  if (!text || !text.includes('`')) return text;
  let next = text.replace(CHOICE_CARD_COMPLETE_FENCE_RE, '').replace(CHOICE_CARD_OPEN_TAIL_RE, '');
  const tripleMatch = /```([a-zA-Z0-9_-]*)[ \t]*$/.exec(next);
  if (tripleMatch && isChoiceCardFenceTagPrefix(tripleMatch[1])) {
    const prefix = next.slice(0, tripleMatch.index);
    if (((prefix.match(/```/g)?.length ?? 0) % 2) === 0) {
      next = prefix;
    }
  }
  if (next === text) return text;
  return next.replace(/\n{3,}/g, '\n\n').trim();
}

export function extractChoiceCardFromText(
  rawText: string,
  options: { allowChoiceCard?: boolean; fallbackId?: string } = {},
): { text: string; choiceCard?: AgentChoiceCard } {
  if (!rawText || !rawText.includes('```')) {
    return { text: rawText };
  }

  const allow = options.allowChoiceCard !== false;
  let parsedCard: AgentChoiceCard | undefined;
  let matchedAny = false;

  let stripped = rawText.replace(CHOICE_CARD_COMPLETE_FENCE_RE, (_full, body: string) => {
    matchedAny = true;
    if (allow && !parsedCard && typeof body === 'string' && body.trim()) {
      try {
        parsedCard = sanitizeChoiceCard(JSON.parse(body.trim()), options.fallbackId);
      } catch {
        // Ignore malformed JSON fence and strip cleanly
      }
    }
    return '';
  });

  if (CHOICE_CARD_OPEN_TAIL_RE.test(stripped)) {
    matchedAny = true;
    stripped = stripped.replace(CHOICE_CARD_OPEN_TAIL_RE, '');
  }

  const partialMatch = /```([a-zA-Z0-9_-]+)[ \t]*$/.exec(stripped);
  if (partialMatch && isChoiceCardFenceTagPrefix(partialMatch[1])) {
    const prefix = stripped.slice(0, partialMatch.index);
    if (((prefix.match(/```/g)?.length ?? 0) % 2) === 0) {
      matchedAny = true;
      stripped = prefix;
    }
  }

  if (!matchedAny) return { text: rawText };
  return {
    text: stripped.replace(/\n{3,}/g, '\n\n').trim(),
    ...(parsedCard ? { choiceCard: parsedCard } : {}),
  };
}

export function resolveChoiceCardDefaultSelections(card: AgentChoiceCard): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const group of card.groups) {
    result[group.id] = [...group.defaultOptionIds];
  }
  return result;
}

export function summarizeChoiceCardSelections(
  card: AgentChoiceCard,
  selections: Record<string, string[]>,
): Array<{ groupId: string; groupLabel: string; optionLabels: string[] }> {
  const items: Array<{ groupId: string; groupLabel: string; optionLabels: string[] }> = [];
  for (const group of card.groups) {
    const pickedIds = selections[group.id] ?? group.defaultOptionIds;
    const labels = pickedIds
      .map((id) => group.options.find((opt) => opt.id === id)?.label)
      .filter((label): label is string => Boolean(label));
    if (labels.length > 0) {
      items.push({ groupId: group.id, groupLabel: group.label, optionLabels: labels });
    }
  }
  return items;
}

// ==================== Session Summaries, Error Classification & Agent Selection ====================

export function classifyAgentErrorCode(rawError: string): AgentErrorCode {
  const msg = rawError || '';
  if (
    /\b(?:auth(?:enticat(?:e|ed|es|ing|ion))?|credentials?|not logged in|signed out|sign in|log in|unauthorized|unauthenticated|401|expired token)\b/i.test(
      msg,
    )
  ) {
    return 'AUTH_ERROR';
  }
  if (/\b(?:timed?\s*out|timeout|deadline exceeded)\b/i.test(msg)) {
    return 'TIMEOUT';
  }
  if (/\b(?:rate[- ]?limit|429|too many requests|quota exceeded|insufficient_quota)\b/i.test(msg)) {
    return 'RATE_LIMITED';
  }
  if (/\b(?:cancelled|canceled|aborted|stopped)\b/i.test(msg)) {
    return 'ABORTED';
  }
  if (/\b(?:ENOENT|not installed|spawn\s|could not start)\b/i.test(msg)) {
    return 'SPAWN_FAILED';
  }
  if (/\bexited\b/i.test(msg)) {
    return 'PROCESS_EXITED';
  }
  return 'UNKNOWN';
}

export function agentSupportsOpenTvTools(agent: Pick<LocalAgentInfo, 'id' | 'supportsMcp' | 'acpArgs' | 'acpBin'>): boolean {
  if (agent.id === 'opentv-native' || agent.id === 'codex' || agent.id === 'claude' || agent.id === 'openclaude') {
    return true;
  }
  return Boolean(agent.supportsMcp || agent.acpArgs !== undefined || agent.acpBin);
}

export function getLocalAgentProbeState(
  agent: Pick<LocalAgentInfo, 'id' | 'installed' | 'auth' | 'checkedAt' | 'connectedAt' | 'discoveryError' | 'probeState' | 'models' | 'modelItems'>,
): 'not_installed' | 'unchecked' | 'ready' | 'auth_required' | 'failed' {
  if (agent.id === 'opentv-native') return 'ready';
  if (!agent.installed) return 'not_installed';
  if (agent.probeState) return agent.probeState;
  if (agent.discoveryError) return 'failed';
  if (agent.auth === 'missing') return 'auth_required';
  if (
    agent.checkedAt ||
    agent.connectedAt ||
    agent.auth === 'ready' ||
    agent.modelItems?.some((m) => m.source !== 'alias') ||
    agent.models?.some((m) => m && m !== 'default')
  ) {
    return 'ready';
  }
  return 'unchecked';
}

export function pickPreferredLocalAgent(
  agents: readonly LocalAgentInfo[],
  explicitDefault?: { agentId: string } | null,
): LocalAgentInfo | null {
  if (explicitDefault?.agentId) {
    const chosen = agents.find((a) => a.id === explicitDefault.agentId && a.installed && a.auth !== 'missing');
    if (chosen) return chosen;
  }
  const runnable = agents.filter((a) => a.installed && a.auth !== 'missing');
  if (!runnable.length) return null;
  const ready = runnable.filter((a) => getLocalAgentProbeState(a) === 'ready');
  if (ready.length > 0) {
    return ready.find((a) => a.auth === 'ready') ?? ready[0];
  }
  const unchecked = runnable.filter((a) => getLocalAgentProbeState(a) === 'unchecked');
  if (unchecked.length > 0) return unchecked[0];
  return runnable.find((a) => !a.discoveryError) ?? runnable[0];
}

export function formatReasoningLabel(level: string, isZh = false): string {
  const norm = (level || 'default').trim().toLowerCase();
  const mapZh: Record<string, string> = {
    default: '默认',
    off: '关闭',
    none: '关闭',
    minimal: '极简',
    low: '低',
    medium: '中',
    high: '高',
    xhigh: '极高',
    extra: '极高',
    max: '最高',
    ultra: '极致',
  };
  const mapEn: Record<string, string> = {
    default: 'Default',
    off: 'Off',
    none: 'Off',
    minimal: 'Minimal',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'Extra',
    extra: 'Extra',
    max: 'Max',
    ultra: 'Ultra',
  };
  return (isZh ? mapZh[norm] : mapEn[norm]) ?? (level.charAt(0).toUpperCase() + level.slice(1));
}

export function getAgentModelItems(agent: Pick<LocalAgentInfo, 'models' | 'modelItems'> | undefined): AgentModelOption[] {
  if (!agent) return [];
  if (agent.modelItems && agent.modelItems.length > 0) return agent.modelItems;
  return (agent.models ?? []).map((id) => ({ id, label: id, source: 'cli' as const }));
}

export function matchSupportedReasoning(
  levels: readonly string[] | undefined,
  candidate: string | undefined,
): string | null {
  if (!levels?.length || !candidate || candidate === 'default') return null;
  if (levels.includes(candidate)) return candidate;
  const lower = candidate.toLowerCase();
  const ci = levels.find((item) => item.toLowerCase() === lower);
  if (ci) return ci;
  if (lower === 'ultra') {
    const alias = levels.find((item) => ['ultra', 'max', 'xhigh', 'extra'].includes(item.toLowerCase()));
    if (alias) return alias;
  }
  if (lower === 'xhigh' || lower === 'extra') {
    const alias = levels.find((item) => ['xhigh', 'extra', 'max', 'ultra'].includes(item.toLowerCase()));
    if (alias) return alias;
  }
  if (lower === 'none' || lower === 'off') {
    const alias = levels.find((item) => ['none', 'off'].includes(item.toLowerCase()));
    if (alias) return alias;
  }
  return null;
}

export function isReadOnlyAgentTool(event?: AgentToolEvent): boolean {
  if (!event) return false;
  if (event.status === 'running' || event.status === 'failed') return false;
  if (event.readOnly === true) return true;
  return event.category === 'file_read' || event.category === 'search';
}

export function resolveReasoningForModel(
  nextModel: AgentModelOption | undefined,
  currentReasoning: string | undefined,
  rememberedReasoning?: string,
): string {
  const levels = nextModel?.reasoning;
  if (!levels?.length) return 'default';
  const fromCurrent = matchSupportedReasoning(levels, currentReasoning);
  if (fromCurrent) return fromCurrent;
  const fromMemory = matchSupportedReasoning(levels, rememberedReasoning);
  if (fromMemory) return fromMemory;
  return 'default';
}

export function findChoiceCardOriginTurn<T extends { role: string; choiceCard?: { id: string } }>(
  messages: readonly T[],
  cardId: string,
): { cardMessage?: T; originUser?: T; isLatestTurn?: boolean } {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const candidate = messages[i];
    if (candidate?.role === 'assistant' && candidate.choiceCard?.id === cardId) {
      const isLatestTurn = !messages.slice(i + 1).some((msg) => msg?.role === 'user');
      for (let j = i - 1; j >= 0; j -= 1) {
        if (messages[j]?.role === 'user') {
          return { cardMessage: candidate, originUser: messages[j], isLatestTurn };
        }
      }
      return { cardMessage: candidate, isLatestTurn };
    }
  }
  return {};
}

export interface AgentApprovalDisplay {
  heading: string;
  summary: string;
  target?: string;
  technicalDetail?: string;
}

function tryParseApprovalJson(raw: string): Record<string, unknown> | null {
  if (!raw || !raw.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function clipApprovalText(text: string, maxLen = 140): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1)}…`;
}

function basenameOfApprovalPath(rawPath: string): string {
  const clean = rawPath.trim().replace(/[\\/]+$/, '');
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || clean;
}

const INTERNAL_TOOL_NAME_RE =
  /^(?:(?:mcp[_.:/-]+)?opentv(?:_session)?[_.:/-][a-z0-9_]+|batch_build_workflow|create_canvas_node|add_node|update_node|delete_node|connect_nodes|disconnect_nodes|import_asset|stage_update|create_canvas|instantiate_template|run_workflow|run_node|stitch_video|stitch_video_clips|write_canvas_file|extract_entities|create_story_entity|update_plan|export_project|cancel_job|build_3d_sculta|render_3d_views)$/i;

export function isInternalAgentToolName(value?: string): boolean {
  const trimmed = value?.trim();
  return Boolean(trimmed && INTERNAL_TOOL_NAME_RE.test(trimmed));
}

function extractNodeNameFromText(text?: string): string | undefined {
  if (!text) return undefined;
  const m = /^Node\s+([^\s·:：,，;；()（）]+)/i.exec(text.trim());
  return m?.[1]?.trim() || undefined;
}

function isEnglishSchemaDescription(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || /[\u4e00-\u9fff]/.test(trimmed)) return false;
  return (
    /^(?:Save|Abort|Compile|Render|Export|Cancel|Delete|Remove|Run|Build|Update|Create|Write|Read|List|Stitch|Import|Connect|Disconnect|Generate|Execute)\s+\S+/i.test(
      trimmed,
    ) ||
    /\(text\/director\/image\/video\/audio\/editor\)/i.test(trimmed) ||
    /^Node\s+\S+\s*·\s*(?:Execute|Run|Render|Build|Export|Cancel|Save|Abort|Compile)\s+/i.test(trimmed)
  );
}

function buildApprovalTechnicalDetail(rawTool: string | undefined, rawDetail: string): string | undefined {
  const toolPart = rawTool && isInternalAgentToolName(rawTool) ? rawTool.trim() : '';
  if (toolPart && rawDetail) {
    return rawDetail.includes(toolPart) ? rawDetail : `${toolPart}\n${rawDetail}`;
  }
  return rawDetail || toolPart || undefined;
}

/**
 * Produces a concise, plain-language summary and collapsible technical detail
 * for any OpenTV Agent approval request (both structured tool calls and raw CLI JSON).
 */
export function describeAgentApproval(
  approval: Pick<AgentApproval, 'kind' | 'title' | 'detail' | 'summary' | 'target' | 'tool'>,
  isZh = true,
): AgentApprovalDisplay {
  const rawDetail = typeof approval.detail === 'string' ? approval.detail.trim() : '';
  const parsed = tryParseApprovalJson(rawDetail);
  const rawToolName = approval.tool || (isInternalAgentToolName(approval.target) ? approval.target : undefined);
  const normTool = rawToolName ? normalizeOpenTvToolName(rawToolName) : '';
  const friendlyTarget = approval.target && !isInternalAgentToolName(approval.target) ? approval.target : undefined;
  const technicalDetail = buildApprovalTechnicalDetail(rawToolName, rawDetail);

  const nodeTitle = firstString(
    parsed?.title,
    parsed?.label,
    parsed?.name,
    friendlyTarget,
    extractNodeNameFromText(rawDetail),
    extractNodeNameFromText(approval.summary),
  );
  const nodeId = firstString(parsed?.nodeId, /^Node (.+?) · /.exec(rawDetail)?.[1]);
  const filePath = firstString(parsed?.relativePath, parsed?.path, parsed?.filePath, parsed?.file_path, parsed?.TargetFile);
  const promptPreview = firstString(parsed?.prompt, parsed?.dialogueText);

  if (normTool === 'batch_build_workflow' || normTool === 'opentv_batch_build_workflow') {
    const nodes = Array.isArray(parsed?.nodes) ? parsed.nodes.length : 0;
    const edges = Array.isArray(parsed?.edges) ? parsed.edges.length : 0;
    return {
      heading: isZh ? '搭建画布工作流' : 'Build canvas workflow',
      summary: isZh
        ? nodes > 0
          ? `将在当前画布创建 ${nodes} 个节点并建立 ${edges} 条连线。`
          : '将在当前画布批量创建工作流节点并建立连接。'
        : nodes > 0
          ? `Create ${nodes} nodes and ${edges} connections on the active canvas.`
          : 'Create and connect workflow nodes on the active canvas.',
      target: nodes > 0 ? (isZh ? `${nodes} 个节点` : `${nodes} nodes`) : friendlyTarget,
      technicalDetail,
    };
  }

  if (normTool === 'create_canvas_node' || normTool === 'add_node' || normTool === 'opentv_add_node') {
    const type = firstString(parsed?.type) || 'canvas';
    const typeLabelZh: Record<string, string> = {
      text: '文本节点',
      script: '剧本节点',
      director: '导演节点',
      image: '生图节点',
      video: '视频节点',
      audio: '音频节点',
      editor: '剪辑节点',
    };
    const friendlyType = isZh ? (typeLabelZh[type] ?? `${type} 节点`) : `${type} node`;
    return {
      heading: isZh ? `添加${friendlyType}` : `Add ${friendlyType}`,
      summary: promptPreview
        ? clipApprovalText(promptPreview, 130)
        : isZh
          ? `将在画布上创建「${nodeTitle || friendlyType}」。`
          : `Create "${nodeTitle || friendlyType}" on the canvas.`,
      target: nodeTitle || friendlyType,
      technicalDetail,
    };
  }

  if (['opentv_create_canvas', 'create_canvas', 'opentv_instantiate_template', 'instantiate_template'].includes(normTool)) {
    const fromTemplate = normTool.endsWith('instantiate_template');
    return {
      heading: isZh ? '新建画布' : 'Create canvas',
      summary: fromTemplate
        ? (isZh ? '将在当前项目中从模板新建画布。' : 'Create a canvas from a template in the current project.')
        : (isZh ? '将在当前项目中新建空画布。' : 'Create a blank canvas in the current project.'),
      target: firstString(parsed?.name, parsed?.templateId),
      technicalDetail,
    };
  }

  if (normTool === 'opentv_update_node' || normTool === 'update_node') {
    return {
      heading: isZh ? '更新画布节点' : 'Update canvas node',
      summary: isZh ? '将修改节点的位置或设置。' : 'Change the node’s position or settings.',
      target: nodeId,
      technicalDetail,
    };
  }

  if (['opentv_connect_nodes', 'connect_nodes', 'opentv_disconnect_nodes', 'disconnect_nodes'].includes(normTool)) {
    const disconnect = normTool.endsWith('disconnect_nodes');
    const pair = parsed?.source && parsed?.target ? `${parsed.source} → ${parsed.target}` : undefined;
    return {
      heading: disconnect ? (isZh ? '断开节点连线' : 'Disconnect nodes') : (isZh ? '连接画布节点' : 'Connect nodes'),
      summary: disconnect
        ? (isZh ? '将移除连线，保留两端的节点。' : 'Remove the connection and keep both nodes.')
        : (isZh ? '将在两个节点之间添加连线。' : 'Add a connection between the two nodes.'),
      target: firstString(parsed?.edgeId, pair),
      technicalDetail,
    };
  }

  if (normTool === 'opentv_import_asset' || normTool === 'import_asset') {
    const source = firstString(parsed?.sourcePath, parsed?.assetRelativePath, parsed?.filename);
    return {
      heading: isZh ? '导入项目素材' : 'Import project asset',
      summary: parsed?.createNode
        ? (isZh ? '将导入素材并创建画布节点。' : 'Import the asset and create a canvas node.')
        : (isZh ? '将素材导入当前项目。' : 'Import the asset into the current project.'),
      target: source ? basenameOfApprovalPath(source) : undefined,
      technicalDetail,
    };
  }

  if (normTool === 'opentv_stage_update' || normTool === 'stage_update') {
    return {
      heading: isZh ? '编辑 3D 场景' : 'Edit 3D stage',
      summary: nodeId
        ? (isZh ? '将修改场景节点的设置。' : 'Update the stage settings.')
        : (isZh ? '将在画布上创建或更新场景节点。' : 'Create or update a stage node on the canvas.'),
      target: nodeId,
      technicalDetail,
    };
  }

  if (normTool === 'delete_node' || normTool === 'opentv_delete_node') {
    return {
      heading: isZh ? '移除画布节点' : 'Remove canvas node',
      summary: isZh
        ? `将从当前画布移除节点 ${nodeId || ''} 及其相连的连线。`.trim()
        : `Remove node ${nodeId || ''} and its edges from the canvas.`.trim(),
      target: nodeId || friendlyTarget,
      technicalDetail,
    };
  }

  if (normTool === 'run_workflow' || normTool === 'opentv_run_workflow') {
    const count = Array.isArray(parsed?.nodeIds) ? parsed.nodeIds.length : 0;
    return {
      heading: isZh ? '运行画布工作流' : 'Run canvas workflow',
      summary: isZh
        ? count > 0
          ? `将按依赖顺序运行指定的 ${count} 个节点。`
          : parsed?.all === true ? '将运行当前画布的全部节点。' : '将运行当前画布的工作流。'
        : count > 0
          ? `Run ${count} workflow nodes in dependency order.`
          : parsed?.all === true ? 'Run all nodes on the current canvas.' : 'Run the workflow on the current canvas.',
      target: count > 0 ? (isZh ? `${count} 个节点` : `${count} nodes`) : friendlyTarget,
      technicalDetail,
    };
  }

  if (normTool === 'stitch_video' || normTool === 'stitch_video_clips' || normTool === 'opentv_stitch_video') {
    const clipCount = Array.isArray(parsed?.clipUrlsOrPaths)
      ? parsed.clipUrlsOrPaths.length
      : Array.isArray(parsed?.clipPaths)
        ? parsed.clipPaths.length
        : 0;
    return {
      heading: isZh ? '合成视频' : 'Stitch final video',
      summary: isZh
        ? clipCount > 0
          ? `将拼接 ${clipCount} 段视频与音轨并导出最终成片。`
          : '将拼接项目视频片段与音轨并导出成片。'
        : clipCount > 0
          ? `Concatenate ${clipCount} clips and audio tracks into a final MP4.`
          : 'Stitch project video clips and audio into a final MP4.',
      target: firstString(parsed?.outputTitle, parsed?.outputFilename, friendlyTarget),
      technicalDetail,
    };
  }

  if (normTool === 'run_node' || normTool === 'opentv_run_node' || approval.kind === 'generation') {
    const model = firstString(parsed?.model);
    const displayNode = nodeTitle || nodeId;
    return {
      heading: isZh ? '生成节点素材' : 'Generate node output',
      summary: promptPreview
        ? clipApprovalText(promptPreview, 130)
        : isZh
          ? displayNode
            ? `即将运行节点「${displayNode}」生成实际媒体内容。`
            : '即将运行画布节点生成实际媒体内容。'
          : displayNode
            ? `Run node "${displayNode}" to generate media output.`
            : 'Run canvas node to generate media output.',
      target: model || displayNode || friendlyTarget,
      technicalDetail,
    };
  }

  if (normTool === 'opentv_export_project' || normTool === 'export_project') {
    const output = firstString(parsed?.outputPath, parsed?.filename, parsed?.format, friendlyTarget);
    return {
      heading: isZh ? '导出项目文件' : 'Export project',
      summary: isZh
        ? '将把当前项目打包导出为可分享或归档的文件。'
        : 'Export the current project into a packaged archive.',
      target: output ? basenameOfApprovalPath(output) : undefined,
      technicalDetail,
    };
  }

  if (normTool === 'opentv_cancel_job' || normTool === 'cancel_job') {
    const jobId = firstString(parsed?.jobId, parsed?.id, friendlyTarget);
    return {
      heading: isZh ? '取消运行任务' : 'Cancel running job',
      summary: isZh
        ? jobId
          ? `将中止正在执行的任务「${jobId}」。`
          : '将中止当前正在执行的后台任务。'
        : jobId
          ? `Cancel the running job "${jobId}".`
          : 'Cancel the currently running background job.',
      target: jobId,
      technicalDetail,
    };
  }

  if (normTool === 'opentv_build_3d_sculta' || normTool === 'build_3d_sculta') {
    const targetName = firstString(parsed?.name, parsed?.title, parsed?.stageId, nodeId, friendlyTarget);
    return {
      heading: isZh ? '构建 3D 场景模型' : 'Build 3D scene',
      summary: isZh
        ? '将根据当前脚本与布局构建 3D 场景模型。'
        : 'Compile and build the 3D scene model from the current layout.',
      target: targetName,
      technicalDetail,
    };
  }

  if (normTool === 'opentv_render_3d_views' || normTool === 'render_3d_views') {
    const targetName = firstString(parsed?.name, parsed?.stageId, nodeId, friendlyTarget);
    return {
      heading: isZh ? '渲染 3D 视角图' : 'Render 3D views',
      summary: isZh
        ? '将从 3D 场景渲染多角度参考画面并保存到项目。'
        : 'Render camera views from the 3D scene and save them to the project.',
      target: targetName,
      technicalDetail,
    };
  }

  if (approval.kind === 'file' || normTool === 'write_canvas_file' || normTool === 'opentv_write_canvas_file') {
    const plainDetailPath =
      !filePath && !friendlyTarget && rawDetail && !rawDetail.startsWith('{') && !rawDetail.startsWith('[')
        ? rawDetail
            .split(/\r?\n/)
            .map((line) => line.trim())
            .find(Boolean)
        : undefined;
    const base = filePath
      ? basenameOfApprovalPath(filePath)
      : friendlyTarget || (plainDetailPath ? basenameOfApprovalPath(plainDetailPath) : undefined);
    return {
      heading: isZh ? '写入项目文件' : 'Edit project file',
      summary: isZh
        ? base
          ? `即将保存更改到「${base}」。`
          : '即将向当前项目工作区写入文件更改。'
        : base
          ? `Apply proposed changes to "${base}".`
          : 'Apply proposed file changes in the project workspace.',
      target: base,
      technicalDetail,
    };
  }

  if (approval.kind === 'command') {
    const cmdText = firstString(parsed?.command, parsed?.CommandLine, parsed?.cmd) || rawDetail;
    const singleLine = cmdText.replace(/\s+/g, ' ').trim();
    const firstToken = singleLine ? basenameOfApprovalPath(singleLine.split(' ')[0] || '') : undefined;
    return {
      heading: isZh ? '执行本地命令' : 'Run command',
      summary: singleLine
        ? clipApprovalText(singleLine, 110)
        : isZh
          ? '将在当前项目目录运行终端命令。'
          : 'Run a command in the project workspace.',
      target: friendlyTarget || firstToken,
      technicalDetail: cmdText || technicalDetail,
    };
  }

  const rawSummary = approval.summary?.trim();
  const safeSummary =
    rawSummary && !rawSummary.startsWith('{') && !rawSummary.startsWith('[') && !(isZh && isEnglishSchemaDescription(rawSummary))
      ? rawSummary
      : undefined;
  const fallbackSummary =
    safeSummary ||
    (isZh ? '确认后将执行这一步操作，完成后继续下一步。' : 'Approve this step to proceed.');
  return {
    heading: approval.title?.trim() && !isInternalAgentToolName(approval.title) ? approval.title.trim() : (isZh ? '确认执行操作' : 'Confirm action'),
    summary: clipApprovalText(fallbackSummary, 140),
    target: friendlyTarget || nodeTitle || (filePath ? basenameOfApprovalPath(filePath) : undefined),
    technicalDetail,
  };
}

function humanizeRawAgentError(raw: string, isZh: boolean): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/\bvideo_concurrency_limit_exceeded\b/i.test(trimmed)) {
    return mediaLimitMessage('video_concurrency_limit_exceeded', isZh);
  }
  if (/\btier_limit_exceeded\b/i.test(trimmed)) {
    return mediaLimitMessage('tier_limit_exceeded', isZh);
  }
  if (/\binsufficient_balance\b|\bHTTP\s*402\b/i.test(trimmed)) {
    return mediaLimitMessage('insufficient_balance', isZh);
  }
  if (/\bCANVAS_REVISION_CONFLICT\b/i.test(trimmed)) {
    return mediaLimitMessage('CANVAS_REVISION_CONFLICT', isZh);
  }
  if (/\brequest_state_unknown\b|\bHTTP\s*409\b/i.test(trimmed)) {
    return isZh
      ? '云端任务状态确认中，请稍候或核对后再试，避免重复扣费。'
      : 'Confirming cloud task status. Wait a moment or check workspace orders before retrying.';
  }
  if (/\bHTTP\s*429\b|\brate_limited\b|\btoo many requests\b/i.test(trimmed)) {
    return mediaLimitMessage('rate_limited', isZh);
  }
  if (/\bHTTP\s*5\d\d\b/i.test(trimmed)) {
    return isZh
      ? '云端服务暂时繁忙，请稍后重试。'
      : 'Cloud service is temporarily busy. Please try again shortly.';
  }
  return undefined;
}

export function formatConsumerAgentError(
  rawError: string,
  isZh = true,
): { summary: string; detail?: string } {
  const trimmed = (rawError || '').trim();
  if (/thread\s+[0-9a-f-]+\s+already has an active writer/i.test(trimmed)) {
    return {
      summary: isZh
        ? '上一步仍在后台收尾，请稍等片刻后点击「继续执行」。'
        : 'The previous step is still wrapping up in the background. Click Continue in a moment to resume.',
      detail: trimmed,
    };
  }
  if (/ECONNREFUSED|Failed to fetch|NetworkError/i.test(trimmed)) {
    return {
      summary: isZh
        ? '与本地 Agent 服务的连接已中断，请检查服务状态后点击「继续执行」。'
        : 'Connection to the local Agent service was interrupted. Check Agent status and click Continue.',
      detail: trimmed,
    };
  }
  if (/MissingProviderCredentialsError|API key is missing|No enabled provider/i.test(trimmed)) {
    return {
      summary: isZh
        ? '当前模型提供商尚未配置凭证，请先在设置中登录 OpenDesign 或填写 API Key。'
        : 'No model provider credentials configured. Sign in to OpenDesign or add an API key in Settings.',
      detail: trimmed,
    };
  }
  const friendlyLimit = humanizeRawAgentError(trimmed, isZh);
  if (friendlyLimit) {
    return {
      summary: friendlyLimit,
      detail: trimmed,
    };
  }
  return { summary: trimmed };
}

export const CANVAS_EDIT_DECLINED = 'Canvas edit was not approved. Retry and click “Approve”.';

const TOOL_LABELS_ZH: Record<string, string> = {
  [CANVAS_EDIT_DECLINED]: '画布修改未获批准。请重试并点击「确认执行」。',
  'Inspected canvas workflow': '检查画布工作流',
  'Updated execution plan': '更新执行计划',
  'Checked available AI models': '查看可用 AI 模型',
  'Listed project assets': '列出项目素材',
  'Listed studio projects': '查看项目列表',
  'Listed project canvases': '查看画布列表',
  'Browsed workflow templates': '浏览工作流模板',
  'Created project': '创建项目',
  'Inspected project details': '读取项目信息',
  'Exported project archive': '导出项目包',
  'Created canvas': '新建画布',
  'Updated canvas node': '更新画布节点',
  'Removed canvas node': '移除画布节点',
  'Connected workflow nodes': '连接画布节点',
  'Disconnected workflow nodes': '断开节点连线',
  'Built canvas workflow': '搭建画布工作流',
  'Generated node output': '生成节点素材',
  'Run canvas workflow': '运行画布工作流',
  'Generate node output': '生成节点输出',
  'Executed canvas workflow': '执行画布工作流',
  'Stitched final video': '合成最终视频',
  'Extracted characters & story entities': '提取角色与场景设定',
  'Applied workflow template': '应用工作流模板',
  'Cancelled background job': '取消后台任务',
  'Executed command': '执行本地命令',
  'Created file': '新建文件',
  'Updated project files': '修改项目文件',
  'Deleted file': '删除文件',
  'Listed directory': '列出目录文件',
  'Read file': '读取文件',
  'Searched workspace': '搜索工作区',
  'Web tool': '联网查询',
  'Wrote canvas file': '写入画布脚本',
  'opentv write canvas file': '写入画布脚本',
};

export function localizeAgentToolLabel(label: string, isZh: boolean): string {
  if (label === 'Stitched final video with FFmpeg') label = 'Stitched final video';
  if (!isZh || !label) return label;
  const exact = TOOL_LABELS_ZH[label];
  if (exact) return exact;
  if (label.startsWith('Added node: ')) return `添加节点：${label.slice('Added node: '.length)}`;
  if (label.startsWith('Updated node: ')) return `更新节点：${label.slice('Updated node: '.length)}`;
  if (label.startsWith('Created project: ')) return `创建项目：${label.slice('Created project: '.length)}`;
  if (label.startsWith('Created canvas: ')) return `新建画布：${label.slice('Created canvas: '.length)}`;
  const builtMatch = /^Built workflow \((\d+) nodes\)$/.exec(label);
  if (builtMatch) return `搭建工作流（${builtMatch[1]} 个节点）`;
  if (label.startsWith('Wrote ')) return `写入 ${label.slice('Wrote '.length)}`;
  if (label.startsWith('Created ')) return `新建 ${label.slice('Created '.length)}`;
  if (label.startsWith('Edited ')) return `编辑 ${label.slice('Edited '.length)}`;
  if (label.startsWith('Deleted ')) return `删除 ${label.slice('Deleted '.length)}`;
  if (label.startsWith('Read ')) return `读取 ${label.slice('Read '.length)}`;
  if (label.startsWith('Listed ')) return `列出 ${label.slice('Listed '.length)}`;
  if (label.startsWith('Searched web: ')) return `联网搜索：${label.slice('Searched web: '.length)}`;
  if (label.startsWith('Searched ')) return `搜索 ${label.slice('Searched '.length)}`;
  if (label.startsWith('Fetched ')) return `抓取 ${label.slice('Fetched '.length)}`;
  return label;
}

function summarizeParsedToolJson(
  obj: Record<string, unknown>,
  normTool: string,
  isZh: boolean,
): string | undefined {
  const filePath = firstString(obj.relativePath, obj.path, obj.filePath, obj.file_path);
  if (filePath) return filePath.length <= 48 ? filePath : shortTargetName(filePath);

  const canvasObj = obj.canvas && typeof obj.canvas === 'object' && !Array.isArray(obj.canvas)
    ? (obj.canvas as Record<string, unknown>)
    : undefined;
  const nodesArr = Array.isArray(canvasObj?.nodes) ? canvasObj.nodes : Array.isArray(obj.nodes) ? obj.nodes : undefined;
  const edgesArr = Array.isArray(canvasObj?.edges) ? canvasObj.edges : Array.isArray(obj.edges) ? obj.edges : undefined;
  if (nodesArr) {
    const n = nodesArr.length;
    const e = edgesArr?.length ?? 0;
    if (e > 0) return isZh ? `${n} 个节点 · ${e} 条连线` : `${n} nodes · ${e} edges`;
    return isZh ? `${n} 个节点` : `${n} nodes`;
  }

  if (Array.isArray(obj.entities) && obj.entities.length > 0) {
    return isZh ? `${obj.entities.length} 个角色/设定` : `${obj.entities.length} entities`;
  }
  const entityObj = obj.entity && typeof obj.entity === 'object' && !Array.isArray(obj.entity)
    ? (obj.entity as Record<string, unknown>)
    : undefined;
  const entityName = firstString(entityObj?.name, obj.name, obj.title, obj.label);
  if (entityName) return clipApprovalText(entityName, 60);

  const nodeObj = obj.node && typeof obj.node === 'object' && !Array.isArray(obj.node)
    ? (obj.node as Record<string, unknown>)
    : undefined;
  const nodeName = firstString(nodeObj?.label, nodeObj?.title, nodeObj?.name, nodeObj?.id, obj.nodeId);
  if (nodeName) return clipApprovalText(nodeName, 60);

  if (typeof obj.count === 'number' && Number.isFinite(obj.count)) {
    if (normTool === 'opentv_update_plan' || normTool === 'update_plan') {
      return isZh ? `${obj.count} 项计划` : `${obj.count} steps`;
    }
    return isZh ? `${obj.count} 项` : `${obj.count} items`;
  }

  return undefined;
}

/**
 * Formats an AgentToolEvent summary for single-line timeline display so raw JSON
 * payloads (including server-truncated JSON) never leak into user-facing rows.
 */
export function formatAgentToolSummary(
  ev: Pick<AgentToolEvent, 'tool' | 'summary' | 'outputPreview'>,
  isZh = true,
): string | undefined {
  const raw = ev.summary?.trim();
  if (!raw) return undefined;
  if (raw === CANVAS_EDIT_DECLINED) return localizeAgentToolLabel(raw, isZh);

  const friendlyError = humanizeRawAgentError(raw, isZh);
  if (friendlyError) return friendlyError;

  const normTool = ev.tool ? normalizeOpenTvToolName(ev.tool) : '';
  let jsonCandidate: string | undefined;
  if (raw.startsWith('{') || raw.startsWith('[')) {
    jsonCandidate = raw;
  } else {
    // Strip embedded raw JSON fragments after a label/prefix (e.g. `Built workflow (6 nodes) {"canvas":...`)
    const embeddedMatch = /(?:\s|^|:\s*)(\{"[^"]+"\s*:|\[\{)/.exec(raw);
    if (embeddedMatch) {
      const jsonIdx = embeddedMatch.index + embeddedMatch[0].lastIndexOf(embeddedMatch[1]);
      jsonCandidate = raw.slice(jsonIdx).trim();
    } else {
      return raw;
    }
  }

  const parsed = tryParseApprovalJson(jsonCandidate) ?? tryParseApprovalJson(ev.outputPreview?.trim() ?? '');
  if (parsed) {
    return summarizeParsedToolJson(parsed, normTool, isZh);
  }

  // Fallback extraction for truncated JSON strings (only accept complete quoted values)
  const pathMatch = /"(?:relativePath|path|filePath|file_path)"\s*:\s*"([^"\\]{1,120})"/.exec(jsonCandidate);
  if (pathMatch?.[1]) {
    return pathMatch[1].length <= 48 ? pathMatch[1] : shortTargetName(pathMatch[1]);
  }
  const nameMatch = /"(?:name|title|label)"\s*:\s*"([^"\\]{1,60})"/.exec(jsonCandidate);
  if (nameMatch?.[1]) {
    return clipApprovalText(nameMatch[1], 60);
  }
  const countMatch = /"count"\s*:\s*(\d+)/.exec(jsonCandidate);
  if (countMatch?.[1]) {
    if (normTool === 'opentv_update_plan' || normTool === 'update_plan') {
      return isZh ? `${countMatch[1]} 项计划` : `${countMatch[1]} steps`;
    }
    return isZh ? `${countMatch[1]} 项` : `${countMatch[1]} items`;
  }
  const nodeIdMatch = /"nodeId"\s*:\s*"([^"\\]{1,60})"/.exec(jsonCandidate);
  if (nodeIdMatch?.[1]) {
    return clipApprovalText(nodeIdMatch[1], 60);
  }

  return undefined;
}
