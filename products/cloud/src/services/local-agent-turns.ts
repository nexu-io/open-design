import { randomUUID } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import {
  LOCAL_TURN_PREFIX, LocalTurnSequenceGap, applyLocalTurnEvents, settleLocalTurn, type LocalAgentStart, type LocalTurn, type LocalTurnEvent,
} from '../../shared/local-agent-turn.ts';
import { buildSkillPackage } from '../../shared/pilot-skill-bundle.ts';
import { buildBusinessInstructions } from '../../shared/super-agent-business-instructions.ts';
import type { SuperAgentChat } from '../../shared/super-agent.ts';
import type { AuthMiddlewareDeps } from '../auth/middleware.ts';
import { issuePilotTurnTokens, isPilotTurnGrantLive } from '../auth/pilot-turn-grants.ts';
import { signPilotTurnToken, type PilotTurnClaims } from '../auth/pilot-turn-token.ts';
import { resolvePreviewTokenSecret } from '../auth/preview-token.ts';
import { sha256Hex, type AuthStore } from '../auth/store.ts';
import { CHAT_SAVE_CONFLICT, type ConversationOwner } from '../contracts/agent-conversations.ts';
import { CloudError } from '../contracts/errors.ts';
import { PILOT_TURN_HOLD_TTL_MS } from '../contracts/pilot-turns.ts';
import type { Database } from '../db/client.ts';
import { agentTurns } from '../db/schema/agent-turns.ts';
import { projects } from '../db/schema/projects.ts';
import { authSessions } from '../db/schema/auth.ts';
import type { AppConfig } from '../infra/config.ts';
import { createPgConversationStores } from './agent-conversations.ts';
import { createPgPilotTurnStores, turnHolderValue } from './agent-turns.ts';

const holder = 'local-agent';
const options = { holder };
const leaseMs = PILOT_TURN_HOLD_TTL_MS;
const accessSeconds = 90;
const grantSeconds = 4 * 60 * 60;
const live = sql`${agentTurns.heartbeatAt} > clock_timestamp() - ${leaseMs} * interval '1 millisecond'`;

export type LocalOwner = ConversationOwner & { sessionId: string };
export type LocalOperation =
  | { kind: 'start'; input: Omit<LocalAgentStart, 'chatId' | 'prompt'> & { prompt?: string; engine: LocalTurn['engine']; attemptId?: string; deviceId?: string; deviceName?: string } }
  | { kind: 'renew'; turnId: string; attemptId?: string }
  | { kind: 'events'; turnId: string; attemptId?: string; events: LocalTurnEvent[] }
  | { kind: 'finish'; turnId: string; attemptId?: string; localFilesChanged?: boolean; status: 'stopped' | 'completed' | 'failed'; threadId?: string; error?: string };

function row({ workspaceId, userId, chatId }: ConversationOwner & { chatId: string }) {
  return and(eq(agentTurns.workspaceId, workspaceId), eq(agentTurns.userId, userId), eq(agentTurns.chatId, chatId));
}

function missing(): never {
  throw new CloudError('NOT_FOUND', 'Local turn not found.', { status: 404 });
}
function conflict(message: string, ackSeq?: number): never {
  throw new CloudError('REQUEST_ID_CONFLICT', message, { status: 409, details: { ackSeq } });
}

function foldEvents(chat: SuperAgentChat, events: LocalTurnEvent[], now: number) {
  try {
    return applyLocalTurnEvents(chat, events, now);
  } catch (error) {
    if (error instanceof LocalTurnSequenceGap) conflict('Resend the missing events in sequence.', chat.localTurn?.seq);
    throw error;
  }
}

async function bundledSkills() {
  const { skills } = await buildSkillPackage(undefined, undefined, { instructions: null });
  return skills.flatMap(skill => skill.files.filter(file => file.path.endsWith('/SKILL.md'))
    .map(({ path, content }) => ({ path, content })));
}

