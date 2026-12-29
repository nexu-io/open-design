export type BrandFallbackSymbol =
  | 'server'
  | 'terminal'
  | 'code'
  | 'plug'
  | 'sparkles'
  | 'cloud'
  | 'opentv';

export interface BrandIconSpec {
  readonly file?: string;
  readonly markFile?: string;
  readonly monochrome?: boolean;
  readonly padded?: boolean;
  readonly symbol?: BrandFallbackSymbol;
}

/**
 * Canonical brand artwork registry shared across Providers, Local Agents,
 * MCP Clients, Models, and Select/Picker controls.
 */
export const BRAND_ICON_SPECS: Readonly<Record<string, BrandIconSpec>> = Object.freeze({
  opentv: { symbol: 'opentv' },
  opendesign: { file: 'opendesign.svg', monochrome: true },
  atlascloud: { file: 'atlascloud.svg', monochrome: true },
  fal: { file: 'fal-color.svg' },
  wavespeed: { file: 'wavespeed.svg', monochrome: true },
  openrouter: { file: 'openrouter-color.svg' },
  'new-api': { file: 'newapi-color.svg' },
  openai: { file: 'openai.svg', monochrome: true },
  gemini: { file: 'gemini-color.svg' },
  deepseek: { file: 'deepseek-color.svg' },
  comfyui: { file: 'comfyui-color.svg' },
  minimax: { file: 'minimax-color.svg' },
  antigravity: { file: 'antigravity-color.svg' },
  codex: { file: 'codex-color.svg', markFile: 'codex-mark.svg', padded: true },
  'claude-code': { file: 'claudecode-color.svg' },
  anthropic: { file: 'anthropic.svg', monochrome: true },
  hermes: { file: 'hermesagent.svg', monochrome: true },
  'cursor-agent': { file: 'cursor.svg', monochrome: true },
  opencode: { file: 'opencode.svg', monochrome: true },
  vscode: { file: 'vscode-color.svg' },
  workbuddy: { file: 'workbuddy-color.svg', padded: true },
  codebuddy: { file: 'codebuddy-color.svg', padded: true },
  kimi: { file: 'kimi-color.svg' },
  copilot: { file: 'githubcopilot.svg', monochrome: true },
  qwencloud: { file: 'qwen-color.svg' },
  pi: { file: 'pi-text.svg', monochrome: true },
  kiro: { file: 'kiro-color.svg' },
  kilo: { file: 'kilocode.svg', monochrome: true },
  mistral: { file: 'mistral-color.svg' },
  amp: { file: 'amp-color.svg' },
  devin: { file: 'devin-color.svg' },
  grok: { file: 'grok.svg', monochrome: true },
  qoder: { file: 'qoder-color.svg' },
  trae: { file: 'trae-color.svg' },
  mimo: { file: 'xiaomimimo.svg', monochrome: true },
  cline: { file: 'cline.svg', monochrome: true },
  aider: { symbol: 'terminal' },
  atomcode: { symbol: 'code' },
  bob: { symbol: 'terminal' },

  // Model & vendor marks
  bytedance: { file: 'models/bytedance-color.svg' },
  alibaba: { file: 'models/alibaba-color.svg' },
  google: { file: 'models/google-color.svg' },
  'nano-banana': { file: 'models/nano-banana-color.svg' },
  flux: { file: 'models/flux.svg', monochrome: true },
  suno: { file: 'models/suno.svg', monochrome: true },
  elevenlabs: { file: 'models/elevenlabs.svg', monochrome: true },
  sandai: { file: 'models/sandai.svg', padded: true },
  happywan: { file: 'models/happywan.svg', padded: true },

  // Additional BYOK / gateway providers
  doubao: { file: 'doubao-color.svg' },
  zhipu: { file: 'zhipu-color.svg' },
  moonshot: { file: 'moonshot.svg', monochrome: true },
  ollama: { file: 'ollama.svg', monochrome: true },
  lmstudio: { file: 'lmstudio.svg', monochrome: true },
  groq: { file: 'groq.svg', monochrome: true },
  together: { file: 'together-color.svg' },
  fireworks: { file: 'fireworks-color.svg' },
  nvidia: { file: 'nvidia-color.svg' },
  perplexity: { file: 'perplexity-color.svg' },
  huggingface: { file: 'huggingface-color.svg' },
  'azure-openai': { file: 'azure-color.svg' },
  'aws-bedrock': { file: 'bedrock-color.svg' },
  vertexai: { file: 'vertexai-color.svg' },
  silicon: { file: 'siliconcloud-color.svg' },
  aihubmix: { file: 'aihubmix-color.svg' },
  '302ai': { file: 'ai302-color.svg' },
  dashscope: { file: 'bailian-color.svg' },
  modelscope: { file: 'modelscope-color.svg' },
  stepfun: { file: 'stepfun-color.svg' },
  baichuan: { file: 'baichuan-color.svg' },
  vercel: { file: 'vercel.svg', monochrome: true },
  cerebras: { file: 'cerebras-color.svg' },
  poe: { file: 'poe-color.svg' },
  zai: { file: 'zai.svg', monochrome: true },
});

