import { existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  AgentExecutionMode,
  ByokMediaModality,
  ByokMediaProviderId,
  ByokTextProtocol,
  LocalAgentArtifact,
  LocalAgentContextTag,
  LocalAgentMessage,
  LocalAgentProviderId,
  LocalAgentSession,
  LocalAgentToolCall,
  MediaRoutingMode,
} from "@open-design/bridge-contract";
import { assertNoSymlinkPath } from "../os-security/handle-guard.js";
import { sqlitePath } from "./sqlite-path.js";

export interface StoredByokTextRow {
  readonly id: string;
  readonly label: string;
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly defaultModel: string;
  readonly apiVersion: string | null;
  readonly requiresApiKey: boolean;
  readonly encryptedKeyB64: string | null;
  readonly keyMask: string | null;
  readonly isDefault: boolean;
  readonly updatedAtMs: number;
}

export interface StoredByokMediaRow {
  readonly providerId: ByokMediaProviderId;
  readonly baseUrl: string;
  readonly defaultModel: string | null;
  readonly encryptedKeyB64: string | null;
  readonly keyMask: string | null;
  readonly updatedAtMs: number;
}

export interface StoredOAuthTokenRow {
  readonly accountKey: string;
  readonly endpoint: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scope: string | null;
  readonly workspaceId: string | null;
  readonly expiresAtMs: number;
  readonly encryptedAccessB64: string;
  readonly encryptedRefreshB64: string | null;
  readonly updatedAtMs: number;
}

export interface LocalAgentSettingsRow {
  readonly agentExecutionMode: AgentExecutionMode;
  readonly mediaRoutingMode: MediaRoutingMode;
  readonly defaultMediaProviders: Readonly<Record<ByokMediaModality, ByokMediaProviderId | null>>;
  readonly legacyMigrationDismissed: boolean;
}

const SQLITE_CORRUPT = 11;
const SQLITE_NOTADB = 26;

function isSqliteCorruptionError(err: unknown): boolean {
  if (!err || typeof err !== "object" || !("errcode" in err)) return false;
  const code = Number((err as { errcode?: unknown }).errcode);
  if (!Number.isInteger(code)) return false;
  const primary = code & 0xff;
  return primary === SQLITE_CORRUPT || primary === SQLITE_NOTADB;
}

export class LocalAgentStore {
  private readonly db: DatabaseSync;
  public readonly dbPath: string;
  private closed = false;

  private constructor(db: DatabaseSync, dbPath: string) {
    this.db = db;
    this.dbPath = dbPath;
  }