function turnContext(chat: SuperAgentChat, userMessageId: string) {
  const messages: { role: string; text: string }[] = [];
  let left = 24_000;
  for (const m of chat.messages.slice(0, chat.messages.findIndex(message => message.id === userMessageId)).reverse()) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const text = m.text.slice(-Math.min(left, 6000));
    messages.unshift({ role: m.role, text });
    left -= text.length;
    if (left <= 0 || messages.length >= 20) break;
  }
  const project = chat.artifacts.find(a => a.id === chat.activeArtifactId && a.projectId);
  return { messages, ...(project ? { project: { kind: project.kind, id: project.projectId, title: project.title } } : {}) };
}

/** Only a successful Motion operation can bind a project. Client event payloads never authorize a binding. */
export function createLocalMotionProjects(db: Database) {
  async function project(claims: PilotTurnClaims, writtenId?: string) {
    return db.transaction(async tx => {
      const [lease] = await tx.select({ holder: agentTurns.holder }).from(agentTurns)
        .where(and(row(claims), live)).for('update');
      const prefix = turnHolderValue(holder, claims.turnId + ':');
      if (!lease?.holder?.startsWith(prefix)) missing();
      const { chats } = createPgConversationStores(tx, options).forOwner({
        workspaceId: claims.workspaceId, userId: claims.userId,
      });
      const found = await chats.read(claims.chatId);
      if (!found) missing();
      const chat = found.chat as unknown as SuperAgentChat;
      const turn = chat.localTurn;
      if (turn?.turnId !== claims.turnId || turn.status !== 'running') missing();
      if (!writtenId) return chat.artifacts.find(a => a.id === chat.activeArtifactId && a.kind === 'motion-project')?.projectId;
      const [record] = await tx.select({
        title: projects.title, sessionId: projects.sessionId, revision: projects.revision, versionId: projects.currentVersionId,
      }).from(projects).where(and(eq(projects.workspaceId, claims.workspaceId), eq(projects.id, writtenId)));
      if (!record) missing();
      const now = Date.now();
      let artifact = chat.artifacts.find(a => a.kind === 'motion-project' && a.projectId === writtenId);
      if (!artifact) {
        artifact = { id: 'motion:' + writtenId, kind: 'motion-project', projectId: writtenId, subtitle: 'Motion Studio',
          title: record.title, createdAt: now, updatedAt: now };
        chat.artifacts.push(artifact);
      }
      Object.assign(artifact, record, { versionId: record.versionId ?? undefined, updatedAt: now });
      chat.activeArtifactId = artifact.id;
      turn.motionProjectId = writtenId;
      chat.updatedAt = now;
      await chats.save(chat, { version: found.version, turn: claims.turnId + ':' + lease.holder.slice(prefix.length) });
      return writtenId;
    });
  }
  return {
    active: (claims: PilotTurnClaims) => project(claims),
    bind: (claims: PilotTurnClaims, projectId: string) => project(claims, projectId),
  };
}

