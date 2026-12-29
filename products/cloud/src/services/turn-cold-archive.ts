import { createHmac } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { StoragePort } from '../contracts/storage.ts';
import type {
  V2AttachmentKind,
  V2CanonicalToolName,
  V2FailureCategory,
  V2Outcome,
  V2Studio,
  V2TurnFailureCode,
  V2TurnFailureStage,
  V2WorkSubCategory,
  V2WorkType,
  V2WorkspaceType,
} from '../../tracking/v2/enums.ts';

export const COLD_ARCHIVE_TTL_DAYS = 30;
const COLD_ARCHIVE_TTL_MS = COLD_ARCHIVE_TTL_DAYS * 24 * 60 * 60 * 1000;
const MAX_REDACTED_SNIPPET_CHARS = 2000;
const MAX_TOOL_DETAIL_CHARS = 800;

export interface TurnColdArchiveToolCall {
  tool_name: V2CanonicalToolName;
  status: string;
  input_summary?: string;
  output_summary?: string;
}

/**
 * Anonymous cold-archive record for P1 offline turn labeling (30-day TTL).
 *
 * PRIVACY RULE (v2 spec Section 7): NEVER stores `account_id`, `workspace_id`,
 * email, or any personal identifier — ONLY an irreversible `anon_session_key`
 * so account deletion never requires rewriting historical archive objects.
 */
export interface TurnColdArchiveRecord {
  turn_id: string;
  chat_id: string;
  anon_session_key: string;
  work_id: string | null;
  work_type: V2WorkType;
  work_sub_category?: V2WorkSubCategory;
  studio: V2Studio;
  turn_index: number;
  occurred_at: string;
  expires_at: string;
  workspace_type: V2WorkspaceType;
  outcome: V2Outcome;
  failure_stage?: V2TurnFailureStage;
  failure_code?: V2TurnFailureCode;
  failure_category?: V2FailureCategory;
  is_work_modified: boolean;
  is_usable_after_turn: boolean;
  is_work_usable_before_turn: boolean;
  tool_sequence: V2CanonicalToolName[];
  redacted_tool_calls?: TurnColdArchiveToolCall[];
  attachment_kinds: V2AttachmentKind[];
  redacted_user_intent: string;
  redacted_assistant_summary: string;
  has_negative_feedback?: boolean;
  is_abandoned_session?: boolean;
}

export interface TurnColdArchiveWriterInput {
  turnId: string;
  chatId: string;
  workId?: string | null;
  workType: V2WorkType;
  workSubCategory?: V2WorkSubCategory | null;
  studio: V2Studio;
  turnIndex: number;
  occurredAt: string;
  /** Used ONLY to derive an irreversible `anon_session_key` via HMAC-SHA256; never written to storage. */
  accountId?: string | null;
  workspaceType: V2WorkspaceType;
  outcome: V2Outcome;
  failureStage?: V2TurnFailureStage;
  failureCode?: V2TurnFailureCode;
  failureCategory?: V2FailureCategory;
  isWorkModified: boolean;
  isUsableAfterTurn: boolean;
  isWorkUsableBeforeTurn: boolean;
  toolSequence: V2CanonicalToolName[];
  toolCalls?: ReadonlyArray<{
    toolName: V2CanonicalToolName;
    status: string;
    inputText?: string;
    outputText?: string;
  }>;
  attachmentKinds: V2AttachmentKind[];
  userText?: string | null;
  assistantText?: string | null;
}

export function deriveAnonymousSessionKey(
  chatId: string,
  accountId: string | null | undefined,
  salt: string,
): string {
  const digest = createHmac('sha256', salt)
    .update(`opendesign:cold-archive:v2:${chatId}:${accountId ?? 'guest'}`)
    .digest('hex')
    .slice(0, 32);
  return `anon_${digest}`;
}

export interface ColdArchiveStorageBackend {
  putObject(key: string, body: string): Promise<void>;
  listKeys(prefix: string): Promise<string[]>;
  getObject(key: string): Promise<string | null>;
  deleteObject(key: string): Promise<void>;
}

