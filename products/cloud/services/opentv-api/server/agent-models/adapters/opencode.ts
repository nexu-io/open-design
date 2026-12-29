import { searchDirs } from '../../toolchain.ts';
import { buildExternalAgentEnv } from '../../agents/environment.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { posix, win32 } from 'node:path';
import { findNodeAtLocation, getNodeValue, parseTree, type ParseError } from 'jsonc-parser';
import type { AgentAdapter, AgentContext, FieldEdit, SwitchTarget } from '../types.ts';

const provider = 'opentv-go';

// Only fixed adapter messages are safe for display. Parser and filesystem
// exceptions can contain configuration snippets or private paths.
export class ConfigIssue extends Error {}
export function reason(error: unknown, fallback: string) {
  return error instanceof ConfigIssue ? error.message : fallback;
}

async function location(ctx: AgentContext) {
  const path = ctx.platform === 'win32' ? win32 : posix;
  const explicit = ctx.env.OPENCODE_CONFIG?.trim();
  if (explicit) {
    if (!path.isAbsolute(explicit)) throw new ConfigIssue('OPENCODE_CONFIG 必须是绝对路径。');
    const file = path.normalize(explicit);
    return { dir: path.dirname(file), file, found: await ctx.exists(file) };
  }
  const base = ctx.env.XDG_CONFIG_HOME?.trim() || path.join(ctx.home, '.config');
  const dir = ctx.env.OPENCODE_CONFIG_DIR?.trim() || path.join(base, 'opencode');
  if (!path.isAbsolute(dir)) throw new ConfigIssue('OpenCode 配置目录必须是绝对路径。');
  for (const name of ['opencode.jsonc', 'opencode.json']) {
    const file = path.join(dir, name);
    if (await ctx.exists(file)) return { dir, file, found: true };
  }
  return { dir, file: path.join(dir, 'opencode.json'), found: false };
}

// Both adapters probe only fixed CLI names. Config-only installations (e.g.
// a desktop client without a PATH entry) can still be detected separately.
export async function detectCli(ctx: AgentContext, name: 'opencode' | 'hermes') {
  const win = ctx.platform === 'win32';
  const path = win ? win32 : posix;
  for (const dir of searchDirs(ctx.env, ctx.platform, ctx.home)) {
    for (const suffix of win ? ['.exe', '.cmd'] : ['']) {
      const file = path.join(dir, name + suffix);
      if (!await ctx.exists(file)) continue;
      // A Windows npm shim is a batch file. Don't run a shell to inspect it.
      if (suffix === '.cmd' || ctx.platform !== process.platform) return { installed: true };
      try {
        const { stdout, stderr } = await promisify(execFile)(file, ['--version'], {
          cwd: ctx.home, env: buildExternalAgentEnv(ctx.env), windowsHide: true, timeout: 3000, maxBuffer: 65536,
        });
        const version = /\bv?(\d+\.\d+\.\d+)\b/i.exec(stdout + '\n' + stderr)?.[1];
        return { installed: true, version };
      } catch {
        return { installed: true };
      }
    }
  }
  return { installed: false };
}