const PROVIDER_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'opendesign-account': 'opendesign',
  account: 'opendesign',
  opendesign: 'opendesign',
  'local-minimax-h3': 'minimax',
  'openai-compatible': 'openai',
  'fal-ai': 'fal',
  wavespeedai: 'wavespeed',
  siliconflow: 'silicon',
  qwen: 'qwencloud',
  bailian: 'dashscope',
  gateway: 'vercel',
  azure: 'azure-openai',
  bedrock: 'aws-bedrock',
});

const AGENT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'opentv-native': 'opentv',
  builtin: 'opentv',
  native: 'opentv',
  agy: 'antigravity',
  antigravity: 'antigravity',
  claude: 'claude-code',
  openclaude: 'claude-code',
  'claude-desktop': 'claude-code',
  'claude-code': 'claude-code',
  'openai-codex': 'codex',
  codex: 'codex',
  dsh: 'deepseek',
  reasonix: 'deepseek',
  deepseek: 'deepseek',
  cursor: 'cursor-agent',
  'cursor-agent': 'cursor-agent',
  qwen: 'qwencloud',
  vibe: 'mistral',
  'grok-build': 'grok',
  'trae-cli': 'trae',
  hermes: 'hermes',
  opencode: 'opencode',
  workbuddy: 'workbuddy',
  vscode: 'vscode',
});

const MCP_CLIENT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'claude-code': 'claude-code',
  claude: 'claude-code',
  'claude-desktop': 'claude-code',
  codex: 'codex',
  antigravity: 'antigravity',
  agy: 'antigravity',
  cursor: 'cursor-agent',
  'cursor-agent': 'cursor-agent',
  vscode: 'vscode',
  dsh: 'deepseek',
  deepseek: 'deepseek',
  opencode: 'opencode',
  workbuddy: 'workbuddy',
  chatgpt: 'openai',
  openai: 'openai',
});

export function resolveProviderBrandId(
  input: { id?: string; kind?: string } | string | null | undefined,
): string | undefined {
  if (!input) return undefined;
  const rawId = (typeof input === 'string' ? input : input.id)?.trim().toLowerCase();
  const kind = typeof input === 'string' ? undefined : input.kind?.trim().toLowerCase();

  if (rawId) {
    const mapped = PROVIDER_ALIASES[rawId] ?? rawId;
    if (mapped in BRAND_ICON_SPECS) return mapped;
  }

  if (kind) {
    if (kind === 'opendesign-account') return 'opendesign';
    if (kind === 'atlascloud') return 'atlascloud';
    if (kind === 'fal') return 'fal';
    if (kind === 'wavespeed') return 'wavespeed';
    if (kind === 'local-video') return 'minimax';
  }

  return undefined;
}

export function resolveAgentBrandId(
  input: { id?: string; icon?: string; isCustom?: boolean } | string | null | undefined,
): string | undefined {
  if (!input) return undefined;
  if (typeof input === 'string') {
    const key = input.trim().toLowerCase();
    const mapped = AGENT_ALIASES[key] ?? key;
    return mapped in BRAND_ICON_SPECS ? mapped : undefined;
  }

  if (input.isCustom) return undefined;

  const iconKey = input.icon?.trim().toLowerCase();
  if (iconKey) {
    const mappedIcon = AGENT_ALIASES[iconKey] ?? iconKey;
    if (mappedIcon in BRAND_ICON_SPECS) return mappedIcon;
  }

  const idKey = input.id?.trim().toLowerCase();
  if (idKey) {
    const mappedId = AGENT_ALIASES[idKey] ?? idKey;
    if (mappedId in BRAND_ICON_SPECS) return mappedId;
  }

  return undefined;
}

