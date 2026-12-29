import type { ChannelCredentialsInput } from '../../shared/channels.ts';
import { CloudError } from '../contracts/errors.ts';
import {
  deriveChannelBotMatchKeys,
  deriveChannelBotUniqueKey,
  isPgBotUniqueViolation,
} from './bot-identity-key.ts';
import type {
  ChannelOwner,
  ChannelStorePort,
  ConflictingBotBinding,
  DecryptedChannel,
} from './types.ts';

export type ChannelBotBindingGuardDeps = {
  store: ChannelStorePort;
  resolveWorkspaceName?: (workspaceId: string) => Promise<string | null>;
  hasWorkspaceMembership?: (workspaceId: string, userId: string) => Promise<boolean>;
};

export function createChannelBotBindingGuard(deps: ChannelBotBindingGuardDeps) {
  const { store } = deps;

  const resolveWorkspaceLabel = async (
    workspaceId: string,
    existing?: string | null,
  ): Promise<string | null> => {
    const trimmed = existing?.trim();
    if (trimmed) return trimmed;
    if (!deps.resolveWorkspaceName) return null;
    try {
      const resolved = await deps.resolveWorkspaceName(workspaceId);
      return resolved?.trim() || null;
    } catch {
      // fail-open: workspace name enrichment is purely informational.
      return null;
    }
  };

  async function findConflictingBotBinding(
    owner: ChannelOwner,
    platform: DecryptedChannel['platform'],
    credentials: ChannelCredentialsInput,
    botIdentity?: DecryptedChannel['botIdentity'],
    excludeChannelId?: string,
  ): Promise<ConflictingBotBinding | null> {
    const candidateKeys = deriveChannelBotMatchKeys(platform, credentials, botIdentity);
    if (candidateKeys.length === 0) return null;
    if (typeof store.findConflictingBot === 'function') {
      return store.findConflictingBot(platform, candidateKeys, { excludeChannelId });
    }
    const needle = new Set(candidateKeys);
    const seen = new Set<string>();
    const [enabledRows, ownerRows] = await Promise.all([
      typeof store.listEnabledPersistent === 'function'
        ? store.listEnabledPersistent().catch(() => {
            // fail-open: partial mock stores or transient reads fall back to DB unique index enforcement.
            return [] as DecryptedChannel[];
          })
        : Promise.resolve([] as DecryptedChannel[]),
      typeof store.listByOwner === 'function'
        ? store.listByOwner(owner).catch(() => {
            // fail-open: partial mock stores or transient reads fall back to DB unique index enforcement.
            return [] as DecryptedChannel[];
          })
        : Promise.resolve([] as DecryptedChannel[]),
    ]);
    for (const row of [...enabledRows, ...ownerRows]) {
      if (seen.has(row.id) || row.id === excludeChannelId || row.platform !== platform) continue;
      seen.add(row.id);
      const rowKeys = deriveChannelBotMatchKeys(row.platform, row.credentials, row.botIdentity);
      if (rowKeys.some((key) => needle.has(key))) {
        return { channel: row, workspaceName: row.workspaceName ?? null };
      }
    }
    return null;
  }

  async function buildBotAlreadyBoundError(
    owner: ChannelOwner,
    conflict: ConflictingBotBinding | null,
  ): Promise<CloudError> {
    const sameWorkspace = Boolean(conflict && conflict.channel.workspaceId === owner.workspaceId);
    let visibleWorkspaceName: string | null = null;
    if (conflict) {
      const isCallerAuthorizedForConflictWorkspace = sameWorkspace
        || conflict.channel.ownerId === owner.ownerId
        || (deps.hasWorkspaceMembership
          ? await deps.hasWorkspaceMembership(conflict.channel.workspaceId, owner.ownerId).catch(() => {
              // fail-open: deny cross-tenant workspace name disclosure when membership check fails.
              return false;
            })
          : false);
      if (isCallerAuthorizedForConflictWorkspace) {
        visibleWorkspaceName = await resolveWorkspaceLabel(
          conflict.channel.workspaceId,
          conflict.workspaceName ?? conflict.channel.workspaceName,
        );
      }
    }
    const message = sameWorkspace && visibleWorkspaceName
      ? `This bot is already connected in workspace "${visibleWorkspaceName}". Remove the existing channel before reconnecting.`
      : visibleWorkspaceName
        ? `This bot is already connected to workspace "${visibleWorkspaceName}". Disconnect it there before connecting here.`
        : 'This bot is already connected to another workspace. Disconnect it there before connecting here.';
    return new CloudError('CHANNEL_BOT_ALREADY_BOUND', message, {
      status: 409,
      details: {
        errorCode: 'CHANNEL_BOT_ALREADY_BOUND',
        ...(visibleWorkspaceName ? { workspaceName: visibleWorkspaceName } : {}),
        sameWorkspace,
      },
    });
  }

  async function assertBotAvailableForOwner(
    owner: ChannelOwner,
    platform: DecryptedChannel['platform'],
    credentials: ChannelCredentialsInput,
    botIdentity?: DecryptedChannel['botIdentity'],
    excludeChannelId?: string,
  ): Promise<string | null> {
    const conflict = await findConflictingBotBinding(owner, platform, credentials, botIdentity, excludeChannelId);
    if (conflict) {
      throw await buildBotAlreadyBoundError(owner, conflict);
    }
    return deriveChannelBotUniqueKey(platform, credentials, botIdentity);
  }

  async function handleUniqueBotRaceError(
    error: unknown,
    owner: ChannelOwner,
    platform: DecryptedChannel['platform'],
    credentials: ChannelCredentialsInput,
    botIdentity?: DecryptedChannel['botIdentity'],
    excludeChannelId?: string,
  ): Promise<never> {
    if (isPgBotUniqueViolation(error)) {
      const conflict = await findConflictingBotBinding(owner, platform, credentials, botIdentity, excludeChannelId)
        .catch(() => {
          // fail-open: still surface 409 CHANNEL_BOT_ALREADY_BOUND without workspace metadata on lookup error.
          return null;
        });
      throw await buildBotAlreadyBoundError(owner, conflict);
    }
    throw error;
  }

  return {
    resolveWorkspaceLabel,
    assertBotAvailableForOwner,
    handleUniqueBotRaceError,
  };
}
