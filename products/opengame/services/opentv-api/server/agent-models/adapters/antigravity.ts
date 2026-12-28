// Gateway projection and install locations adapted from farion1231/cc-switch (MIT),
// agy_config.rs, live/project/agy.rs and services/provider/agy_direct.rs.
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { posix, win32 } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { buildExternalAgentEnv } from '../../agents/environment.ts';
import { searchDirs } from '../../toolchain.ts';
import type { AgentAdapter, AgentContext, DetectResult, FieldEdit, SwitchTarget } from '../types.ts';

const restartHint = '请重启 Antigravity 桌面版，并在新终端中启动 agy。';

function paths(ctx: AgentContext) {
  const windows = ctx.platform === 'win32';
  const path = windows ? win32 : posix;
  const env = windows
    ? Object.fromEntries(Object.entries(ctx.env).map(([key, value]) => [key.toUpperCase(), value]))
    : ctx.env;
  const home = (...parts: string[]) => path.join(ctx.home, ...parts);
  const local = env.LOCALAPPDATA || home('AppData', 'Local');
  const admin = windows
    ? path.join(env.PROGRAMDATA || 'C:\\ProgramData', 'Antigravity', 'admin_settings.json')
    : ctx.platform === 'darwin'
      ? '/Library/Application Support/Antigravity/admin_settings.json'
      : '/etc/antigravity/admin_settings.json';
  return { path, env, home, local, admin };
}