async function config(ctx: AgentContext, file: string) {
  if (ctx.env.OPENCODE_CONFIG_CONTENT?.trim()) {
    throw new ConfigIssue('OPENCODE_CONFIG_CONTENT 可能覆盖文件设置，请先取消该环境变量。');
  }
  const source = await ctx.readText(file);
  const errors: ParseError[] = [];
  const root = parseTree(source?.trim() || '{}', errors, { allowTrailingComma: true });
  if (errors.length || root?.type !== 'object') throw new ConfigIssue('OpenCode 配置不是有效的 JSONC 对象。');

  // Prefer an existing GO declaration, otherwise follow the file's provider schema.
  const native = findNodeAtLocation(root, ['providers']);
  const v2 = !!native && (!!findNodeAtLocation(native, [provider]) || !findNodeAtLocation(root, ['provider', provider]));
  const section = v2 ? 'providers' : 'provider';
  const options = v2 ? 'settings' : 'options';
  for (const path of [[section], [section, provider], [section, provider, options], [section, provider, 'models']]) {
    const node = findNodeAtLocation(root, path);
    if (node && node.type !== 'object') throw new ConfigIssue('OpenCode 服务商配置必须是对象。');
  }
  const list = (name: string) => findNodeAtLocation(root, [name])?.children?.map(node => node.value);
  const enabled = list('enabled_providers');
  if (list('disabled_providers')?.includes(provider) || (enabled && !enabled.includes(provider))) {
    throw new ConfigIssue('OpenCode 服务商列表未允许 OpenDesign GO。');
  }
  const policies = findNodeAtLocation(root, ['policies']);
  const rules = policies ? JSON.stringify(getNodeValue(policies)) : '';
  const policyWarning = rules.includes('"provider.use"') && rules.includes('"deny"');
  return { root, v2, section, options, policyWarning };
}

function fields({ v2, section, options }: Awaited<ReturnType<typeof config>>, target: SwitchTarget): FieldEdit[] {
  const prefix = [section, provider];
  const ids = new Set([...target.models, target.model]);
  return [
    { path: [...prefix, 'name'], value: 'OpenDesign GO' },
    { path: [...prefix, v2 ? 'package' : 'npm'], value: v2 ? '@opencode/ai/providers/openai-compatible' : '@ai-sdk/openai-compatible' },
    { path: [...prefix, options, 'baseURL'], value: target.linkBaseUrl.replace(/\/+$/, '') + '/v1' },
    { path: [...prefix, options, 'apiKey'], value: target.apiKey, secret: true },
    ...Array.from(ids, id => ({ path: [...prefix, 'models', id, 'name'], value: id })),
    { path: ['model'], value: provider + '/' + target.model },
  ];
}

export const opencodeAdapter: AgentAdapter = {
  id: 'opencode',
  displayName: 'OpenCode',
  restartHint: '重启 OpenCode 并新开会话后生效。',
  async detect(ctx) {
    const cli = await detectCli(ctx, 'opencode');
    const notes: string[] = [];
    let selected;
    try {
      selected = await location(ctx);
    } catch (error) {
      return { ...cli, configFiles: [], notes, unsupportedReason: reason(error, '无法确定 OpenCode 配置路径。') };
    }
    const { dir, file, found } = selected;
    const path = ctx.platform === 'win32' ? win32 : posix;
    const legacy = path.join(dir, 'config.json');
    if (legacy !== file && await ctx.exists(legacy)) notes.push('检测到旧版 config.json，切换不会修改该文件。');
    const installed = cli.installed || found || await ctx.exists(dir);
    const result = { ...cli, installed, configFiles: [file], notes };
    try {
      const current = await config(ctx, file);
      if (current.policyWarning) notes.push('OpenCode policies 包含 provider.use 拒绝规则，可能阻止使用 OpenDesign GO。');
      return result;
    } catch (error) {
      return { ...result, unsupportedReason: reason(error, '无法读取 OpenCode 配置。') };
    }
  },
  async planEnable(ctx, target) {
    const { file } = await location(ctx);
    const current = await config(ctx, file);
    // OpenCode accepts comments and trailing commas even in .json files.
    return [{ file, format: 'jsonc', private: true, edits: fields(current, target) }];
  },
  async verify(ctx, target) {
    try {
      const { file } = await location(ctx);
      const current = await config(ctx, file);
      const problems = fields(current, target)
        .filter(({ path, value }) => findNodeAtLocation(current.root, path)?.value !== value)
        .map(({ path }) => path.join('.'));
      return { ok: !problems.length, problems };
    } catch {
      return { ok: false, problems: ['无法读取或解析 OpenCode 配置。'] };
    }
  },
};
