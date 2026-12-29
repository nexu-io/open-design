import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { AuthContext } from '../contracts/auth.ts';
import type { Database } from '../db/client.ts';
import { wechatCredentials as keys, wechatPublishStates as states } from '../db/schema/wechat-publish.ts';
import { PublishError, type PublishState } from '../../shared/wechat-publish.ts';

export type CloudWechatState = PublishState & { preview?: { createdAt: string; png: string } };
type Credential = Pick<typeof keys.$inferSelect, 'appid' | 'updatedAt' | 'encryptedPrivateKey' | 'keyVersion'>;
type Executor = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'transaction'>;

export interface WechatStateAccess {
  read(): Promise<CloudWechatState>;
  write(state: CloudWechatState, rejectedCredential?: Credential): Promise<void>;
  credential(appid: string): Promise<Credential | undefined>;
}

export class WechatPublishStore {
  private readonly db: Database;
  constructor(db: Database) { this.db = db; }

  async list(actor: AuthContext) {
    const rows = await this.db.select({ appid: keys.appid, savedAt: keys.updatedAt }).from(keys)
      .where(and(eq(keys.workspaceId, actor.workspaceId), eq(keys.ownerId, actor.userId))).orderBy(keys.appid);
    return rows.map(row => ({ ...row, savedAt: row.savedAt.toISOString(), hasKey: true as const }));
  }

  async save(actor: AuthContext, appid: string, sealed: Pick<Credential, 'encryptedPrivateKey' | 'keyVersion'>) {
    const updatedAt = new Date();
    await this.db.transaction(async tx => {
      const credential = { ...sealed, updatedAt };
      await tx.insert(keys).values({ workspaceId: actor.workspaceId, ownerId: actor.userId, appid, ...credential })
        .onConflictDoUpdate({ target: [keys.workspaceId, keys.ownerId, keys.appid], set: credential });
      const clearRejection: Partial<typeof states.$inferSelect> = { keyRejected: null };
      await tx.update(states).set(clearRejection).where(and(eq(states.workspaceId, actor.workspaceId),
        eq(states.ownerId, actor.userId), eq(states.appid, appid)));
    });
    return { appid, hasKey: true, savedAt: updatedAt.toISOString() };
  }

  async remove(actor: AuthContext, appid: string) {
    await this.db.delete(keys).where(and(eq(keys.workspaceId, actor.workspaceId), eq(keys.ownerId, actor.userId), eq(keys.appid, appid)));
    return { appid, hasKey: false };
  }

  async credential(actor: AuthContext, appid: string, db: Executor = this.db) {
    return (await db.select().from(keys).where(and(eq(keys.workspaceId, actor.workspaceId),
      eq(keys.ownerId, actor.userId), eq(keys.appid, appid))))[0];
  }

  access(actor: AuthContext, gameId: string, db: Executor = this.db): WechatStateAccess {
    const scope = { workspaceId: actor.workspaceId, ownerId: actor.userId, gameId };
    const keyFilter = (appid: string) => and(eq(keys.workspaceId, scope.workspaceId), eq(keys.ownerId, scope.ownerId), eq(keys.appid, appid));
    return {
      credential: appid => this.credential(actor, appid, db),
      read: async () => {
        const [row] = await db.select().from(states).where(and(
          eq(states.workspaceId, scope.workspaceId),
          eq(states.ownerId, scope.ownerId),
          eq(states.gameId, gameId),
        ));
        if (!row) return { confirmed: {}, updatedAt: new Date().toISOString() };
        if (row.ownerId !== scope.ownerId) throw new PublishError(403, 'FORBIDDEN', 'You do not own this publish state.');
        return {
          appid: row.appid ?? undefined, confirmed: row.confirmedSteps, ipCheck: row.ipCheck ?? undefined,
          preview: row.previewInfo ?? undefined, upload: row.uploadInfo ?? undefined,
          uploadedVersion: row.uploadedVersion ?? undefined, keyRejected: row.keyRejected ?? undefined,
          updatedAt: row.updatedAt.toISOString(),
        };
      },
      write: async (state, rejectedCredential) => db.transaction(async tx => {
        // A rotation may finish while CI is running. Only the credential used by that run can be rejected.
        if (state.keyRejected && state.appid) {
          const [current] = await tx.select({ envelope: keys.encryptedPrivateKey, savedAt: keys.updatedAt })
            .from(keys).where(keyFilter(state.appid)).for('share');
          if (!current || current.envelope !== rejectedCredential?.encryptedPrivateKey || current.savedAt.getTime() > Date.parse(state.keyRejected.at)) {
            delete state.keyRejected;
          }
        }
        const values: Partial<typeof states.$inferSelect> = { appid: state.appid ?? null, confirmedSteps: state.confirmed, ipCheck: state.ipCheck ?? null,
          previewInfo: state.preview ?? null, uploadInfo: state.upload ?? null, uploadedVersion: state.uploadedVersion ?? null,
          keyRejected: state.keyRejected ?? null, updatedAt: new Date() };
        await tx.insert(states).values({ ...scope, ...values })
          .onConflictDoUpdate({ target: [states.workspaceId, states.ownerId, states.gameId], set: values });
      }),
    };
  }

  /** Hold a session lock across autocommits so an interrupted upload leaves a durable uncertain result. */
  async locked<T>(actor: AuthContext, gameId: string, run: (access: WechatStateAccess) => Promise<T>) {
    const client = await this.db.$client.connect();
    const args = ['wechat-publish:' + actor.workspaceId + ':' + actor.userId + ':' + gameId];
    let destroy = false;
    try {
      const lock = await client.query('select pg_try_advisory_lock(hashtextextended($1, 0)) as acquired', args);
      if (!lock.rows[0].acquired) throw new PublishError(409, 'BUSY', 'A WeChat operation is already running for this game.');
      try {
        return await run(this.access(actor, gameId, drizzle(client)));
      } finally {
        try { await client.query('select pg_advisory_unlock(hashtextextended($1, 0))', args); }
        catch { destroy = true; }
      }
    } finally { client.release(destroy); }
  }
}
