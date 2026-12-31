import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, inArray, isNull, ne } from 'drizzle-orm';
import type {
  ChannelBotIdentity,
  ChannelMessageRecord,
  ChannelPairingRecord,
  ChannelPlatform,
  ChannelSessionRecord,
  ChannelStatus,
} from '../../../shared/channels.ts';
import type { Database, DbTransaction } from '../../db/client.ts';
import { asInsert, asUpdate } from '../../db/helpers.ts';
import { workspaces } from '../../db/schema/auth.ts';
import { channelMessages, channelPairings, channels, channelSessions } from '../../db/schema/channels.ts';
import {
  deriveChannelBotMatchKeys,
  deriveChannelBotUniqueKey,
  isPgBotUniqueViolation,
} from '../bot-identity-key.ts';
import { canRedeemFeishuOwnerCode, hasBoundChannelOwner, isBoundChannelOwner } from '../types.ts';
import { generateFeishuOwnerCode } from '../crypto.ts';
import type { ChannelCredentialCipher } from '../crypto.ts';
import type {
  ChannelOwner,
  ChannelStorePort,
  CreateChannelRecordInput,
  DecryptedChannel,
  UpdateChannelRecordPatch,
} from '../types.ts';

function iso(date: Date | string | null | undefined): string | null {
  if (!date) return null;
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

function hydrateChannel(
  row: typeof channels.$inferSelect,
  cipher: ChannelCredentialCipher,
  workspaceName?: string | null,
): DecryptedChannel {
  const credentials = cipher.open(
    { workspaceId: row.workspaceId, ownerId: row.ownerId, channelId: row.id },
    { keyVersion: row.credentialsKeyVersion, encrypted: row.credentialsEncrypted },
  );
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    ...(workspaceName !== undefined ? { workspaceName } : {}),
    ownerId: row.ownerId,
    platform: row.platform,
    name: row.name,
    enabled: row.enabled,
    transport: row.transport,
    config: row.configJson,
    credentialsKeyVersion: row.credentialsKeyVersion,
    credentialsEncrypted: row.credentialsEncrypted,
    webhookSecretHash: row.webhookSecretHash,
    botIdentity: row.botIdentityJson ?? null,
    botUniqueKey: row.botUniqueKey ?? null,
    status: row.status,
    lastError: row.lastError ?? null,
    lastConnectedAt: iso(row.lastConnectedAt),
    lastEventAt: iso(row.lastEventAt),
    createdAt: iso(row.createdAt) ?? new Date().toISOString(),
    updatedAt: iso(row.updatedAt) ?? new Date().toISOString(),
    credentials,
  };
}

function toSessionRecord(row: typeof channelSessions.$inferSelect): ChannelSessionRecord {
  return {
    channelId: row.channelId,
    externalThreadKey: row.externalThreadKey,
    externalChatId: row.externalChatId,
    externalSenderId: row.externalSenderId,
    externalSenderName: row.externalSenderName ?? null,
    superAgentChatId: row.superAgentChatId,
    contextMeta: row.contextMetaJson ?? null,
    lastMessageAt: iso(row.lastMessageAt) ?? new Date().toISOString(),
    createdAt: iso(row.createdAt) ?? new Date().toISOString(),
    updatedAt: iso(row.updatedAt) ?? new Date().toISOString(),
  };
}

function toPairingRecord(row: typeof channelPairings.$inferSelect): ChannelPairingRecord {
  return {
    id: row.id,
    channelId: row.channelId,
    kind: row.kind,
    code: row.code,
    externalSenderId: row.externalSenderId ?? null,
    externalSenderName: row.externalSenderName ?? null,
    role: row.role,
    status: row.status,
    expiresAt: iso(row.expiresAt) ?? new Date().toISOString(),
    createdAt: iso(row.createdAt) ?? new Date().toISOString(),
    updatedAt: iso(row.updatedAt) ?? new Date().toISOString(),
  };
}