export function resolveMcpClientBrandId(
  clientId?: string | null,
  hostId?: string | null,
): string | undefined {
  for (const candidate of [clientId, hostId]) {
    const key = candidate?.trim().toLowerCase();
    if (!key) continue;
    const mapped = MCP_CLIENT_ALIASES[key] ?? key;
    if (mapped in BRAND_ICON_SPECS) return mapped;
  }
  return undefined;
}

const MEDIA_MODEL_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:byteplus[-/]|bytedance\/|doubao-)?seedance(?:[-/.]|$)/, 'bytedance'],
  [/^(?:byteplus[-/]|bytedance\/|doubao-)?seedream(?:[-/.]|$)/, 'bytedance'],
  [/(?:^|\/)(?:byteplus|doubao|bytedance)(?:[-/]|$)/, 'bytedance'],
  [/^(?:google\/)?nano-banana(?:[-/.]|$)/, 'nano-banana'],
  [/^(?:google\/)?(?:veo|imagen)(?:[-/.0-9]|$)/, 'google'],
  [/^(?:fal-ai\/|black-forest-labs\/)?flux(?:[-/.]|$)/, 'flux'],
  [/^(?:(?:fal-ai|alibaba)\/)?happy-?wan(?:[-/.0-9]|$)/, 'happywan'],
  [/^(?:(?:fal-ai|alibaba)\/)?wan(?:[-/.0-9]|$)/, 'alibaba'],
  [/^suno(?:[-/]|$)/, 'suno'],
  [/^elevenlabs(?:[-/]|$)/, 'elevenlabs'],
  [/^(?:sand-?ai\/)?magi(?:[-/.0-9]|$)/, 'sandai'],
  [/^(?:minimax[-/]|hailuo)/, 'minimax'],
];

const TEXT_MODEL_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:gpt[-.]|o[1-9](?:-|$)|chatgpt-|dall-e|text-embedding-|whisper-|sora(?:-|$)|tts-)/, 'openai'],
  [/^(?:claude|anthropic|opus|sonnet|haiku|fable)(?:[-.]|$)/, 'claude-code'],
  [/^gemini(?:-|$)/, 'gemini'],
  [/^deepseek(?:-|$)/, 'deepseek'],
  [/^qwen(?:[0-9.-]|$)/, 'qwencloud'],
  [/^kimi(?:-|$)/, 'kimi'],
  [/^moonshot(?:-|$)/, 'moonshot'],
  [/^grok(?:-|$)/, 'grok'],
  [/^glm(?:-|$)/, 'zhipu'],
  [/^(?:mistral|codestral|magistral|devstral)(?:-|$)/, 'mistral'],
  [/^minimax(?:-|$)/, 'minimax'],
  [/^doubao(?:-|$)/, 'doubao'],
];

export function resolveModelBrandId(
  modelId: string,
  fallbackBrandId?: string,
): string | undefined {
  const raw = String(modelId || '').trim();
  if (raw.toLowerCase().startsWith('local-agent/')) {
    const agentId = raw.slice('local-agent/'.length).trim();
    const agentBrand = resolveAgentBrandId(agentId);
    if (agentBrand) return agentBrand;
  }

  const stripped = raw
    .toLowerCase()
    .replace(/^[a-z0-9-]+:/, '');

  if (stripped) {
    for (const [pattern, brand] of MEDIA_MODEL_PATTERNS) {
      if (pattern.test(stripped)) return brand;
    }
    const leaf = stripped.split('/').pop() || '';
    for (const [pattern, brand] of TEXT_MODEL_PATTERNS) {
      if (pattern.test(leaf)) return brand;
    }
  }

  return fallbackBrandId && fallbackBrandId in BRAND_ICON_SPECS ? fallbackBrandId : undefined;
}