/** The durable holder contains a session row ID, never a browser credential. Any replica can check it. */
export function createLocalAgentTurns(db: Database, store: AuthStore, config: AppConfig) {
  const secret = resolvePreviewTokenSecret(config);
  let skills: ReturnType<typeof bundledSkills> | undefined;
  const instructions = [
    buildBusinessInstructions(),
    'Use Studio MCP tools to read and write cloud projects. Local files do not update Studio.',
    'Ask before running commands, changing local files or spending credits. Never read credentials or user configuration.',
  ].join('\n');

  async function sessionActive({ workspaceId, userId, sessionId }: LocalOwner) {
    if (sessionId === 'dev') return config.AUTH_MODE === 'dev';
    const [session] = await db.select({ id: authSessions.id }).from(authSessions).where(and(
      eq(authSessions.id, sessionId), eq(authSessions.workspaceId, workspaceId),
      eq(authSessions.userId, userId), isNull(authSessions.revokedAt), gt(authSessions.expiresAt, sql`now()`),
    ));
    return Boolean(session);
  }

  async function isActive(claims: PilotTurnClaims): Promise<boolean> {
    const prefix = turnHolderValue(holder, claims.turnId + ':');
    const [lease] = await db.select({ holder: agentTurns.holder }).from(agentTurns)
      .where(and(row(claims), live));
    if (!lease?.holder?.startsWith(prefix)) return false;
    return sessionActive({ ...claims, sessionId: lease.holder.slice(prefix.length) });
  }

  async function run({ workspaceId, userId, sessionId }: LocalOwner, chatId: string, op: LocalOperation) {
    const owner = { workspaceId, userId };
    if (!await sessionActive({ ...owner, sessionId })) missing();
    if (op.kind === 'renew' && !await isPilotTurnGrantLive(store, { ...owner, chatId, turnId: op.turnId })) missing();
    // The desktop reuses an in-memory attempt only after losing a reservation response.
    // Keep the session fence as the authority and never save the raw device or attempt ID.
    const attemptId = op.kind === 'start' ? op.input.attemptId : op.attemptId;
    const attemptHash = attemptId && sha256Hex(attemptId);
    const deviceHash = op.kind === 'start' && op.input.deviceId ? sha256Hex(op.input.deviceId) : undefined;
    const inputHash = op.kind === 'start' ? sha256Hex(JSON.stringify(op.input)) : undefined;
    const fence = (id: string) => id + ':' + sessionId;
    const userMessageId = op.kind === 'start' ? 'local-user:' + sha256Hex(op.input.requestId) : '';
    const bundle = op.kind === 'start' ? await (skills ??= bundledSkills().catch(error => {
      skills = undefined;
      throw error;
    })) : undefined;
    const { chat, fresh } = await db.transaction(async tx => {
      // Serialize renewals, event batches and completion on the same row as the ordinary gateway lease.
      const [lease] = await tx.select({ holder: agentTurns.holder, live: sql<boolean>`${live}`, grant: agentTurns.grantId })
        .from(agentTurns).where(row({ ...owner, chatId })).for('update');
      const turns = createPgPilotTurnStores(tx, config, options).forOwner(owner);
      const { chats } = createPgConversationStores(tx, options).forOwner(owner);
      const found = await chats.read(chatId);
      if (!found) missing();
      let chat = found.chat as unknown as SuperAgentChat;
      const current = chat.localTurn;
      const now = Date.now();
      const starting = op.kind === 'start' && current?.requestId !== op.input.requestId;
      const boundDevice = current?.deviceHash ?? chat.localAgentDeviceHash;
      if (op.kind === 'start' && boundDevice && boundDevice !== deviceHash) {
        conflict('This conversation belongs to another device.');
      }
      if (op.kind === 'start' && starting) {
        if (chat.messages.some(m => m.id === userMessageId)) conflict('This request already finished.');
        if (lease?.live || lease?.grant || chat.remote?.activeInput || chat.queuedMessages?.length) {
          conflict('This conversation is busy.');
        }
        const turnId = LOCAL_TURN_PREFIX + randomUUID();
        if (!await turns.hold(chatId, fence(turnId))) conflict('This conversation is busy.');
        if (current?.status === 'running') settleLocalTurn(chat, 'interrupted');
        const { engine, requestId, prompt = '', attachments } = op.input;
        chat.localTurn = {
          turnId, engine, requestId, seq: 0, status: 'running', leaseExpiresAt: now + leaseMs,
          deviceHash, attemptHash, inputHash, historyCursor: found.version, sessionHash: sha256Hex(fence(turnId)),
        };
        chat.messages.push({ id: userMessageId, role: 'user', text: prompt, attachments, createdAt: now });
        if (prompt && !chat.titleCustomized && !chat.turnCount) chat.title = prompt.trim().slice(0, 80);
        chat.turnCount = (chat.turnCount ?? 0) + 1;
        chat.state = 'running';
        chat.updatedAt = now;
        chat.turnActivity = { phase: 'connecting', startedAt: now, updatedAt: now };
        chat.approvals = [];
        delete chat.error;
        delete chat.errorCode;
        delete chat.pilotFailure;
      } else {
        if (!current || (op.kind !== 'start' && current.turnId !== op.turnId)) missing();
        if (current.attemptHash !== attemptHash) conflict('This turn belongs to another attempt.');
        if (op.kind === 'start' && current.inputHash !== inputHash) {
          conflict('Request ID was used with different input.');
        }
        if (current.status !== 'running') {
          if (current.sessionHash && current.sessionHash !== sha256Hex(fence(current.turnId))) missing();
          if (op.kind === 'finish' && current.status === op.status) return { chat, fresh: false };
          if (op.kind === 'start') return { chat, fresh: false };
          // Finish releases the lease immediately. A delayed answer can only amend the same completed
          // snapshot, under its original browser session and attempt, never a subsequent gateway turn.
          if (op.kind !== 'events' || current.status !== 'completed') conflict('This turn has ended.', current.seq);
          if (!current.sessionHash) missing();
          if (lease?.holder || lease?.grant || chat.state !== 'idle') {
            conflict('Conversation changed.', current.seq);
          }
          chat = foldEvents(chat, op.events, now);
          if (chat.localTurn!.seq === current.seq) return { chat, fresh: false };
          chat.localTurn!.historyCursor = found.version + 1;
          await chats.save(chat, { version: found.version });
          return { chat, fresh: false };
        }
        const token = fence(current.turnId);
        if (lease?.holder !== turnHolderValue(holder, token)) missing();
        if (!lease.live || current.leaseExpiresAt <= now) conflict('Local turn expired. Send a new message.', current.seq);
        if (op.kind === 'events') {
          chat = foldEvents(chat, op.events, now);
          if (chat.localTurn?.seq === current.seq) return { chat, fresh: false };
        } else if (op.kind === 'finish') {
          if (op.localFilesChanged !== undefined) current.localFilesChanged = op.localFilesChanged;
          if (op.threadId) current.threadId = op.threadId;
          settleLocalTurn(chat, op.status, op.error, now);
        } else {
          if (!await turns.hold(chatId, token)) missing();
          current.leaseExpiresAt = now + leaseMs;
        }
      }
      const token = fence(chat.localTurn!.turnId);
      if (op.kind === 'finish') chat.localTurn!.historyCursor = found.version + 1;
      await chats.save(chat, { version: found.version, turn: token });
      if (op.kind === 'finish') await turns.release(chatId, token);
      return { chat, fresh: starting };
    }).catch(error => {
      if (error instanceof Error && error.message === CHAT_SAVE_CONFLICT) conflict('Conversation changed. Retry.');
      throw error;
    });
    const turn = chat.localTurn!;
    const { turnId, seq: ackSeq, status, leaseExpiresAt } = turn;
    const receipt = { turnId, ackSeq, status, leaseExpiresAt, historyCursor: turn.historyCursor };
    if (op.kind === 'finish') await store.revokePilotTurnGrant(turnId);
    if (status !== 'running' || op.kind === 'events' || op.kind === 'finish') return receipt;
    const claims = { ...owner, chatId, turnId };
    // A session-bound renewal never gives the client a refresh token or extends the hard grant deadline.
    if (fresh || (op.kind === 'start' && !await store.findPilotTurnGrant(turnId))) {
      await issuePilotTurnTokens(store, secret, claims, grantSeconds);
    }
    if (!await isPilotTurnGrantLive(store, claims) || !await isActive(claims)) missing();
    const nowMs = Date.now();
    const mcp = {
      url: new URL('/mcp', config.APP_PUBLIC_ORIGIN).href,
      token: signPilotTurnToken(claims, secret, { ttlSec: accessSeconds, nowMs }),
      expiresAt: (Math.floor(nowMs / 1000) + accessSeconds) * 1000,
    };
    return op.kind === 'start'
      ? { ...receipt, mcp, instructions, skills: bundle, context: turnContext(chat, userMessageId) }
      : { ...receipt, mcp };
  }
  return { run, isActive };
}

type TurnAuth = Required<Pick<AuthMiddlewareDeps, 'isPilotTurnActive' | 'stopPilotTurn'>>;

/** A disabled client feature must also invalidate credentials issued before the switch was turned off. */
export function cloudTurnAuth(
  load: () => Promise<TurnAuth>, store: AuthStore, local?: ReturnType<typeof createLocalAgentTurns>,
): TurnAuth {
  return {
    isPilotTurnActive: async claims => claims.turnId.startsWith(LOCAL_TURN_PREFIX)
      ? local?.isActive(claims) ?? false : (await load()).isPilotTurnActive(claims),
    async stopPilotTurn(claims, reason) {
      if (claims.turnId.startsWith(LOCAL_TURN_PREFIX)) await store.revokePilotTurnGrant(claims.turnId);
      else await (await load()).stopPilotTurn(claims, reason);
    },
  };
}
