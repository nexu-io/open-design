import { lookup, parseConfig } from '../engine/patch.ts';
import type { AgentAdapter, AgentContext, FieldEdit, SwitchTarget } from '../types.ts';
import { paths, probeCli, verifyFields } from './codex.ts';

const tiers = [
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'ANTHROPIC_DEFAULT_FABLE_MODEL',
];

const routingKeys = [
  'ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL',
  'ANTHROPIC_DEFAULT_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL', ...tiers,
];
const otherProviders = [
  'CLAUDE_CODE_USE_MANTLE', 'CLAUDE_CODE_USE_GATEWAY',
  'ANTHROPIC_CUSTOM_HEADERS', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST',
];

function configFile(ctx: AgentContext) {
  return paths(ctx).resolve(ctx.home, ctx.env.CLAUDE_CONFIG_DIR?.trim() || '.claude', 'settings.json');
}

function fields(target: SwitchTarget): FieldEdit[] {
  return [
    { path: ['model'], value: target.model },
    { path: ['env', 'ANTHROPIC_BASE_URL'], value: target.linkBaseUrl.replace(/\/+$/, '') },
    { path: ['env', 'ANTHROPIC_AUTH_TOKEN'], value: target.apiKey, secret: true },
    ...tiers.map(key => ({ path: ['env', key], value: target.model })),
    // Don't send a previous provider's x-api-key to Link. Legacy model
    // overrides in settings.env also take precedence over the model setting.
    { path: ['env', 'ANTHROPIC_API_KEY'], value: undefined, secret: true },
    { path: ['env', 'ANTHROPIC_MODEL'], value: undefined },
    { path: ['env', 'ANTHROPIC_DEFAULT_MODEL'], value: undefined },
    { path: ['env', 'ANTHROPIC_SMALL_FAST_MODEL'], value: undefined },
    { path: ['env', 'CLAUDE_CODE_SUBAGENT_MODEL'], value: undefined },
  ];
}

function overrides(key: string, value: unknown) {
  const text = String(value ?? '').trim();
  return key.startsWith('CLAUDE_CODE_USE_') ? /^(1|true|yes)$/i.test(text) : !!text;
}

async function readSettings(ctx: AgentContext, file: string) {
  const raw = await ctx.readText(file);
  return raw === null ? undefined : parseConfig('json', raw);
}

function routingConflict(config: unknown) {
  const env = lookup(config, ['env']);
  if (!config || typeof config !== 'object' || Array.isArray(config)
    || (env !== undefined && (!env || typeof env !== 'object' || Array.isArray(env)))) {
    return 'Claude Code 配置格式无效。';
  }
  if (lookup(config, ['modelOverrides']) !== undefined) return 'Claude Code 的 modelOverrides 会覆盖模型选择。';
  if (overrides('apiKeyHelper', lookup(config, ['apiKeyHelper'])) ||
      otherProviders.some(key => overrides(key, lookup(env, [key])))) {
    return 'Claude Code 已配置其他认证方式或服务商。';
  }
}

async function unsupported(ctx: AgentContext) {
  const override = [...routingKeys, ...otherProviders].find(key => overrides(key, ctx.env[key]));
  if (override) return `环境变量 ${override} 可能覆盖 Claude Code 配置。`;
  const p = paths(ctx);
  const dir = {
    darwin: '/Library/Application Support/ClaudeCode',
    linux: '/etc/claude-code',
    win32: p.join(ctx.env.ProgramFiles || 'C:\\Program Files', 'ClaudeCode'),
  }[ctx.platform];
  const policy = await readSettings(ctx, p.join(dir, 'managed-settings.json'));
  if ((policy !== undefined && routingConflict(policy))
    || ['model', 'availableModels', 'modelOverrides'].some(key => lookup(policy, [key]) !== undefined)
    || routingKeys.some(key => overrides(key, lookup(policy, ['env', key])))
    || await ctx.exists(p.join(dir, 'managed-settings.d'))) {
    return '组织策略可能限制 Claude Code 模型或服务商。';
  }
  const config = await readSettings(ctx, configFile(ctx));
  return config === undefined ? undefined : routingConflict(config);
}

export const claudeAdapter: AgentAdapter = {
  id: 'claude',
  displayName: 'Claude Code',
  restartHint: '切换或恢复后，请完全退出 Claude Code 并重新启动。',
  async detect(ctx) {
    const result = await probeCli(ctx, 'claude', '2.0.17', configFile(ctx), [
      '终端或系统环境变量里的 ANTHROPIC_* 优先于 settings.json，已导出的需要取消后重开终端。',
      'Terminal or system ANTHROPIC_* variables override settings.json. Unset exported variables and reopen the terminal.',
    ]);
    if (result.installed && !result.unsupportedReason) {
      try {
        result.unsupportedReason = await unsupported(ctx);
      } catch {
        result.unsupportedReason = '无法读取 Claude Code 配置或组织策略。';
      }
    }
    return result;
  },
  async planEnable(ctx, target) {
    const file = configFile(ctx);
    const config = await readSettings(ctx, file);
    const edits = fields(target).filter(edit => edit.value !== undefined || lookup(config, edit.path) !== undefined);
    return [{ file, format: 'json', private: true, edits }];
  },
  async verify(ctx, target) {
    try {
      const config = await readSettings(ctx, configFile(ctx));
      if (config === undefined) return { ok: false, problems: ['settings.json'] };
      const conflict = routingConflict(config);
      if (conflict) return { ok: false, problems: [conflict] };
      return verifyFields(config, fields(target));
    } catch {
      return { ok: false, problems: ['settings.json'] };
    }
  },
};
