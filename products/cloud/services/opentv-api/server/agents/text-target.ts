import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import lockfile from 'proper-lockfile';
import { appendTextPath } from '../providers/text-url.ts';
import type { AgentTextTarget } from '../../../../packages/opentv-shared/types.ts';
import { DEFAULT_ATLASCLOUD_BASE_URL } from '../providers/atlascloud.ts';
import { linkRoot } from '../providers/link.ts';
import type { ProviderService } from '../providers/store.ts';

// A local secret makes the public identifiers opaque even for guessable URLs and
// short credentials. Nothing in the project contains an endpoint path or key.
async function readSecret(file: string) {
  try {
    return await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

async function localSecret(configPath: string) {
  const file = configPath + '.text-target-key';
  const existing = await readSecret(file);
  if (existing?.length === 32) return existing;

  await mkdir(dirname(file), { recursive: true });
  // Only the slow path takes a lock. Recheck before repairing a truncated
  // legacy file so concurrent readers never remove a replacement key.
  const release = await lockfile.lock(file, {
    realpath: false, retries: { retries: 50, minTimeout: 10, maxTimeout: 250, randomize: true },
  });
  try {
    const current = await readSecret(file);
    if (current?.length === 32) return current;
    if (current && current.length > 32) throw new Error('Invalid local text identity');
    const secret = randomBytes(32);
    const temp = file + '.' + randomUUID();
    try {
      await writeFile(temp, secret, { flag: 'wx', mode: 0o600 });
      if (current) await rm(file);
      // An exclusive link publishes all 32 bytes at once without replacing a winner.
      await link(temp, file);
      return secret;
    } finally {
      await rm(temp, { force: true });
    }
  } finally {
    await release();
  }
}

export interface TextRoute {
  providerId: string;
  baseUrl: string;
  apiKey: string;
  workspaceId?: string;
}

export async function describeTextTarget(configPath: string, route: TextRoute, owner?: string): Promise<AgentTextTarget> {
  const url = new URL(route.baseUrl);
  appendTextPath(url, 'chat/completions');
  const secret = await localSecret(configPath);
  const digest = (...values: unknown[]) => createHmac('sha256', secret).update(JSON.stringify(values)).digest('hex');
  const endpoint = digest('endpoint', url.href);
  const account = digest('account', route.providerId, owner ?? route.apiKey, route.workspaceId);
  const parts = url.hostname.split('.');
  const host = parts.length > 2 ? '….' + parts.slice(-2).join('.') : url.hostname;
  return {
    // A legacy base URL can equal another service's final chat URL.
    id: digest('chat-target-v2', route.providerId, endpoint, account),
    providerId: route.providerId,
    host,
    endpointId: endpoint.slice(0, 12),
    accountAlias: account.slice(0, 12),
  };
}

export async function currentTextTarget(providers: ProviderService, providerId: string, dispatch?: TextRoute): Promise<AgentTextTarget | null> {
  const provider = (await providers.listProviders()).find(p => p.id === providerId && p.enabled);
  if (!provider) return null;
  if (provider.kind === 'opendesign-account') {
    // Reauthorization may rotate the runtime key without changing the recipient.
    // Compare the actual outgoing credential as well as the stable account binding.
    const identity = await providers.getAgentSessionIdentity();
    // Match Pi's turn snapshot even when no workspace has been cached yet.
    const profile = await providers.getAgentLinkProfile('turn');
    if (!identity || !profile?.runtimeKey) return null;
    const baseUrl = linkRoot(profile.linkBaseUrl) + '/v1';
    if (dispatch && (dispatch.baseUrl !== baseUrl || dispatch.workspaceId !== profile.workspaceId ||
        dispatch.apiKey !== profile.runtimeKey)) return null;
    return describeTextTarget(providers.configPath, {
      providerId, baseUrl, apiKey: profile.runtimeKey, workspaceId: profile.workspaceId,
    }, identity.owner);
  }
  if (provider.kind !== 'openai-compatible' && provider.kind !== 'atlascloud') return null;
  const apiKey = await providers.getAgentProviderApiKey(provider);
  const baseUrl = provider.kind === 'atlascloud'
    ? appendTextPath(new URL(provider.baseUrl || DEFAULT_ATLASCLOUD_BASE_URL), 'v1').href
    : provider.baseUrl;
  return apiKey === undefined || !baseUrl ? null : describeTextTarget(providers.configPath, { providerId, baseUrl, apiKey });
}