/**
 * Redacts PII, URLs, credentials, and long numeric identifiers from turn snippets
 * before writing to the 30-day offline labeling cold archive.
 */
export function redactColdArchiveText(
  raw: string | null | undefined,
  maxChars = MAX_REDACTED_SNIPPET_CHARS,
): string {
  if (!raw) return '';
  let text = raw
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+/g, ' ')
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\b(?:sk|pk|rk|ghp|gho|pat|om_pat|eyJ)[-_A-Za-z0-9]{10,}\b/g, '[secret]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[ip]')
    .replace(/(?:\+?\d[\d\s-]{6,}\d)/g, '[num]')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > maxChars) {
    text = text.slice(0, maxChars).trimEnd();
  }
  return text;
}

/** Drop the optional Pilot hint from JSON and nested text previews, including truncated ones. */
function redactToolPreview(raw: string): string {
  const text = raw.replace(/\\?"output_?role\\?"\s*:\s*\\?"(?:deliverable|component)\\?"\s*,?/gi, '');
  return redactColdArchiveText(text.split(/\\?"output_?role/i, 1)[0], MAX_TOOL_DETAIL_CHARS);
}

export class StoragePortColdArchiveBackend implements ColdArchiveStorageBackend {
  private readonly storage: Pick<StoragePort, 'putObject' | 'getObjectBuffer' | 'deleteObject' | 'listKeys'>;

  constructor(storage: Pick<StoragePort, 'putObject' | 'getObjectBuffer' | 'deleteObject' | 'listKeys'>) {
    this.storage = storage;
  }

  async putObject(key: string, body: string): Promise<void> {
    const cleaned = key.replace(/^\/+/, '');
    const buf = Buffer.from(body, 'utf8');
    await this.storage.putObject(cleaned, buf, 'application/json; charset=utf-8', buf.byteLength);
  }

  async listKeys(prefix: string): Promise<string[]> {
    if (!this.storage.listKeys) return [];
    const cleaned = prefix.replace(/^\/+/, '');
    const keys = await this.storage.listKeys(cleaned);
    return keys.filter((k) => k.endsWith('.json')).sort();
  }

  async getObject(key: string): Promise<string | null> {
    try {
      const buf = await this.storage.getObjectBuffer(key.replace(/^\/+/, ''));
      return buf.toString('utf8');
    } catch {
      return null;
    }
  }

  async deleteObject(key: string): Promise<void> {
    await this.storage.deleteObject(key.replace(/^\/+/, ''));
  }
}

export class LocalFsColdArchiveBackend implements ColdArchiveStorageBackend {
  private readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = rootDir;
  }

  private resolveSafePath(key: string): string {
    const cleaned = key.replace(/^\/+/, '').replace(/\.\./g, '_');
    return path.join(this.rootDir, cleaned);
  }

  async putObject(key: string, body: string): Promise<void> {
    const full = this.resolveSafePath(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, body, 'utf8');
  }

  async listKeys(prefix: string): Promise<string[]> {
    const base = this.resolveSafePath(prefix);
    const results: string[] = [];
    const walk = async (dir: string, relPrefix: string) => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full, rel);
        } else if (entry.isFile() && entry.name.endsWith('.json')) {
          results.push(rel);
        }
      }
    };
    await walk(base, prefix.replace(/^\/+|\/+$/g, ''));
    return results.sort();
  }

  async getObject(key: string): Promise<string | null> {
    try {
      return await readFile(this.resolveSafePath(key), 'utf8');
    } catch {
      return null;
    }
  }

  async deleteObject(key: string): Promise<void> {
    await rm(this.resolveSafePath(key), { force: true });
  }
}

export class TurnColdArchiveService {
  readonly enabled: boolean;
  private readonly backend: ColdArchiveStorageBackend | null;
  private readonly prefix: string;
  private readonly salt: string;

  constructor(options: {
    enabled: boolean;
    backend?: ColdArchiveStorageBackend | null;
    prefix?: string;
    salt?: string;
  }) {
    this.enabled = options.enabled;
    this.backend = options.backend ?? null;
    this.prefix = (options.prefix ?? 'tracking-cold-archive').replace(/^\/+|\/+$/g, '');
    this.salt = options.salt?.trim() || 'opendesign-cold-archive-v2';
  }