  public static open(dbPath: string): LocalAgentStore {
    const dir = dirname(dbPath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    assertNoSymlinkPath(dbPath);

    const openAndInit = (): DatabaseSync => {
      const db = new DatabaseSync(sqlitePath(dbPath));
      try {
        db.exec(`
          PRAGMA busy_timeout = 5000;
          PRAGMA journal_mode = WAL;
          PRAGMA synchronous = FULL;
          PRAGMA foreign_keys = ON;

          CREATE TABLE IF NOT EXISTS local_agent_sessions (
            session_id TEXT PRIMARY KEY,
            account_key TEXT NOT NULL,
            title TEXT NOT NULL,
            provider_id TEXT NOT NULL,
            model TEXT NOT NULL,
            text_provider_config_id TEXT,
            provider_thread_id TEXT,
            created_at_ms INTEGER NOT NULL,
            updated_at_ms INTEGER NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_la_sessions_account_updated
            ON local_agent_sessions (account_key, updated_at_ms DESC);

          CREATE TABLE IF NOT EXISTS local_agent_messages (
            message_id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL REFERENCES local_agent_sessions(session_id) ON DELETE CASCADE,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            display_text TEXT,
            context_tags_json TEXT,
            reasoning TEXT,
            tool_calls_json TEXT,
            artifacts_json TEXT,
            status TEXT NOT NULL,
            error_message TEXT,
            created_at_ms INTEGER NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_la_messages_session_created
            ON local_agent_messages (session_id, created_at_ms ASC);

          CREATE TABLE IF NOT EXISTS local_agent_byok_text_providers (
            id TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            protocol TEXT NOT NULL,
            base_url TEXT NOT NULL,
            default_model TEXT NOT NULL,
            api_version TEXT,
            requires_api_key INTEGER NOT NULL DEFAULT 1,
            encrypted_key_b64 TEXT,
            key_mask TEXT,
            is_default INTEGER NOT NULL DEFAULT 0,
            updated_at_ms INTEGER NOT NULL
          );

          CREATE TABLE IF NOT EXISTS local_agent_byok_media_providers (
            provider_id TEXT PRIMARY KEY,
            base_url TEXT NOT NULL,
            default_model TEXT,
            encrypted_key_b64 TEXT,
            key_mask TEXT,
            updated_at_ms INTEGER NOT NULL
          );

          CREATE TABLE IF NOT EXISTS local_agent_oauth_tokens (
            account_key TEXT PRIMARY KEY,
            endpoint TEXT NOT NULL,
            client_id TEXT NOT NULL,
            redirect_uri TEXT NOT NULL,
            scope TEXT,
            workspace_id TEXT,
            expires_at_ms INTEGER NOT NULL,
            encrypted_access_b64 TEXT NOT NULL,
            encrypted_refresh_b64 TEXT,
            updated_at_ms INTEGER NOT NULL
          );

          CREATE TABLE IF NOT EXISTS local_agent_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
          );

          UPDATE local_agent_messages
          SET status = 'aborted',
              error_message = COALESCE(error_message, 'Interrupted when desktop app closed')
          WHERE status = 'streaming';
        `);
        const msgCols = new Set(
          (db.prepare("PRAGMA table_info(local_agent_messages)").all() as Array<{ name: string }>).map(
            (c) => c.name,
          ),
        );
        if (!msgCols.has("display_text")) {
          db.exec("ALTER TABLE local_agent_messages ADD COLUMN display_text TEXT");
        }
        if (!msgCols.has("context_tags_json")) {
          db.exec("ALTER TABLE local_agent_messages ADD COLUMN context_tags_json TEXT");
        }
        return db;
      } catch (err) {
        db.close();
        throw err;
      }
    };

    let db: DatabaseSync;
    try {
      db = openAndInit();
    } catch (err) {
      if (!isSqliteCorruptionError(err)) {
        // Never quarantine healthy history on transient SQLITE_BUSY / permission errors.
        throw err;
      }
      // fail-open: quarantine genuinely corrupt local-agent SQLite so desktop boot is never bricked
      const suffix = `.corrupt-${String(Date.now())}`;
      for (const candidate of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`]) {
        if (existsSync(candidate)) {
          try {
            renameSync(candidate, `${candidate}${suffix}`);
          } catch {
            // fail-open: best-effort sidecar quarantine
          }
        }
      }
      db = openAndInit();
    }
    return new LocalAgentStore(db, dbPath);
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }

  public listSessions(accountKey: string): LocalAgentSession[] {
    const stmt = this.db.prepare(
      `SELECT s.session_id, s.account_key, s.title, s.provider_id, s.model, s.text_provider_config_id,
              s.provider_thread_id, s.created_at_ms, s.updated_at_ms,
              (SELECT COUNT(*) FROM local_agent_messages m WHERE m.session_id = s.session_id) AS message_count,
              (SELECT m.message_id FROM local_agent_messages m WHERE m.session_id = s.session_id ORDER BY m.created_at_ms DESC LIMIT 1) AS last_turn_id,
              (SELECT m.status FROM local_agent_messages m WHERE m.session_id = s.session_id AND m.role = 'assistant' ORDER BY m.created_at_ms DESC LIMIT 1) AS last_assistant_status
       FROM local_agent_sessions s
       WHERE s.account_key = ?
       ORDER BY s.updated_at_ms DESC
       LIMIT 200`,
    );
    const rows = stmt.all(accountKey) as Array<Record<string, unknown>>;
    return rows.map((row) => {
      const lastStatus = typeof row.last_assistant_status === "string" ? row.last_assistant_status : null;
      const state: LocalAgentSession["state"] =
        lastStatus === "streaming"
          ? "running"
          : lastStatus === "failed"
            ? "failed"
            : lastStatus === "aborted"
              ? "cancelled"
              : "idle";
      return {
        sessionId: String(row.session_id),
        accountKey: String(row.account_key),
        title: String(row.title),
        providerId: String(row.provider_id) as LocalAgentProviderId,
        model: String(row.model),
        ...(typeof row.text_provider_config_id === "string"
          ? { textProviderConfigId: row.text_provider_config_id }
          : {}),
        ...(typeof row.provider_thread_id === "string"
          ? { providerThreadId: row.provider_thread_id }
          : {}),
        state,
        messageCount: Number(row.message_count ?? 0),
        ...(typeof row.last_turn_id === "string" && row.last_turn_id
          ? { lastTurnId: row.last_turn_id }
          : {}),
        createdAtMs: Number(row.created_at_ms),
        updatedAtMs: Number(row.updated_at_ms),
      };
    });
  }

  public getSession(accountKey: string, sessionId: string): LocalAgentSession | null {
    const row = this.db
      .prepare(
        `SELECT session_id, account_key, title, provider_id, model, text_provider_config_id,
                provider_thread_id, created_at_ms, updated_at_ms
         FROM local_agent_sessions
         WHERE account_key = ? AND session_id = ?`,
      )
      .get(accountKey, sessionId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      sessionId: String(row.session_id),
      accountKey: String(row.account_key),
      title: String(row.title),
      providerId: String(row.provider_id) as LocalAgentProviderId,
      model: String(row.model),
      ...(typeof row.text_provider_config_id === "string"
        ? { textProviderConfigId: row.text_provider_config_id }
        : {}),
      ...(typeof row.provider_thread_id === "string"
        ? { providerThreadId: row.provider_thread_id }
        : {}),
      createdAtMs: Number(row.created_at_ms),
      updatedAtMs: Number(row.updated_at_ms),
    };
  }

  public upsertSession(session: LocalAgentSession): void {
    this.db
      .prepare(
        `INSERT INTO local_agent_sessions
           (session_id, account_key, title, provider_id, model, text_provider_config_id,
            provider_thread_id, created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           title = excluded.title,
           provider_id = excluded.provider_id,
           model = excluded.model,
           text_provider_config_id = excluded.text_provider_config_id,
           provider_thread_id = excluded.provider_thread_id,
           updated_at_ms = excluded.updated_at_ms`,
      )
      .run(
        session.sessionId,
        session.accountKey,
        session.title,
        session.providerId,
        session.model,
        session.textProviderConfigId ?? null,
        session.providerThreadId ?? null,
        session.createdAtMs,
        session.updatedAtMs,
      );
  }

  public renameSession(
    accountKey: string,
    sessionId: string,
    title: string,
    updatedAtMs: number,
  ): LocalAgentSession | null {
    const res = this.db
      .prepare(
        `UPDATE local_agent_sessions
         SET title = ?, updated_at_ms = ?
         WHERE account_key = ? AND session_id = ?`,
      )
      .run(title, updatedAtMs, accountKey, sessionId);
    if (Number(res.changes) === 0) return null;
    return this.getSession(accountKey, sessionId);
  }

  public deleteSession(accountKey: string, sessionId: string): boolean {
    const result = this.db
      .prepare("DELETE FROM local_agent_sessions WHERE account_key = ? AND session_id = ?")
      .run(accountKey, sessionId);
    return Number(result.changes) > 0;
  }

  public listMessages(sessionId: string): LocalAgentMessage[] {
    const rows = this.db
      .prepare(
        `SELECT message_id, session_id, role, content, display_text, context_tags_json,
                reasoning, tool_calls_json, artifacts_json, status, error_message, created_at_ms
         FROM local_agent_messages
         WHERE session_id = ?
         ORDER BY created_at_ms ASC`,
      )
      .all(sessionId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      messageId: String(row.message_id),
      sessionId: String(row.session_id),
      role: String(row.role) as LocalAgentMessage["role"],
      content: String(row.content),
      ...(typeof row.display_text === "string" && row.display_text
        ? { displayText: row.display_text }
        : {}),
      ...(typeof row.context_tags_json === "string"
        ? { contextTags: JSON.parse(row.context_tags_json) as LocalAgentContextTag[] }
        : {}),
      ...(typeof row.reasoning === "string" && row.reasoning ? { reasoning: row.reasoning } : {}),
      ...(typeof row.tool_calls_json === "string"
        ? { toolCalls: JSON.parse(row.tool_calls_json) as LocalAgentToolCall[] }
        : {}),
      ...(typeof row.artifacts_json === "string"
        ? { artifacts: JSON.parse(row.artifacts_json) as LocalAgentArtifact[] }
        : {}),
      status: String(row.status) as LocalAgentMessage["status"],
      ...(typeof row.error_message === "string" && row.error_message
        ? { errorMessage: row.error_message }
        : {}),
      createdAtMs: Number(row.created_at_ms),
    }));
  }

  public upsertMessage(message: LocalAgentMessage): void {
    this.db
      .prepare(
        `INSERT INTO local_agent_messages
           (message_id, session_id, role, content, display_text, context_tags_json,
            reasoning, tool_calls_json, artifacts_json, status, error_message, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(message_id) DO UPDATE SET
           content = excluded.content,
           display_text = COALESCE(excluded.display_text, local_agent_messages.display_text),
           context_tags_json = COALESCE(excluded.context_tags_json, local_agent_messages.context_tags_json),
           reasoning = excluded.reasoning,
           tool_calls_json = excluded.tool_calls_json,
           artifacts_json = excluded.artifacts_json,
           status = excluded.status,
           error_message = excluded.error_message,
           created_at_ms = MAX(local_agent_messages.created_at_ms, excluded.created_at_ms)`,
      )
      .run(
        message.messageId,
        message.sessionId,
        message.role,
        message.content,
        message.displayText ?? null,
        message.contextTags ? JSON.stringify(message.contextTags) : null,
        message.reasoning ?? null,
        message.toolCalls ? JSON.stringify(message.toolCalls) : null,
        message.artifacts ? JSON.stringify(message.artifacts) : null,
        message.status,
        message.errorMessage ?? null,
        message.createdAtMs,
      );
  }

  public listTextProviders(): StoredByokTextRow[] {
    const rows = this.db
      .prepare(
        `SELECT id, label, protocol, base_url, default_model, api_version, requires_api_key,
                encrypted_key_b64, key_mask, is_default, updated_at_ms
         FROM local_agent_byok_text_providers
         ORDER BY is_default DESC, updated_at_ms DESC`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      label: String(row.label),
      protocol: String(row.protocol) as ByokTextProtocol,
      baseUrl: String(row.base_url),
      defaultModel: String(row.default_model),
      apiVersion: typeof row.api_version === "string" ? row.api_version : null,
      requiresApiKey: Number(row.requires_api_key) !== 0,
      encryptedKeyB64: typeof row.encrypted_key_b64 === "string" ? row.encrypted_key_b64 : null,
      keyMask: typeof row.key_mask === "string" ? row.key_mask : null,
      isDefault: Number(row.is_default) !== 0,
      updatedAtMs: Number(row.updated_at_ms),
    }));
  }

  public getTextProvider(id: string): StoredByokTextRow | null {
    return this.listTextProviders().find((item) => item.id === id) ?? null;
  }

  public upsertTextProvider(row: StoredByokTextRow): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (row.isDefault) {
        this.db.prepare("UPDATE local_agent_byok_text_providers SET is_default = 0").run();
      }
      this.db
        .prepare(
          `INSERT INTO local_agent_byok_text_providers
             (id, label, protocol, base_url, default_model, api_version, requires_api_key,
              encrypted_key_b64, key_mask, is_default, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             label = excluded.label,
             protocol = excluded.protocol,
             base_url = excluded.base_url,
             default_model = excluded.default_model,
             api_version = excluded.api_version,
             requires_api_key = excluded.requires_api_key,
             encrypted_key_b64 = excluded.encrypted_key_b64,
             key_mask = excluded.key_mask,
             is_default = excluded.is_default,
             updated_at_ms = excluded.updated_at_ms`,
        )
        .run(
          row.id,
          row.label,
          row.protocol,
          row.baseUrl,
          row.defaultModel,
          row.apiVersion,
          row.requiresApiKey ? 1 : 0,
          row.encryptedKeyB64,
          row.keyMask,
          row.isDefault ? 1 : 0,
          row.updatedAtMs,
        );
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  public deleteTextProvider(id: string): boolean {
    const res = this.db
      .prepare("DELETE FROM local_agent_byok_text_providers WHERE id = ?")
      .run(id);
    return Number(res.changes) > 0;
  }

  public listMediaProviders(): StoredByokMediaRow[] {
    const rows = this.db
      .prepare(
        `SELECT provider_id, base_url, default_model, encrypted_key_b64, key_mask, updated_at_ms
         FROM local_agent_byok_media_providers
         ORDER BY updated_at_ms DESC`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      providerId: String(row.provider_id) as ByokMediaProviderId,
      baseUrl: String(row.base_url),
      defaultModel: typeof row.default_model === "string" ? row.default_model : null,
      encryptedKeyB64: typeof row.encrypted_key_b64 === "string" ? row.encrypted_key_b64 : null,
      keyMask: typeof row.key_mask === "string" ? row.key_mask : null,
      updatedAtMs: Number(row.updated_at_ms),
    }));
  }

  public getMediaProvider(providerId: ByokMediaProviderId): StoredByokMediaRow | null {
    return this.listMediaProviders().find((item) => item.providerId === providerId) ?? null;
  }

  public upsertMediaProvider(row: StoredByokMediaRow): void {
    this.db
      .prepare(
        `INSERT INTO local_agent_byok_media_providers
           (provider_id, base_url, default_model, encrypted_key_b64, key_mask, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(provider_id) DO UPDATE SET
           base_url = excluded.base_url,
           default_model = excluded.default_model,
           encrypted_key_b64 = excluded.encrypted_key_b64,
           key_mask = excluded.key_mask,
           updated_at_ms = excluded.updated_at_ms`,
      )
      .run(
        row.providerId,
        row.baseUrl,
        row.defaultModel,
        row.encryptedKeyB64,
        row.keyMask,
        row.updatedAtMs,
      );
  }

  public deleteMediaProvider(providerId: ByokMediaProviderId): boolean {
    const res = this.db
      .prepare("DELETE FROM local_agent_byok_media_providers WHERE provider_id = ?")
      .run(providerId);
    return Number(res.changes) > 0;
  }

  public getOAuthToken(accountKey: string): StoredOAuthTokenRow | null {
    const row = this.db
      .prepare(
        `SELECT account_key, endpoint, client_id, redirect_uri, scope, workspace_id,
                expires_at_ms, encrypted_access_b64, encrypted_refresh_b64, updated_at_ms
         FROM local_agent_oauth_tokens
         WHERE account_key = ?`,
      )
      .get(accountKey) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      accountKey: String(row.account_key),
      endpoint: String(row.endpoint),
      clientId: String(row.client_id),
      redirectUri: String(row.redirect_uri),
      scope: typeof row.scope === "string" ? row.scope : null,
      workspaceId: typeof row.workspace_id === "string" ? row.workspace_id : null,
      expiresAtMs: Number(row.expires_at_ms),
      encryptedAccessB64: String(row.encrypted_access_b64),
      encryptedRefreshB64:
        typeof row.encrypted_refresh_b64 === "string" ? row.encrypted_refresh_b64 : null,
      updatedAtMs: Number(row.updated_at_ms),
    };
  }

  public upsertOAuthToken(row: StoredOAuthTokenRow): void {
    this.db
      .prepare(
        `INSERT INTO local_agent_oauth_tokens
           (account_key, endpoint, client_id, redirect_uri, scope, workspace_id,
            expires_at_ms, encrypted_access_b64, encrypted_refresh_b64, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_key) DO UPDATE SET
           endpoint = excluded.endpoint,
           client_id = excluded.client_id,
           redirect_uri = excluded.redirect_uri,
           scope = excluded.scope,
           workspace_id = excluded.workspace_id,
           expires_at_ms = excluded.expires_at_ms,
           encrypted_access_b64 = excluded.encrypted_access_b64,
           encrypted_refresh_b64 = excluded.encrypted_refresh_b64,
           updated_at_ms = excluded.updated_at_ms`,
      )
      .run(
        row.accountKey,
        row.endpoint,
        row.clientId,
        row.redirectUri,
        row.scope,
        row.workspaceId,
        row.expiresAtMs,
        row.encryptedAccessB64,
        row.encryptedRefreshB64,
        row.updatedAtMs,
      );
  }

  public deleteOAuthToken(accountKey: string): boolean {
    const res = this.db
      .prepare("DELETE FROM local_agent_oauth_tokens WHERE account_key = ?")
      .run(accountKey);
    return Number(res.changes) > 0;
  }

  public getSettings(): LocalAgentSettingsRow {
    const rows = this.db
      .prepare("SELECT key, value FROM local_agent_settings")
      .all() as Array<{ key: string; value: string }>;
    const map = new Map(rows.map((r) => [r.key, r.value]));
    const execMode: AgentExecutionMode = map.get("agent_execution_mode") === "local" ? "local" : "cloud";
    const mode = map.get("media_routing_mode") === "cloud-only" ? "cloud-only" : "byok-first";
    const parseMedia = (key: string): ByokMediaProviderId | null => {
      const val = map.get(key);
      return val ? (val as ByokMediaProviderId) : null;
    };
    return {
      agentExecutionMode: execMode,
      mediaRoutingMode: mode,
      defaultMediaProviders: {
        image: parseMedia("default_media_image"),
        video: parseMedia("default_media_video"),
        audio: parseMedia("default_media_audio"),
      },
      legacyMigrationDismissed: map.get("legacy_migration_dismissed") === "1",
    };
  }

  public saveSettings(patch: Partial<LocalAgentSettingsRow>): LocalAgentSettingsRow {
    const upsert = this.db.prepare(
      `INSERT INTO local_agent_settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    );
    const del = this.db.prepare("DELETE FROM local_agent_settings WHERE key = ?");
    if (patch.agentExecutionMode !== undefined) {
      upsert.run("agent_execution_mode", patch.agentExecutionMode);
    }
    if (patch.mediaRoutingMode !== undefined) {
      upsert.run("media_routing_mode", patch.mediaRoutingMode);
    }
    if (patch.defaultMediaProviders !== undefined) {
      const map: Record<ByokMediaModality, string> = {
        image: "default_media_image",
        video: "default_media_video",
        audio: "default_media_audio",
      };
      for (const modality of ["image", "video", "audio"] as const) {
        const settingKey = map[modality];
        if (!settingKey) continue;
        const val = patch.defaultMediaProviders[modality];
        if (val) upsert.run(settingKey, val);
        else del.run(settingKey);
      }
    }
    if (patch.legacyMigrationDismissed !== undefined) {
      upsert.run("legacy_migration_dismissed", patch.legacyMigrationDismissed ? "1" : "0");
    }
    return this.getSettings();
  }
}