function version(value: unknown): string | undefined {
  return typeof value === 'string' ? /^v?(\d+\.\d+(?:\.\d+){0,2})(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.exec(value.trim())?.[1] : undefined;
}

async function readMetadata(ctx: AgentContext, file: string) {
  try {
    return JSON.parse((await ctx.readText(file) ?? 'null').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

async function managedGateway(ctx: AgentContext, file: string) {
  try {
    const text = await ctx.readText(file);
    if (text === null) return await ctx.exists(file);
    const policy = JSON.parse(text.replace(/^\uFEFF/, ''));
    return !policy || typeof policy !== 'object' || Array.isArray(policy)
      || Object.hasOwn(policy, 'gateway') || Object.hasOwn(policy, 'models');
  } catch {
    return true;
  }
}

const run = promisify(execFile);

export function windowsProbeEnv(ctx: AgentContext, file: string) {
  const { SYSTEMROOT, WINDIR, TEMP, USERPROFILE, PATH } = paths(ctx).env;
  return { SYSTEMROOT: SYSTEMROOT || 'C:\\Windows', WINDIR, TEMP, USERPROFILE, PATH, AGY_DESKTOP_FILE: file };
}

// Packaged desktop releases may omit resources/app/package.json or use a binary plist.
// Read native metadata without launching the desktop or interpolating paths into commands.
async function nativeVersion(ctx: AgentContext, file: string) {
  if (ctx.platform !== process.platform) return undefined;
  const options = { timeout: 5000, maxBuffer: 16384, windowsHide: true };
  try {
    if (ctx.platform === 'darwin') {
      const { stdout } = await run('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', file], options);
      return version(stdout);
    }
    if (ctx.platform === 'win32') {
      const env = windowsProbeEnv(ctx, file);
      const shell = win32.join(env.SYSTEMROOT, 'System32/WindowsPowerShell/v1.0/powershell.exe');
      const { stdout } = await run(shell, [
        '-NoProfile', '-NonInteractive', '-Command',
        '[System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:AGY_DESKTOP_FILE).ProductVersion',
      ], { ...options, env });
      return version(stdout);
    }
  } catch {
    // Native metadata may be unavailable on managed systems. Use existing files below.
  }
  return undefined;
}

interface Installation { version?: string }

async function desktop(ctx: AgentContext): Promise<Installation | undefined> {
  const { path, home, local, env } = paths(ctx);
  if (ctx.platform === 'darwin') {
    for (const dir of ['/Applications', home('Applications')]) {
      const contents = path.join(dir, 'Antigravity.app', 'Contents');
      if (await ctx.exists(path.join(contents, 'Resources/app/product.json'))) continue;
      const file = path.join(contents, 'Info.plist');
      if (!await ctx.exists(file)) continue;
      // The context decodes strict UTF-8. Binary plists still identify an installation.
      const plist = await ctx.readText(file).catch(() => null);
      const match = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist ?? '');
      return { version: version(match?.[1]) ?? await nativeVersion(ctx, file) };
    }
  } else {
    const windows = ctx.platform === 'win32';
    const dirs = windows
      ? [path.join(local, 'Programs', 'Antigravity'), path.join(env.PROGRAMFILES || 'C:\\Program Files', 'Antigravity')]
      : ['/opt/Antigravity', '/usr/share/antigravity', '/usr/lib/antigravity',
        '/usr/bin', '/usr/local/bin', home('.local/bin'), home('.local/share/antigravity')];
    for (const dir of dirs) {
      const binary = path.join(dir, windows ? 'Antigravity.exe' : 'antigravity');
      if (!await ctx.exists(binary)) continue;
      const executable = windows ? binary : await realpath(binary).catch(() => binary);
      const resources = path.join(path.dirname(executable), 'resources');
      // The older VS Code-based IDE uses the same product name.
      if (await ctx.exists(path.join(resources, 'app/product.json'))) continue;
      const pkg = await readMetadata(ctx, path.join(resources, 'app/package.json'));
      if (windows || pkg || await ctx.exists(path.join(resources, 'app.asar')) ||
          await ctx.exists(path.join(resources, 'app-update.yml'))) {
        return { version: version(pkg?.version) ?? await nativeVersion(ctx, binary) };
      }
    }
    if (!windows) {
      for (const dir of new Set([env.XDG_CONFIG_HOME, home('.config')])) {
        if (dir && await ctx.exists(path.join(dir, 'Antigravity/app_storage.json')) &&
            !await ctx.exists(path.join(dir, 'Antigravity/User/settings.json'))) return {};
      }
    }
  }
  return undefined;
}

async function cli(ctx: AgentContext, probeVersion: boolean): Promise<Installation | undefined> {
  const { path, home, local, env } = paths(ctx);
  const windows = ctx.platform === 'win32';
  const dirs = [
    ...searchDirs(env, ctx.platform, ctx.home),
    ...(windows ? [path.join(local, 'agy/bin')] : ['/usr/bin']),
    home('.gemini/bin'),
  ];
  for (const dir of new Set(dirs)) {
    const binary = path.join(dir, windows ? 'agy.exe' : 'agy');
    if (!await ctx.exists(binary)) continue;
    if (!probeVersion || ctx.platform !== process.platform) return {};
    try {
      const { stdout, stderr } = await run(binary, ['--version'], {
        cwd: path.parse(binary).root,
        env: buildExternalAgentEnv(ctx.env, undefined, { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }),
        timeout: 3000, maxBuffer: 16384, windowsHide: true,
      });
      return { version: /\bv?(\d+\.\d+\.\d+)\b/.exec(stdout + '\n' + stderr)?.[1] };
    } catch {
      return {};
    }
  }
  return await ctx.exists(home('.gemini/antigravity-cli')) ? {} : undefined;
}

async function inspect(ctx: AgentContext, probeVersion: boolean): Promise<DetectResult> {
  const { home, env, admin } = paths(ctx);
  const current = home('.gemini/config/config.json');
  const legacy = home('.antigravity/settings.json');
  const settings = home('.gemini/antigravity-cli/settings.json');
  const [app, agy, hasCurrent, hasLegacy, managed, preferences] = await Promise.all([
    desktop(ctx), cli(ctx, probeVersion), ctx.exists(current), ctx.exists(legacy), managedGateway(ctx, admin), readMetadata(ctx, settings),
  ]);
  // agy has its own release series. Only desktop versions determine the migration.
  const [major, minor] = app?.version?.split('.').map(Number) ?? [];
  const before = (cutoff: number) => major < 2 || (major === 2 && minor < cutoff);
  const useLegacy = app?.version ? before(30) : hasLegacy && !hasCurrent;
  const explicitGemini = preferences?.modelProvider === 'gemini';
  const notes = [
    `桌面版：${app ? app.version ?? '已检测到，版本未知' : '未检测到'}。agy：${agy ? agy.version ?? '已检测到，版本未知' : '未检测到'}。`,
    `${app?.version ? '使用' : '未识别桌面版本，按现有文件推断使用'}${useLegacy ? '旧版 ~/.antigravity/settings.json' : '新版 ~/.gemini/config/config.json'}。`,
    '使用 OpenDesign GO 期间，Antigravity 无法使用 Google 登录。没有模型目录接口时，上下文窗口统一显示 200K。',
    restartHint,
  ];
  const reasons: string[] = [];
  if (app?.version && before(15)) reasons.push('企业网关需要 Antigravity 2.15 或更高版本。');
  if (!app && agy?.version) {
    const [major, minor, patch] = agy.version.split('.').map(Number);
    if (major < 1 || (major === 1 && (minor < 2 || (minor === 2 && patch < 15)))) {
      reasons.push('请将 agy 升级到 1.2.15 或更高版本。');
    }
  }
  if (managed) reasons.push('检测到组织配置 admin_settings.json，可能覆盖用户网关。');
  if (Object.entries(env).some(([name, value]) => name.startsWith('AGY_LLM_GATEWAY_') && !!value?.trim())) {
    reasons.push('AGY_LLM_GATEWAY_* 环境变量可能覆盖用户网关。');
  }
  if (explicitGemini) {
    const warning = 'agy 已单独设置 Gemini 模式，不会跟随网关。';
    if (app) notes.push(warning);
    else reasons.push(warning);
  }
  return {
    installed: !!(app || agy || hasLegacy || hasCurrent),
    version: app?.version ?? agy?.version,
    configFiles: useLegacy ? [legacy, current] : [current, legacy],
    unsupportedReason: reasons.length ? reasons.join('') : undefined,
    notes,
  };
}

function fields(target: SwitchTarget): FieldEdit[] {
  const ids = new Set([...target.models, target.model].filter(id => id.trim()));
  return [
    { path: ['gateway', 'enabled'], value: true },
    { path: ['gateway', 'url'], value: target.linkBaseUrl.replace(/\/+$/, '').replace(/\/v1$/, '') },
    { path: ['gateway', 'apiKey'], value: target.apiKey, secret: true },
    { path: ['gateway', 'wireProtocol'], value: 'openai' },
    { path: ['models', 'defaultModelId'], value: target.model },
    { path: ['models', 'list'], value: Array.from(ids, modelId => ({ modelId })) },
  ];
}

async function readConfig(ctx: AgentContext, file: string) {
  try {
    const text = await ctx.readText(file);
    const config = text === null ? {} : JSON.parse(text.replace(/^\uFEFF/, ''));
    for (const obj of [config, config.gateway, config.models]) {
      if (obj !== undefined && (!obj || typeof obj !== 'object' || Array.isArray(obj))) throw new Error();
    }
    return config;
  } catch {
    // JSON.parse errors can contain excerpts of the user's API key.
    throw new Error('无法读取 Antigravity 配置，请检查 JSON 格式和文件权限。');
  }
}

export const antigravityAdapter: AgentAdapter = {
  id: 'antigravity',
  displayName: 'Antigravity',
  restartHint,
  detect: ctx => inspect(ctx, true),
  async planEnable(ctx, target) {
    const { configFiles: [file], unsupportedReason } = await inspect(ctx, false);
    if (unsupportedReason) throw new Error(unsupportedReason);
    const config = await readConfig(ctx, file);
    const edits = fields(target);
    // Never forward another gateway's credentials (e.g. x-goog-api-key) to Link.
    if (config.gateway?.customHeaders !== undefined) {
      edits.push({ path: ['gateway', 'customHeaders'], value: undefined, secret: true });
    }
    return [{ file, format: 'json', private: true, edits }];
  },
  async verify(ctx, target) {
    try {
      const { configFiles: [file], unsupportedReason } = await inspect(ctx, false);
      if (unsupportedReason) return { ok: false, problems: [unsupportedReason] };
      const config = await readConfig(ctx, file);
      const problems: string[] = [];
      for (const { path: [section, field], value } of fields(target)) {
        if (!isDeepStrictEqual(config[section]?.[field], value)) problems.push(`${section}.${field} 不匹配。`);
      }
      if (config.gateway?.customHeaders !== undefined) problems.push('gateway.customHeaders 未清除。');
      return { ok: problems.length === 0, problems };
    } catch {
      return { ok: false, problems: ['无法读取或解析 Antigravity 配置。'] };
    }
  },
};