  async writeTurnRecord(input: TurnColdArchiveWriterInput): Promise<TurnColdArchiveRecord | null> {
    if (!this.enabled || !this.backend) return null;

    const occurredMs = Date.parse(input.occurredAt);
    const validOccurred = Number.isFinite(occurredMs) ? new Date(occurredMs) : new Date();
    const expiresAt = new Date(validOccurred.getTime() + COLD_ARCHIVE_TTL_MS).toISOString();
    const datePart = validOccurred.toISOString().slice(0, 10);
    const safeTurnId = input.turnId.replace(/[^A-Za-z0-9._-]/g, '_');
    const redactedToolCalls =
      input.toolCalls && input.toolCalls.length > 0
        ? input.toolCalls.slice(0, 20).map((tc) => ({
            tool_name: tc.toolName,
            status: tc.status.slice(0, 32),
            ...(tc.inputText ? { input_summary: redactToolPreview(tc.inputText) } : {}),
            ...(tc.outputText ? { output_summary: redactToolPreview(tc.outputText) } : {}),
          }))
        : undefined;

    const record: TurnColdArchiveRecord = {
      turn_id: input.turnId,
      chat_id: input.chatId,
      anon_session_key: deriveAnonymousSessionKey(input.chatId, input.accountId, this.salt),
      work_id: input.workId ?? null,
      work_type: input.workType,
      ...(input.workSubCategory ? { work_sub_category: input.workSubCategory } : {}),
      studio: input.studio,
      turn_index: input.turnIndex,
      occurred_at: validOccurred.toISOString(),
      expires_at: expiresAt,
      workspace_type: input.workspaceType,
      outcome: input.outcome,
      ...(input.failureStage ? { failure_stage: input.failureStage } : {}),
      ...(input.failureCode ? { failure_code: input.failureCode } : {}),
      ...(input.failureCategory ? { failure_category: input.failureCategory } : {}),
      is_work_modified: input.isWorkModified,
      is_usable_after_turn: input.isUsableAfterTurn,
      is_work_usable_before_turn: input.isWorkUsableBeforeTurn,
      tool_sequence: input.toolSequence.slice(0, 20),
      ...(redactedToolCalls ? { redacted_tool_calls: redactedToolCalls } : {}),
      attachment_kinds: input.attachmentKinds,
      redacted_user_intent: redactColdArchiveText(input.userText),
      redacted_assistant_summary: redactColdArchiveText(input.assistantText),
    };

    const key = `${this.prefix}/${datePart}/${safeTurnId}.json`;
    await this.backend.putObject(key, JSON.stringify(record));
    return record;
  }

  async readRecordsForDate(dateYyyyMmDd: string): Promise<TurnColdArchiveRecord[]> {
    if (!this.backend) return [];
    const keys = await this.backend.listKeys(`${this.prefix}/${dateYyyyMmDd}`);
    const out: TurnColdArchiveRecord[] = [];
    for (const key of keys) {
      const raw = await this.backend.getObject(key);
      if (!raw) continue;
      try {
        out.push(JSON.parse(raw) as TurnColdArchiveRecord);
      } catch {
        // Ignore corrupt archive object
      }
    }
    return out;
  }

  async pruneExpired(now = new Date()): Promise<number> {
    if (!this.backend) return 0;
    const keys = await this.backend.listKeys(this.prefix);
    let deleted = 0;
    const nowMs = now.getTime();
    for (const key of keys) {
      const raw = await this.backend.getObject(key);
      if (!raw) continue;
      try {
        const record = JSON.parse(raw) as Partial<TurnColdArchiveRecord>;
        const expMs = record.expires_at ? Date.parse(record.expires_at) : Number.NaN;
        if (Number.isFinite(expMs) && expMs <= nowMs) {
          await this.backend.deleteObject(key);
          deleted += 1;
        }
      } catch {
        // Ignore unparseable entries
      }
    }
    return deleted;
  }
}