function toMessageRecord(row: typeof channelMessages.$inferSelect): ChannelMessageRecord {
  return {
    id: row.id,
    channelId: row.channelId,
    externalEventId: row.externalEventId ?? null,
    direction: row.direction,
    externalChatId: row.externalChatId,
    externalSenderId: row.externalSenderId ?? null,
    superAgentChatId: row.superAgentChatId ?? null,
    summary: row.summary,
    status: row.status,
    error: row.error ?? null,
    createdAt: iso(row.createdAt) ?? new Date().toISOString(),
  };
}

async function insertOwnerCode(tx: DbTransaction,
  channelId: string, ttlMs: number, now: Date) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const [created] = await tx.insert(channelPairings).values(asInsert(channelPairings, {
      channelId, kind: 'pairing_request', role: 'owner', code: generateFeishuOwnerCode(),
      externalSenderName: 'Owner', status: 'pending', expiresAt: new Date(now.getTime() + ttlMs),
    })).onConflictDoNothing().returning();
    if (created) return toPairingRecord(created);
  }
  throw new Error('Unable to allocate a unique owner code');
}

export function createPgChannelStore(db: Database, cipher: ChannelCredentialCipher): ChannelStorePort {
  async function lookupWorkspaceName(workspaceId: string): Promise<string | null> {
    const [ws] = await db
      .select({ name: workspaces.name })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    return ws?.name ?? null;
  }

  return {
    async listByOwner(owner: ChannelOwner) {
      const rows = await db
        .select({ channel: channels, workspaceName: workspaces.name })
        .from(channels)
        .leftJoin(workspaces, eq(channels.workspaceId, workspaces.id))
        .where(and(eq(channels.workspaceId, owner.workspaceId), eq(channels.ownerId, owner.ownerId)))
        .orderBy(desc(channels.createdAt))
        .limit(100);
      return rows.map((row) => hydrateChannel(row.channel, cipher, row.workspaceName ?? null));
    },

    async getByOwner(owner: ChannelOwner, id: string) {
      const [row] = await db
        .select({ channel: channels, workspaceName: workspaces.name })
        .from(channels)
        .leftJoin(workspaces, eq(channels.workspaceId, workspaces.id))
        .where(and(
          eq(channels.id, id),
          eq(channels.workspaceId, owner.workspaceId),
          eq(channels.ownerId, owner.ownerId),
        ))
        .limit(1);
      return row ? hydrateChannel(row.channel, cipher, row.workspaceName ?? null) : null;
    },

    async getByIdPublic(id: string) {
      const [row] = await db
        .select({ channel: channels, workspaceName: workspaces.name })
        .from(channels)
        .leftJoin(workspaces, eq(channels.workspaceId, workspaces.id))
        .where(eq(channels.id, id))
        .limit(1);
      return row ? hydrateChannel(row.channel, cipher, row.workspaceName ?? null) : null;
    },

    async listEnabledPersistent() {
      const rows = await db
        .select({ channel: channels, workspaceName: workspaces.name })
        .from(channels)
        .leftJoin(workspaces, eq(channels.workspaceId, workspaces.id))
        .where(and(
          eq(channels.enabled, true),
          inArray(channels.transport, ['feishu_ws', 'discord_gateway', 'slack_socket_mode']),
        ))
        .orderBy(desc(channels.updatedAt))
        .limit(200);
      return rows.map((row) => hydrateChannel(row.channel, cipher, row.workspaceName ?? null));
    },

    async findConflictingBot(
      platform: ChannelPlatform,
      candidateKeys: readonly string[],
      options?: { excludeChannelId?: string },
    ) {
      const normalizedKeys = [...new Set(candidateKeys.map((k) => k.trim()).filter(Boolean))];
      if (normalizedKeys.length === 0) return null;
      const excludeCond = options?.excludeChannelId ? ne(channels.id, options.excludeChannelId) : undefined;

      const indexedConditions = [
        eq(channels.platform, platform),
        inArray(channels.botUniqueKey, normalizedKeys),
        ...(excludeCond ? [excludeCond] : []),
      ];
      const [indexedHit] = await db
        .select({ channel: channels, workspaceName: workspaces.name })
        .from(channels)
        .leftJoin(workspaces, eq(channels.workspaceId, workspaces.id))
        .where(and(...indexedConditions))
        .limit(1);
      if (indexedHit) {
        return {
          channel: hydrateChannel(indexedHit.channel, cipher, indexedHit.workspaceName ?? null),
          workspaceName: indexedHit.workspaceName ?? null,
        };
      }

      // Fallback scan for legacy pre-migration rows whose bot_unique_key is NULL.
      const legacyConditions = [
        eq(channels.platform, platform),
        isNull(channels.botUniqueKey),
        ...(excludeCond ? [excludeCond] : []),
      ];
      const legacyRows = await db
        .select({ channel: channels, workspaceName: workspaces.name })
        .from(channels)
        .leftJoin(workspaces, eq(channels.workspaceId, workspaces.id))
        .where(and(...legacyConditions))
        .orderBy(desc(channels.updatedAt))
        .limit(500);
      const needle = new Set(normalizedKeys);
      for (const entry of legacyRows) {
        try {
          const hydrated = hydrateChannel(entry.channel, cipher, entry.workspaceName ?? null);
          const rowKeys = deriveChannelBotMatchKeys(hydrated.platform, hydrated.credentials, hydrated.botIdentity);
          if (rowKeys.some((k) => needle.has(k))) {
            return {
              channel: hydrated,
              workspaceName: entry.workspaceName ?? null,
            };
          }
        } catch {
          // fail-open: skip legacy rows that cannot be decrypted with the current keyring.
        }
      }
      return null;
    },

    async create(input: CreateChannelRecordInput) {
      const id = input.id?.trim() || randomUUID();
      const sealed = cipher.seal(
        { workspaceId: input.workspaceId, ownerId: input.ownerId, channelId: id },
        input.credentials,
      );
      const now = new Date();
      const [row] = await db
        .insert(channels)
        .values(asInsert(channels, {
          id,
          workspaceId: input.workspaceId,
          ownerId: input.ownerId,
          platform: input.platform,
          name: input.name,
          enabled: input.enabled ?? true,
          transport: input.transport,
          configJson: input.config,
          credentialsKeyVersion: sealed.keyVersion,
          credentialsEncrypted: sealed.encrypted,
          webhookSecretHash: input.webhookSecretHash ?? null,
          botIdentityJson: input.botIdentity ?? null,
          botUniqueKey: input.botUniqueKey ?? null,
          status: 'disconnected',
          createdAt: now,
          updatedAt: now,
        }))
        .returning();
      const wsName = await lookupWorkspaceName(row!.workspaceId);
      return hydrateChannel(row!, cipher, wsName);
    },

    async update(owner: ChannelOwner, id: string, patch: UpdateChannelRecordPatch) {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.name !== undefined) updates.name = patch.name;
      if (patch.enabled !== undefined) updates.enabled = patch.enabled;
      if (patch.transport !== undefined) updates.transport = patch.transport;
      if (patch.config !== undefined) updates.configJson = patch.config;
      if (patch.webhookSecretHash !== undefined) updates.webhookSecretHash = patch.webhookSecretHash;
      if (patch.botIdentity !== undefined) updates.botIdentityJson = patch.botIdentity;
      if (patch.botUniqueKey !== undefined) updates.botUniqueKey = patch.botUniqueKey;
      if (patch.status !== undefined) updates.status = patch.status;
      if (patch.lastError !== undefined) updates.lastError = patch.lastError;
      if (patch.lastConnectedAt !== undefined) {
        updates.lastConnectedAt = patch.lastConnectedAt ? new Date(patch.lastConnectedAt) : null;
      }
      if (patch.lastEventAt !== undefined) {
        updates.lastEventAt = patch.lastEventAt ? new Date(patch.lastEventAt) : null;
      }
      if (patch.credentials !== undefined) {
        const sealed = cipher.seal(
          { workspaceId: owner.workspaceId, ownerId: owner.ownerId, channelId: id },
          patch.credentials,
        );
        updates.credentialsKeyVersion = sealed.keyVersion;
        updates.credentialsEncrypted = sealed.encrypted;
      }
      const row = await db.transaction(async tx => {
        const [changed] = await tx.update(channels)
          .set(asUpdate(channels, updates))
          .where(and(
            eq(channels.id, id),
            eq(channels.workspaceId, owner.workspaceId),
            eq(channels.ownerId, owner.ownerId),
            patch.expectedConfig ? eq(channels.configJson, patch.expectedConfig) : undefined,
          )).returning();
        if (changed && patch.invalidateClaims) {
          await tx.update(channelPairings).set({ status: 'expired', updatedAt: new Date() }).where(and(
            eq(channelPairings.channelId, id), eq(channelPairings.status, 'pending'),
            patch.invalidateClaims === 'owner' ? eq(channelPairings.role, 'owner') : undefined,
          ));
        }
        if (changed && patch.issueOwnerCodeTtlMs) {
          await insertOwnerCode(tx, id, patch.issueOwnerCodeTtlMs, new Date());
        }
        return changed;
      });
      if (!row) return null;
      const wsName = await lookupWorkspaceName(row.workspaceId);
      return hydrateChannel(row, cipher, wsName);
    },

    async updateRuntimeState(
      id: string,
      patch: {
        status?: ChannelStatus;
        lastError?: string | null;
        lastConnectedAt?: string | null;
        lastEventAt?: string | null;
        botIdentity?: ChannelBotIdentity | null;
      },
    ) {
      const updates: Record<string, unknown> = {};
      if (patch.status !== undefined) updates.status = patch.status;
      if (patch.lastError !== undefined) updates.lastError = patch.lastError;
      if (patch.lastConnectedAt !== undefined) {
        updates.lastConnectedAt = patch.lastConnectedAt ? new Date(patch.lastConnectedAt) : null;
      }
      if (patch.lastEventAt !== undefined) {
        updates.lastEventAt = patch.lastEventAt ? new Date(patch.lastEventAt) : null;
      }
      if (patch.botIdentity !== undefined) {
        updates.botIdentityJson = patch.botIdentity;
        if (patch.botIdentity) {
          const [existingRow] = await db.select().from(channels).where(eq(channels.id, id)).limit(1);
          if (existingRow) {
            try {
              const hydrated = hydrateChannel(existingRow, cipher, null);
              const nextKey = deriveChannelBotUniqueKey(hydrated.platform, hydrated.credentials, patch.botIdentity);
              if (nextKey && nextKey !== existingRow.botUniqueKey) {
                updates.botUniqueKey = nextKey;
              }
            } catch {
              // fail-open: runtime heartbeat still updates botIdentityJson if decryption fails.
            }
          }
        }
      }
      if (Object.keys(updates).length === 0) return;
      try {
        await db.update(channels).set(asUpdate(channels, updates)).where(eq(channels.id, id));
      } catch (error) {
        if (updates.botUniqueKey !== undefined && isPgBotUniqueViolation(error)) {
          // fail-open: legacy duplicate runtime status update must not crash gateway heartbeat.
          const { botUniqueKey: _ignored, ...rest } = updates;
          if (Object.keys(rest).length > 0) {
            await db.update(channels).set(asUpdate(channels, rest)).where(eq(channels.id, id));
          }
          return;
        }
        throw error;
      }
    },

    async delete(owner: ChannelOwner, id: string) {
      const rows = await db
        .delete(channels)
        .where(and(
          eq(channels.id, id),
          eq(channels.workspaceId, owner.workspaceId),
          eq(channels.ownerId, owner.ownerId),
        ))
        .returning({ id: channels.id });
      return rows.length > 0;
    },

    async getSession(channelId: string, externalThreadKey: string) {
      const [row] = await db
        .select()
        .from(channelSessions)
        .where(and(
          eq(channelSessions.channelId, channelId),
          eq(channelSessions.externalThreadKey, externalThreadKey),
        ))
        .limit(1);
      return row ? toSessionRecord(row) : null;
    },

    async upsertSession(input) {
      const now = new Date();
      const [row] = await db
        .insert(channelSessions)
        .values(asInsert(channelSessions, {
          channelId: input.channelId,
          externalThreadKey: input.externalThreadKey,
          externalChatId: input.externalChatId,
          externalSenderId: input.externalSenderId,
          externalSenderName: input.externalSenderName ?? null,
          superAgentChatId: input.superAgentChatId,
          contextMetaJson: input.contextMeta ?? null,
          lastMessageAt: now,
          createdAt: now,
          updatedAt: now,
        }))
        .onConflictDoUpdate({
          target: [channelSessions.channelId, channelSessions.externalThreadKey],
          set: asUpdate(channelSessions, {
            externalChatId: input.externalChatId,
            externalSenderId: input.externalSenderId,
            externalSenderName: input.externalSenderName ?? null,
            superAgentChatId: input.superAgentChatId,
            contextMetaJson: input.contextMeta ?? null,
            lastMessageAt: now,
            updatedAt: now,
          }),
        })
        .returning();
      return toSessionRecord(row!);
    },

    async deleteSession(channelId: string, externalThreadKey: string) {
      await db
        .delete(channelSessions)
        .where(and(
          eq(channelSessions.channelId, channelId),
          eq(channelSessions.externalThreadKey, externalThreadKey),
        ));
    },

    async listSessions(channelId: string, limit = 50) {
      const bounded = Math.min(100, Math.max(1, Math.floor(limit)));
      const rows = await db
        .select()
        .from(channelSessions)
        .where(eq(channelSessions.channelId, channelId))
        .orderBy(desc(channelSessions.lastMessageAt))
        .limit(bounded);
      return rows.map(toSessionRecord);
    },

    async listPairings(channelId: string, limit = 50, includeApprovedFor?: string[]) {
      const bounded = Math.min(100, Math.max(1, Math.floor(limit)));
      const rows = await db
        .select()
        .from(channelPairings)
        .where(eq(channelPairings.channelId, channelId))
        .orderBy(desc(channelPairings.createdAt))
        .limit(bounded);
      // Keep the recovery action reachable after an approval leaves the recent page.
      if (rows.length === bounded && includeApprovedFor?.length) {
        const visible = new Set(rows.filter(row => row.kind === 'pairing_request' && row.status === 'approved')
          .map(row => row.externalSenderId));
        const missing = includeApprovedFor.filter(sender => !visible.has(sender));
        if (missing.length) {
          const older = await db.selectDistinctOn([channelPairings.externalSenderId]).from(channelPairings)
            .where(and(eq(channelPairings.channelId, channelId), eq(channelPairings.kind, 'pairing_request'),
              eq(channelPairings.status, 'approved'), inArray(channelPairings.externalSenderId, missing)))
            .orderBy(channelPairings.externalSenderId, desc(channelPairings.createdAt));
          rows.push(...older);
        }
      }
      return rows.map(toPairingRecord);
    },

    async findPendingPairingBySender(channelId: string, externalSenderId: string) {
      const [row] = await db
        .select()
        .from(channelPairings)
        .where(and(
          eq(channelPairings.channelId, channelId),
          eq(channelPairings.externalSenderId, externalSenderId),
          eq(channelPairings.status, 'pending'),
        ))
        .orderBy(desc(channelPairings.createdAt))
        .limit(1);
      return row ? toPairingRecord(row) : null;
    },

    async findPairingByCode(channelId: string, code: string) {
      const [row] = await db
        .select()
        .from(channelPairings)
        .where(and(
          eq(channelPairings.channelId, channelId),
          eq(channelPairings.code, code.trim().toUpperCase()),
        ))
        .limit(1);
      return row ? toPairingRecord(row) : null;
    },

    async findPairingById(channelId: string, pairingId: string) {
      const [row] = await db
        .select()
        .from(channelPairings)
        .where(and(
          eq(channelPairings.channelId, channelId),
          eq(channelPairings.id, pairingId),
        ))
        .limit(1);
      return row ? toPairingRecord(row) : null;
    },

    async createPairing(input) {
      const now = new Date();
      const [row] = await db
        .insert(channelPairings)
        .values(asInsert(channelPairings, {
          channelId: input.channelId,
          kind: input.kind,
          code: input.code.trim().toUpperCase(),
          externalSenderId: input.externalSenderId ?? null,
          externalSenderName: input.externalSenderName ?? null,
          role: input.role ?? 'collaborator',
          status: 'pending',
          expiresAt: new Date(input.expiresAt),
          createdAt: now,
          updatedAt: now,
        }))
        .returning();
      return toPairingRecord(row!);
    },

    async updatePairingStatus(channelId: string, pairingId: string, status) {
      const now = new Date();
      const conditions = [
        eq(channelPairings.channelId, channelId),
        eq(channelPairings.id, pairingId),
      ];
      if (status === 'approved' || status === 'rejected' || status === 'used') {
        conditions.push(
          eq(channelPairings.status, 'pending'),
          gt(channelPairings.expiresAt, now),
        );
      } else if (status === 'expired') {
        conditions.push(eq(channelPairings.status, 'pending'));
      }
      const [row] = await db
        .update(channelPairings)
        .set(asUpdate(channelPairings, { status, updatedAt: now }))
        .where(and(...conditions))
        .returning();
      return row ? toPairingRecord(row) : null;
    },

    // Serialize issuance and redemption on the same channel row across API and worker replicas.
    async ensureFeishuOwnerCode(channel, ttlMs) {
      return db.transaction(async (tx) => {
        const [current] = await tx.select().from(channels).where(and(
          eq(channels.id, channel.id), eq(channels.workspaceId, channel.workspaceId),
          eq(channels.ownerId, channel.ownerId), eq(channels.platform, 'feishu'),
        )).for('update');
        if (!current || hasBoundChannelOwner(current.configJson)) return null;
        const now = new Date();
        const [active] = await tx.select().from(channelPairings).where(and(
          eq(channelPairings.channelId, channel.id), eq(channelPairings.kind, 'pairing_request'),
          eq(channelPairings.role, 'owner'), isNull(channelPairings.externalSenderId),
          eq(channelPairings.status, 'pending'), gt(channelPairings.expiresAt, now),
        )).orderBy(desc(channelPairings.createdAt)).limit(1);
        if (active) return toPairingRecord(active);
        return insertOwnerCode(tx, channel.id, ttlMs, now);
      });
    },

    // Lock the channel before the pairing, in the same order as owner rotation.
    async grantFeishuMember(channel, pairingId, status, senderId, approver) {
      return db.transaction(async tx => {
        const [row] = await tx.select().from(channels).where(and(
          eq(channels.id, channel.id), eq(channels.workspaceId, channel.workspaceId),
          eq(channels.ownerId, channel.ownerId), eq(channels.platform, 'feishu'),
        )).for('update');
        if (!row || row.botUniqueKey !== channel.botUniqueKey
          || (approver && !isBoundChannelOwner(row.configJson, approver))) return null;
        const now = new Date();
        const [pairing] = await tx.update(channelPairings).set({ status, updatedAt: now }).where(and(
          eq(channelPairings.channelId, channel.id), eq(channelPairings.id, pairingId),
          eq(channelPairings.status, 'pending'), gt(channelPairings.expiresAt, now),
          status === 'used' ? eq(channelPairings.kind, 'collaborator_invite')
            : eq(channelPairings.externalSenderId, senderId),
        )).returning();
        if (!pairing) return null;
        const config = row.configJson;
        const collaborators = new Set(config.collaboratorSenders ?? []);
        if (!isBoundChannelOwner(config, senderId)) collaborators.add(senderId);
        await tx.update(channels).set({ updatedAt: now, configJson: {
          ...config, allowedSenders: [...new Set([...config.allowedSenders, senderId])],
          collaboratorSenders: [...collaborators],
        } }).where(eq(channels.id, channel.id));
        return toPairingRecord(pairing);
      });
    },

    async bindFeishuOwner(channel, pairingId, senderId) {
      return db.transaction(async (tx) => {
        const [current] = await tx.select().from(channels).where(and(
          eq(channels.id, channel.id), eq(channels.workspaceId, channel.workspaceId),
          eq(channels.ownerId, channel.ownerId), eq(channels.platform, 'feishu'),
        )).for('update');
        if (!current?.enabled || !canRedeemFeishuOwnerCode(current.configJson, senderId)
          || current.botUniqueKey !== channel.botUniqueKey) return false;
        const now = new Date();
        const pending = and(
          eq(channelPairings.channelId, channel.id), eq(channelPairings.kind, 'pairing_request'),
          eq(channelPairings.role, 'owner'), eq(channelPairings.status, 'pending'),
        );
        const [claimed] = await tx.update(channelPairings).set({ status: 'used', updatedAt: now })
          .where(and(pending, eq(channelPairings.id, pairingId), isNull(channelPairings.externalSenderId),
            gt(channelPairings.expiresAt, now))).returning();
        if (!claimed) return false;
        const config = current.configJson;
        await tx.update(channels).set({ configJson: {
          ...config, ownerRecoverySenderId: undefined, ownerSenderId: senderId, allowedSenders: [...new Set([senderId, ...config.allowedSenders])],
          collaboratorSenders: (config.collaboratorSenders ?? []).filter((id) => id !== senderId),
        }, updatedAt: now }).where(eq(channels.id, channel.id));
        await tx.update(channelPairings).set({ status: 'expired', updatedAt: now }).where(pending);
        return true;
      });
    },

    async claimPairing(channelId: string, pairingId: string) {
      const now = new Date();
      const [row] = await db
        .update(channelPairings)
        .set(asUpdate(channelPairings, { status: 'used', updatedAt: now }))
        .where(and(
          eq(channelPairings.channelId, channelId),
          eq(channelPairings.id, pairingId),
          eq(channelPairings.status, 'pending'),
          gt(channelPairings.expiresAt, now),
        ))
        .returning();
      return row ? toPairingRecord(row) : null;
    },

    async recordMessage(input) {
      const [row] = await db
        .insert(channelMessages)
        .values(asInsert(channelMessages, {
          channelId: input.channelId,
          externalEventId: input.externalEventId ?? null,
          direction: input.direction,
          externalChatId: input.externalChatId,
          externalSenderId: input.externalSenderId ?? null,
          superAgentChatId: input.superAgentChatId ?? null,
          summary: input.summary.slice(0, 500),
          status: input.status,
          error: input.error ? input.error.slice(0, 500) : null,
          createdAt: new Date(),
        }))
        .onConflictDoNothing()
        .returning();
      if (row) return toMessageRecord(row);
      return {
        id: '',
        channelId: input.channelId,
        externalEventId: input.externalEventId ?? null,
        direction: input.direction,
        externalChatId: input.externalChatId,
        externalSenderId: input.externalSenderId ?? null,
        superAgentChatId: input.superAgentChatId ?? null,
        summary: input.summary.slice(0, 500),
        status: input.status,
        error: input.error ? input.error.slice(0, 500) : null,
        createdAt: new Date().toISOString(),
      };
    },

    async listMessages(channelId: string, limit = 50) {
      const bounded = Math.min(100, Math.max(1, Math.floor(limit)));
      const rows = await db
        .select()
        .from(channelMessages)
        .where(eq(channelMessages.channelId, channelId))
        .orderBy(desc(channelMessages.createdAt))
        .limit(bounded);
      return rows.map(toMessageRecord);
    },
  };
}
