import { DEFAULT_MODEL_OPTION, execAgentFile } from './shared.js';
import { sanitizeCustomModel } from '../models.js';
import type { RuntimeAgentDef, RuntimeEnv, RuntimeModelOption } from '../types.js';

const RESPONSES_PROVIDER = 'openai-responses';
const RESPONSES_PREFIX = `${RESPONSES_PROVIDER}:`;

function latestGptModels(models: RuntimeModelOption[]): Set<string> {
  const latest = new Map<string, { slug: string; major: number; minor: number }>();
  for (const { id } of models) {
    const slug = id.startsWith(RESPONSES_PREFIX) ? id.slice(RESPONSES_PREFIX.length) : id;
    const match = /^gpt-(\d+)(?:\.(\d+))?-(sol|astra|terra|luna)$/u.exec(slug);
    if (!match?.[3]) continue;
    const [, majorText, minorText] = match;
    const family = match[3];
    const major = Number(majorText);
    const minor = Number(minorText ?? 0);
    const previous = latest.get(family);
    if (!previous || major > previous.major || (major === previous.major && minor > previous.minor)) {
      latest.set(family, { slug, major, minor });
    }
  }
  return new Set([...latest.values()].map(({ slug }) => slug));
}

async function listModels(
  bin: string,
  env: RuntimeEnv,
  provider?: typeof RESPONSES_PROVIDER,
): Promise<RuntimeModelOption[]> {
  const args = provider ? ['models', '--provider', provider] : ['models'];
  try {
    const { stdout } = await execAgentFile(bin, args, {
      env,
      timeout: 15_000,
      maxBuffer: 1024 * 1024,
    });
    const models = new Map<string, RuntimeModelOption>();
    // Freehand prints one model ID per line, optionally followed by a display name.
    for (const line of String(stdout).split(/\r?\n/u)) {
      const match = /^(\S+)(?:\s+\((.+)\))?$/u.exec(line.trim());
      const slug = sanitizeCustomModel(match?.[1]);
      if (!slug || slug === 'default' || slug.startsWith(RESPONSES_PREFIX)) continue;
      const id = provider ? `${RESPONSES_PREFIX}${slug}` : slug;
      if (!sanitizeCustomModel(id)) continue;
      const name = match?.[2] ?? slug;
      models.set(id, { id, label: provider ? `${name} (OpenAI Responses)` : name });
    }
    return [...models.values()];
  } catch {
    return [];
  }
}

export const freehandAgentDef = {
  id: 'freehand',
  name: 'Freehand',
  bin: 'freehand',
  versionArgs: ['--version'],
  fallbackModels: [DEFAULT_MODEL_OPTION],
  fetchModels: async (bin, env) => {
    const [current, responses] = await Promise.all([
      listModels(bin, env),
      listModels(bin, env, RESPONSES_PROVIDER),
    ]);
    if (env.OD_FREEHAND_LATEST_GPT_ONLY !== '1') {
      return [DEFAULT_MODEL_OPTION, ...current, ...responses];
    }
    const latest = latestGptModels([...current, ...responses]);
    return [
      DEFAULT_MODEL_OPTION,
      ...current.filter(({ id }) => !id.startsWith('gpt-') || latest.has(id)),
      ...responses.filter(({ id }) => latest.has(id.slice(RESPONSES_PREFIX.length))),
    ];
  },
  buildArgs: (_prompt, _images, _dirs, { model } = {}) => {
    if (!model || model === 'default') return ['acp'];
    if (model.startsWith(RESPONSES_PREFIX)) {
      const slug = model.slice(RESPONSES_PREFIX.length);
      if (!sanitizeCustomModel(slug)) throw new Error('Invalid Freehand Responses model ID');
      return ['--provider', RESPONSES_PROVIDER, `--model=${slug}`, 'acp'];
    }
    return [`--model=${model}`, 'acp'];
  },
  streamFormat: 'acp-json-rpc',
  acpModelViaArgs: true,
  installUrl: 'https://github.com/microsoft/FreeHand',
  docsUrl: 'https://github.com/microsoft/FreeHand/blob/main/docs/acp.md',
} satisfies RuntimeAgentDef;
