import { searchDirs } from '../../toolchain.ts';
import { buildExternalAgentEnv } from '../../agents/environment.ts';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { lookup, parseConfig } from '../engine/patch.ts';
import type { AgentAdapter, AgentContext, DetectResult, FieldEdit, SwitchTarget } from '../types.ts';

const run = promisify(execFile);

export function paths(ctx: AgentContext) {
  return ctx.platform === 'win32' ? path.win32 : path.posix;
}

export function missingCli(code: unknown, windows: boolean) {
  return code === 'ENOENT' || (windows && Number(code) === 9009);
}

// Both CLIs ship native binaries and Windows npm shims. Only fixed command
// names reach cmd.exe. Never include CLI output in errors or status notes.
export async function probeCli(
  ctx: AgentContext, name: 'codex' | 'claude', minimum: string, file: string, notes: string[],
): Promise<DetectResult> {
  const result: DetectResult = { installed: false, configFiles: [file], notes };
  const win = ctx.platform === 'win32';
  const p = paths(ctx);
  const env = buildExternalAgentEnv(ctx.env);
  const dirs = searchDirs(env, ctx.platform, ctx.home);
  env.PATH = dirs.filter(Boolean).join(p.delimiter);
  if (win) {
    delete env.Path;
    const extensions = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(ext => /^\.(com|exe|bat|cmd)$/i.test(ext));
    let found = false;
    for (const dir of dirs) {
      if ((await Promise.all(extensions.map(ext => ctx.exists(p.join(dir, name + ext))))).some(Boolean)) {
        found = true;
        break;
      }
    }
    if (!found) return result;
  }
  try {
    const command = win ? p.join(env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe') : name;
    const args = win ? ['/d', '/c', name, '--version'] : ['--version'];
    const { stdout, stderr } = await run(command, args, {
      env, cwd: win ? p.dirname(command) : ctx.home, timeout: 5000, windowsHide: true, maxBuffer: 65536,
    });
    result.version = /\b\d+\.\d+\.\d+\b/.exec(stdout + '\n' + stderr)?.[0];
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (missingCli(code, win)) return result;
  }
  result.installed = true;
  if (!result.version) {
    result.unsupportedReason = '无法确认命令行版本，请检查安装。';
  } else {
    const actual = result.version.split('.').map(Number);
    const minimumParts = minimum.split('.').map(Number);
    const firstDifference = actual.findIndex((n, i) => n !== minimumParts[i]);
    if (firstDifference >= 0 && actual[firstDifference] < minimumParts[firstDifference]) {
      result.unsupportedReason = `请升级到 ${minimum} 或更高版本。`;
    }
  }
  return result;
}

export function verifyFields(config: unknown, edits: FieldEdit[]) {
  const problems = edits.filter(edit => lookup(config, edit.path) !== edit.value)
    .map(edit => edit.path.join('.'));
  return { ok: problems.length === 0, problems };
}

function configFile(ctx: AgentContext) {
  return paths(ctx).resolve(ctx.home, ctx.env.CODEX_HOME?.trim() || '.codex', 'config.toml');
}

function fields(target: SwitchTarget): FieldEdit[] {
  const provider = ['model_providers', 'opendesign'];
  return [
    { path: ['model_provider'], value: 'opendesign' },
    { path: ['model'], value: target.model },
    { path: [...provider, 'name'], value: 'OpenDesign GO' },
    { path: [...provider, 'base_url'], value: target.linkBaseUrl.replace(/\/+$/, '') + '/v1' },
    { path: [...provider, 'wire_api'], value: 'responses' },
    { path: [...provider, 'requires_openai_auth'], value: false },
    // Provider-local auth leaves the ChatGPT login and keychain untouched.
    { path: [...provider, 'experimental_bearer_token'], value: target.apiKey, secret: true },
  ];
}

function routingConflict(config: unknown) {
  const profile = lookup(config, ['profile']);
  if (typeof profile === 'string' && ['model', 'model_provider'].some(
    key => lookup(config, ['profiles', profile, key]) !== undefined,
  )) return '当前 Codex 配置档会覆盖模型或服务商。';

  // A pre-existing provider can supply credentials or headers independently
  // of our bearer token. Never redirect those credentials to another host.
  const provider = lookup(config, ['model_providers', 'opendesign']);
  if (provider !== undefined && (!provider || typeof provider !== 'object' || Array.isArray(provider)
    || ['aws', 'auth', 'env_key', 'http_headers', 'env_http_headers', 'query_params', 'gateway_oauth']
      .some(key => Object.hasOwn(provider, key)))) {
    return '已有的 opendesign 服务商配置存在冲突。';
  }
}

async function readToml(ctx: AgentContext, file: string) {
  const raw = await ctx.readText(file);
  return raw === null ? undefined : parseConfig('toml', raw);
}

async function unsupported(ctx: AgentContext) {
  const p = paths(ctx);
  const system = ctx.platform === 'win32'
    ? p.join(ctx.env.ProgramData || 'C:\\ProgramData', 'OpenAI', 'Codex') : '/etc/codex';
  const systemConfig = await readToml(ctx, p.join(system, 'config.toml'));
  const conflict = routingConflict(systemConfig);
  if (conflict) return conflict;
  for (const file of ['requirements.toml', 'managed_config.toml']) {
    const policy = await readToml(ctx, p.join(system, file));
    const allowed = lookup(policy, ['allowed_model_providers']);
    if (['model', 'model_provider', 'model_catalog_json'].some(key => lookup(policy, [key]) !== undefined)
      || lookup(policy, ['model_providers', 'opendesign']) !== undefined
      || allowed !== undefined) {
      return '组织策略限制了 Codex 模型或服务商。';
    }
  }
  return routingConflict(await readToml(ctx, configFile(ctx)));
}

export const codexAdapter: AgentAdapter = {
  id: 'codex',
  displayName: 'Codex',
  restartHint: '重启 Codex 并新建会话后生效。',
  async detect(ctx) {
    const result = await probeCli(ctx, 'codex', '0.50.0', configFile(ctx), [
      'Codex 可能按服务商分开显示会话，恢复后可查看原来的会话。',
    ]);
    if (result.installed && !result.unsupportedReason) {
      try {
        result.unsupportedReason = await unsupported(ctx);
      } catch {
        result.unsupportedReason = '无法读取 Codex 配置或组织策略。';
      }
    }
    return result;
  },
  async planEnable(ctx, target) {
    return [{ file: configFile(ctx), format: 'toml', private: true, edits: fields(target) }];
  },
  async verify(ctx, target) {
    try {
      const config = await readToml(ctx, configFile(ctx));
      if (config === undefined) return { ok: false, problems: ['config.toml'] };
      const conflict = routingConflict(config);
      if (conflict) return { ok: false, problems: [conflict] };
      return verifyFields(config, fields(target));
    } catch {
      return { ok: false, problems: ['config.toml'] };
    }
  },
};
