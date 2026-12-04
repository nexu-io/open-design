import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { ByokChatProviderConfig, InstanceProviderInfo } from '@open-design/contracts';

const protocols = new Set(['openai', 'anthropic', 'azure', 'google', 'ollama', 'senseaudio', 'aihubmix']);

interface InstanceProvider {
  info: InstanceProviderInfo;
  provider: ByokChatProviderConfig;
}

/** Only operator environment variables can choose the destination and key file. */
export async function readInstanceProvider(env: NodeJS.ProcessEnv = process.env): Promise<InstanceProvider | null> {
  const label = env.OD_INSTANCE_PROVIDER_LABEL?.trim();
  const protocol = env.OD_INSTANCE_PROVIDER_PROTOCOL?.trim();
  const model = env.OD_INSTANCE_PROVIDER_MODEL?.trim();
  const baseUrl = env.OD_INSTANCE_PROVIDER_BASE_URL?.trim();
  const keyFile = env.OD_INSTANCE_PROVIDER_KEY_FILE;
  if (!label || !protocol || !protocols.has(protocol) || !model || model.toLowerCase() === 'default'
    || !baseUrl || !keyFile || !isAbsolute(keyFile)) return null;
  try {
    const url = new URL(baseUrl);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
    const file = await open(keyFile, 'r');
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 16384) return null;
      const apiKey = (await file.readFile('utf8')).trim();
      if (!apiKey || /[\s\x00-\x1f]/u.test(apiKey)) return null;
      const provider = { protocol: protocol as ByokChatProviderConfig['protocol'], baseUrl, apiKey, model, requiresApiKey: true };
      return {
        info: { label, protocol: provider.protocol, baseUrl, model, keySuffix: apiKey.length > 4 ? apiKey.slice(-4) : '' },
        provider,
      };
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}
