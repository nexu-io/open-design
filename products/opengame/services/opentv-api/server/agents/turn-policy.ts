import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { isAgentAssetPath } from '../../../../packages/opentv-shared/agent-import.ts';
import { parseWorkflowScope } from '../../../../packages/opentv-shared/workflow-scope.ts';
import type { TurnGuard } from './turn-guard.ts';
import type { CanvasNode } from '../../../../packages/opentv-shared/types.ts';
import type { ProjectStore } from '../projects/store.ts';

export class AgentImportError extends Error {}

const guidance = '请把普通素材拖进对话，或在当前消息里用引号写出文件的完整路径。不能导入敏感文件。';
const importCommand = /^(?:请|帮我|请帮我|把|请把|将|请将|please\s+)?(?:导入|添加|使用|用|上传|加载|import\b|add\b|use\b|load\b|attach\b)/i;

// Only the raw current user turn can grant a local read. The model receives
// project references, never a tool for opening a path supplied in tool arguments.
export async function importTurnFiles(store: ProjectStore, projectId: string, text: string, signal: AbortSignal) {
  const input = text.trim();
  if (!importCommand.test(input) && !/^(?:请)?(?:把|将).+(?:导入|添加|用作)/.test(input) && !/^(?:["'“]?)(?:~?\/|[a-z]:[\\/])/i.test(input)) return text;
  if (/不要|禁止|别|不许|取消|[?？]|\b(?:not|don't|never|avoid)\b/i.test(input)) return text;
  const matches = input.matchAll(/(?:^|[\s，、：]|把|将|导入|使用|添加|上传|加载|用)(?:["'“]((?:~?\/|[a-z]:[\\/])[^"'”\r\n]+)["'”]|((?:~?\/|[a-z]:[\\/])[^\s,，、。"'”]+))/gi);
  let result = input;
  for (const match of matches) {
    const raw = match[1] ?? match[2];
    // Slash commands in prose are not filenames. Quoted paths still validate.
    if (!match[1] && /^\/[\w-]+$/.test(raw)) continue;
    if (store.hosted) {
      throw new AgentImportError(`${BRAND.displayName} 无法导入服务器本地路径。请上传文件或选择当前项目中的素材。`
        + ' / Upload the file or select an asset in the current project. Server paths are unavailable.');
    }
    try {
      signal.throwIfAborted();
      const file = raw.startsWith('~/') ? path.join(homedir(), raw.slice(2)) : raw;
      if (!path.isAbsolute(file) || /^(?:\\\\|\/\/)|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(raw) ||
          !isAgentAssetPath(raw) || file.slice(path.parse(file).root.length).includes(':')) throw Error();
      const canonical = await realpath(file);
      if (!isAgentAssetPath(canonical) ||
          path.relative(await realpath(path.dirname(file)), canonical) !== path.basename(file) ||
          (await lstat(file)).isSymbolicLink()) throw Error();
      const handle = await open(canonical, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const info = await handle.stat();
        const current = await lstat(canonical);
        if (!info.isFile() || info.nlink !== 1 || info.ino !== current.ino || info.dev !== current.dev ||
            await realpath(canonical) !== canonical) throw Error();
        signal.throwIfAborted();
        const asset = await store.importAssetFile(projectId, canonical,
          { filename: path.basename(file), source: 'local' }, { handle, signal });
        result = result.replace(raw, asset.relativePath);
      } finally {
        await handle.close();
      }
    } catch {
      signal.throwIfAborted();
      throw new AgentImportError(guidance);
    }
  }
  return result;
}

export function requiresConfirmation(name: string, args: Record<string, unknown>) {
  switch (name) {
    case 'opentv_batch_build_workflow': return args.replaceExisting === true;
    case 'opentv_stage_update': return Boolean(args.presetId) && !args.glbRelativePath;
    case 'opentv_build_3d_sculta':
    case 'opentv_render_3d_views':
    case 'opentv_run_node':
    case 'opentv_run_workflow':
    case 'opentv_delete_node':
    case 'opentv_disconnect_nodes':
    case 'opentv_extract_entities': return true;
    default: return false;
  }
}

function currentCommand(text: string) {
  return text.trim().replace(/[。！!]$/, '').replace(/^(?:请帮我|请|帮我|please\s+)/i, '').trim();
}

const selectedRun = /^(?:(?:重新)?(?:运行|执行)(?:选中的?|所选)节点|(?:re)?run (?:the )?selected nodes?)$/i;
const workflowRun = /^(?:(?:基于(?:新|更新后|修改后)?的?(?:剧本|剧情|分镜|故事|脚本)[，,]\s*)?(?:重新)?(?:运行|执行)(?:整个工作流|工作流|全部节点|所有节点)|(?:re)?run (?:the )?(?:whole workflow|workflow|all nodes))$/i;

// A selection is a reference, never implicit permission to expand the run.
export function workflowPreflight(guard: TurnGuard, text: string, args: Record<string, unknown>) {
  const command = currentCommand(text);
  const issue = guard.workflowIssue(args, selectedRun.test(command));
  if (issue) return issue;
  if (workflowRun.test(command) && !guard.binding.executionScope) return 'scope';
}

// Only the current user's direct instruction for one selected target can
// increase the version count. Tool arguments and history cannot opt in.
export function requestedVideoVersions(text: string, selected: string[]) {
  if (selected.length !== 1) return 1;
  const command = currentCommand(text).replace(/\.$/, '');
  const zh = command.replace(/^先确认再运行(?:选中的?|所选)(?:视频)?节点[，,]\s*/, '');
  const count = /^(?:生成|制作)\s*([两二三四五六七八九十]|10|[2-9])\s*个?版本?(?:视频)?$/.exec(zh)?.[1];
  if (count) return Number(count) || '零一二三四五六七八九十'.indexOf(count.replace('两', '二'));
  const en = /^(?:generate|make|create) ([a-z]+|10|[2-9]) (?:video )?(?:versions|variants|takes)$/i.exec(command)?.[1];
  if (!en) return 1;
  const words = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  return Number(en) || words.indexOf(en.toLowerCase()) + 2;
}

// Match a complete imperative, never a substring of a question, negative,
// example or quoted instruction. Spend each named target at most once.
export function turnAuthorization(text: string, selected: string[], nodes: CanvasNode[], canvasId?: string, scope?: 'all' | 'selected') {
  const remaining = new Set<string>();
  const command = currentCommand(text);
  const action = /^(删除|删掉|移除|生成|运行|执行|delete\b|remove\b|generate\b|run\b)\s*(.+)$/i.exec(command);
  const deletion = Boolean(action && /^(删除|删掉|移除|delete|remove)$/i.test(action[1]));
  const target = action?.[2].trim() ?? '';
  const group = /^(?:这|选中的?|所选)?([一二三四五六七八九十]|\d+)?(?:个|段|张)?(视频|图片|图像|节点)$/.exec(target);
  if (group || /^(?:这个节点|选中节点|选中的节点|this node|(?:the )?selected nodes?)$/i.test(target)) {
    const count = group?.[1];
    const size = count ? Number(count) || '零一二三四五六七八九十'.indexOf(count) : undefined;
    const kind = group?.[2] === '视频' ? 'video' : /图片|图像/.test(target) ? 'image' : undefined;
    const candidates = nodes.filter(n => (!kind || n.type === kind) &&
      (selected.length ? selected.includes(n.id) : Boolean(size && kind && target.startsWith('这'))));
    if (candidates.length && (size ? candidates.length === size : selected.length === candidates.length) &&
        (!/这个|this node/i.test(target) || candidates.length === 1)) {
      for (const node of candidates) remaining.add(node.id);
    }
  } else if (action && !/[?？"“”'\n]|不要|取消|禁止|\b(?:not|never)\b/i.test(target)) {
    const parts = target.replace(/^(?:节点|(?:the )?nodes?\s+)/i, '').split(/[,，、]|\s+and\s+/i);
    for (const part of parts) {
      const matches = nodes.filter(n => [n.id, n.data.label].includes(part.trim()));
      if (matches.length !== 1) { remaining.clear(); break; }
      remaining.add(matches[0].id);
    }
  }
  // Only an explicit scope and matching imperative can grant a workflow rerun.
  let scopedRun = selectedRun.test(command) ? 'selected' : workflowRun.test(command) && scope;
  if (workflowRun.test(command)) remaining.clear();
  return (name: string, args: Record<string, unknown>) => {
    if (args.canvasId && args.canvasId !== canvasId) return false;
    if (name === 'opentv_run_workflow' && scopedRun) {
      let targets;
      try { targets = parseWorkflowScope(args); } catch { return false; }
      if (scopedRun === 'selected' && ('all' in targets || targets.nodeIds.some(id => !selected.includes(id)))) return false;
      scopedRun = false;
      remaining.clear();
      return true;
    }
    if (!action) return false;
    if (deletion) return name === 'opentv_delete_node' && remaining.delete(String(args.nodeId));
    if (name === 'opentv_run_node') {
      const granted = remaining.delete(String(args.nodeId));
      if (granted) scopedRun = false;
      return granted;
    }
    if (name !== 'opentv_run_workflow') return false;
    const ids = args.nodeIds;
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || !ids.every(id => remaining.has(id))) return false;
    for (const id of ids) remaining.delete(id);
    return true;
  };
}
