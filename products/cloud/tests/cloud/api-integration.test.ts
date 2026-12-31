import { registerImageUploadCases } from './mcp-image-upload-api-cases.ts';
import { projectSessionRequest, verifyProjectSessionSwitch } from './session-recovery-api-cases.ts';
import { verifyMediaDiscovery } from './media-quote-api-cases.ts';
import { registerMediaQueue100ApiCases } from './media-queue-100-api-cases.ts';
import { assertStudioFeatureMeta } from './studio-feature-meta.ts';
import { registerMergedPreviewOriginCases } from './merged-preview-origin-cases.ts';
import { registerVelaWorkbenchCases } from './vela-workbench-api-cases.ts';
import { registerPrismReadinessCases } from './prism-readiness-api-cases.ts';
import { connectMcp, registerAccountApiCases } from './signup-grant-api-cases.ts';
import { registerSeedance26VideoCases } from './seedance26-api-cases.ts';
import { CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, PROTOCOL_VERSION_META_KEY } from '@modelcontextprotocol/server';
import { parseHTMLContent } from '@hyperframes/core/compiler/html-document';
import { readProjectZip } from '../../shared/project-zip.ts';
import { injectWebFallbackSdkHtml } from '../../shared/game-sdk/web-fallback-script.ts';
import { applyProjectEdit } from '../../packages/edit-core/commands.ts';
import { TEXT_PATCH_BASE_HEADER } from '../../shared/text-patch.ts';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { cloudDataDir } from '../../shared/cloud-data-dir.ts';
import { diskGameRecords } from '../../src/services/disk-game-records.ts';
import { createGameShelfClient, setGameShelfForTesting } from '../../gateway/cloud/shelf/client.ts';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import sharp from 'sharp';
import { apiUrl } from '../../shared/api-paths.ts';
import { cloudPhase1Tools } from '../../shared/cloud-phase1-tools.ts';
import { isIntegrationInfo, type IntegrationInfo } from '../../shared/integration.ts';
import {
  InMemoryAuthCache,
  InMemoryAuthStore,
  OidcService,
  SESSION_COOKIE_NAME,
  createBrowserSession,
  createPat,
  generatePkcePair,
} from '../../src/auth/index.ts';
import {
  resolvePreviewTokenSecret,
  signPreviewToken,
  verifyPreviewToken,
} from '../../src/auth/preview-token.ts';
import { extractGamePreviewToken } from '../../src/auth/game-preview-token.ts';
import { signDesignPreviewToken } from '../../src/auth/design-preview-token.ts';
import { InMemoryGameInteractionStore } from '../../src/services/game-interaction-service.ts';
import { InMemoryGameProjectReadPort } from '../../src/services/game-search-service.ts';
import { DEFAULT_PAT_SCOPES, type AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import type { RenderWorkerHealth } from '../../src/contracts/events.ts';
import type {
  HeadObjectResult,
  ObjectStreamResult,
  PresignGetOptions,
  PresignPutOptions,
  StoragePort,
} from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';
import * as schema from '../../src/db/schema/index.ts';
import { createApiApp, resolveApiCorsAllowedOrigins, type ApiEventBusPort, type ApiQueuesPort, type CreateApiAppDeps } from '../../src/entrypoints/api.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { selectionChannel } from '../../src/infra/redis.ts';
import { compThumbnailKey, derivedAssetKey, exportKey, projectCompFilmstripKey, thumbnailKey, workspaceBlobKey } from '../../src/infra/storage.ts';
import { InMemoryMcpSessionStore } from '../../src/mcp/index.ts';
import { modelsGeneratePath, phaseOneCallPath } from '../../gateway/account-paths.ts';
import { generateDeterministicPng, MockModelGateway } from '../../src/services/mock-model-adapter.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import { ProjectArchiveService } from '../../src/services/project-archive-service.ts';
import type { WelcomeBootstrapService } from '../../src/services/welcome-bootstrap.ts';
import type { GamePlayContentSource } from '../../src/services/game-ports.ts';
import { embedFilmstripComment, FILMSTRIP_HEADER_RENDER_KEY, FILMSTRIP_HEADER_SHA256 } from '../../src/studio/engine/composition-filmstrip-sprite.ts';
import { processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { metricsRegistry, resetMetricsForTests } from '../../src/observability/metrics.ts';
import { FakeLibraryFileStore } from './fake-library-store.ts';
import {
  type Row,
  colName,
  evalJoinedW,
  evalSc,
  evalW,
  findKw,
  fmtRows,
  qualifiedCol,
  sortVal,
  splitTop,
  splitTuples,
} from './api-test-pg-where.ts';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SILENT_LOGGER = createLogger({ level: 'error' });

// ---------------------------------------------------------------------------
// Deterministic In-Memory Drizzle PG + S3 + Redis + BullMQ Test Harness
// ---------------------------------------------------------------------------

const UUID_TABLES = new Set([
  'workspaces',
  'sessions',
  'projects',
  'work_rounds',
  'project_versions',
  'project_history_entries',
  'assets',
  'asset_versions',
  'upload_tickets',
  'jobs',
]);

class ApiTestPgClient {
  readonly tables = new Map<string, Row[]>();
  private snap: Map<string, Row[]> | null = null;

  constructor() {
    for (const table of [
      'workspaces',
      'sessions',
      'session_messages',
      'projects',
      'project_grants',
      'community_follows', 'community_marks',
      'html_community_submissions', 'html_community_stats',
      'game_web_publications',
      'wechat_credentials',
      'wechat_publish_states',
      'work_rounds',
      'project_files',
      'project_versions',
      'project_version_files',
      'project_text_revisions',
      'project_history_entries',
      'workspace_blobs',
      'catalog_templates',
      'catalog_template_files',
      'assets',
      'asset_versions',
      'library_shelf_tombstones',
      'upload_tickets',
      'jobs',
      'idempotency_receipts',
      'agent_chat_projects',
      'design_projects',
      'games',
    ]) {
      this.tables.set(table, []);
    }
  }

  seed(table: string, row: Row): void {
    this.tables.get(table)!.push({ ...row });
  }

  rows(table: string): Row[] {
    return this.tables.get(table)!;
  }

  private readonly sessionLocks = new Set<string>();
  async connect() {
    return { query: this.query.bind(this), release() {} };
  }

  async query(
    config: string | { text: string; rowMode?: string },
    params: unknown[] = [],
  ): Promise<{ rows: unknown[] }> {
    const sqlText = (typeof config === 'string' ? config : config.text).trim();
    const rowMode = typeof config === 'string' ? undefined : config.rowMode;
    const upper = sqlText.toUpperCase();

    if (upper === 'SELECT PG_TRY_ADVISORY_LOCK(HASHTEXTEXTENDED($1, 0)) AS ACQUIRED') {
      const key = String(params[0]), acquired = !this.sessionLocks.has(key);
      this.sessionLocks.add(key);
      return { rows: [{ acquired }] };
    }
    if (upper === 'SELECT PG_ADVISORY_UNLOCK(HASHTEXTEXTENDED($1, 0))') {
      this.sessionLocks.delete(String(params[0]));
      return { rows: [{}] };
    }
    if (upper.startsWith('SELECT PG_ADVISORY_XACT_LOCK(')) {
      return { rows: [rowMode === 'array' ? [null] : { pg_advisory_xact_lock: '' }] };
    }
    if (upper === 'SELECT 1') {
      return { rows: [rowMode === 'array' ? [1] : { '?column?': 1 }] };
    }
    if (upper === 'BEGIN' || upper.startsWith('BEGIN ')) {
      this.snap = new Map(
        [...this.tables.entries()].map(([k, v]) => [k, v.map((r) => structuredClone(r))]),
      );
      return { rows: [] };
    }
    if (upper === 'COMMIT') {
      this.snap = null;
      return { rows: [] };
    }
    if (upper === 'ROLLBACK') {
      if (this.snap) {
        this.tables.clear();
        for (const [k, v] of this.snap) this.tables.set(k, v);
        this.snap = null;
      }
      return { rows: [] };
    }
    if (upper.startsWith('SELECT ')) return this.select(sqlText, params, rowMode);
    if (upper.startsWith('INSERT INTO ')) return this.insert(sqlText, params, rowMode);
    if (upper.startsWith('UPDATE ')) return this.update(sqlText, params, rowMode);
    if (upper.startsWith('DELETE FROM ')) return this.del(sqlText, params, rowMode);
    throw new Error(`Unsupported SQL in ApiTestPgClient: ${sqlText}`);
  }

  private select(sqlText: string, params: unknown[], rowMode?: string): { rows: unknown[] } {
    const cleaned = sqlText.replace(/\s+for\s+(?:update|share)\s*$/i, '').trim();
    const m = /^select\s+([\s\S]+?)\s+from\s+"([^"]+)"([\s\S]*)$/i.exec(cleaned);
    if (!m) throw new Error(`Unsupported SELECT: ${sqlText}`);
    const selectList = m[1].trim();
    const table = m[2];
    let rem = m[3].trim();
    let limit: number | null = null;
    let offset = 0;
    let order = '';
    let where = '';

    const offM = /\s+offset\s+(\$\d+|\d+)\s*$/i.exec(rem);
    if (offM) {
      offset = offM[1].startsWith('$') ? Number(params[Number(offM[1].slice(1)) - 1]) : Number(offM[1]);
      rem = rem.slice(0, offM.index).trim();
    }
    const limM = /\s+limit\s+(\$\d+|\d+)\s*$/i.exec(rem);
    if (limM) {
      limit = limM[1].startsWith('$') ? Number(params[Number(limM[1].slice(1)) - 1]) : Number(limM[1]);
      rem = rem.slice(0, limM.index).trim();
    }
    const ordM = /\s+order\s+by\s+([\s\S]+)$/i.exec(rem);
    if (ordM) {
      order = ordM[1].trim();
      rem = rem.slice(0, ordM.index).trim();
    }
    if (table === 'community_marks') {
      const groupBy = findKw(rem, 'group by');
      assert.ok(groupBy >= 0);
      const filter = rem.slice('where'.length, groupBy).trim();
      const viewer = /bool_or\([^=]+ = (\$\d+)::uuid\)/i.exec(selectList);
      const viewerId = viewer ? evalSc(viewer[1], params) : null;
      const groups = new Map<string, { itemId: unknown; mark: unknown; count: number; mine: boolean }>();
      for (const row of this.rows(table).filter(row => evalW(row, filter, params))) {
        const key = JSON.stringify([row.item_id, row.mark]);
        const result = groups.get(key) ?? { itemId: row.item_id, mark: row.mark, count: 0, mine: false };
        result.count++;
        result.mine ||= row.user_id === viewerId;
        groups.set(key, result);
      }
      return { rows: [...groups.values()].map(({ itemId, mark, count, mine }) => [itemId, mark, count, mine]) };
    }
    const whereIdx = findKw(rem, 'where');
    const joinsClause = whereIdx >= 0 ? rem.slice(0, whereIdx).trim() : /^left\s+/i.test(rem) ? rem : '';
    if (whereIdx >= 0) where = rem.slice(whereIdx + 5).trim();

    if (joinsClause && !/^"[^"]+"$/.test(joinsClause)) {
      const joins: { table: string; on: string; inner: boolean }[] = [];
      let jc = joinsClause;
      while (jc) {
        const jm = /^(?:inner|left(?:\s+outer)?)\s+join\s+"([^"]+)"\s+on\s+/i.exec(jc);
        if (!jm) throw new Error(`Unsupported JOIN: ${sqlText}`);
        const joinTable = jm[1];
        const afterOn = jc.slice(jm[0].length);
        const nextJoinIdx = findKw(afterOn, 'left');
        const onExpr = nextJoinIdx >= 0 ? afterOn.slice(0, nextJoinIdx).trim() : afterOn.trim();
        joins.push({ table: joinTable, on: onExpr, inner: /^inner/i.test(jc) });
        jc = nextJoinIdx >= 0 ? afterOn.slice(nextJoinIdx).trim() : '';
      }
      let combined: Map<string, Row | null>[] = this.rows(table).map((r) => new Map([[table, r]]));
      for (const j of joins) {
        const next: Map<string, Row | null>[] = [];
        for (const rowMap of combined) {
          let found = false;
          for (const candidate of this.rows(j.table)) {
            const merged = new Map(rowMap);
            merged.set(j.table, candidate);
            if (evalJoinedW(merged, j.on, params)) {
              next.push(merged);
              found = true;
            }
          }
          if (!found && !j.inner) {
            const merged = new Map(rowMap);
            merged.set(j.table, null);
            next.push(merged);
          }
        }
        combined = next;
      }
      if (where) combined = combined.filter((rowMap) => evalJoinedW(rowMap, where, params));
      if (offset > 0) combined = combined.slice(offset);
      if (limit !== null) combined = combined.slice(0, limit);
      const specs = splitTop(selectList, ',').map(qualifiedCol);
      const out = combined.map((rowMap) =>
        rowMode === 'array'
          ? specs.map((s) => (s.table ? rowMap.get(s.table)?.[s.col] : rowMap.get(table)?.[s.col]) ?? null)
          : Object.fromEntries(
              specs.map((s) => [s.col, (s.table ? rowMap.get(s.table)?.[s.col] : rowMap.get(table)?.[s.col]) ?? null]),
            ),
      );
      return { rows: out };
    }

    const rowsFn = (t: string) => this.rows(t);
    let matched = this.rows(table).filter((r) => (where ? evalW(r, where, params, rowsFn) : true));
    if (/^COALESCE\s*\(\s*MAX\s*\(/i.test(selectList)) {
      const col = /MAX\s*\(\s*"([^"]+)"\s*\)/i.exec(selectList)![1];
      const maxVal = matched.reduce((acc, r) => Math.max(acc, Number(r[col] ?? 0)), 0);
      return { rows: [rowMode === 'array' ? [maxVal] : { maxVal }] };
    }
    if (/^count\s*\(/i.test(selectList)) {
      return { rows: [rowMode === 'array' ? [matched.length] : { count: matched.length }] };
    }
    if (order) {
      const specs = splitTop(order, ',').map((p) => {
        const parts = p.trim().split(/\s+/);
        return { col: colName(parts[0]), dir: parts[1]?.toLowerCase() === 'desc' ? -1 : 1 };
      });
      matched = [...matched].sort((a, b) => {
        for (const s of specs) {
          const av = sortVal(a[s.col]);
          const bv = sortVal(b[s.col]);
          if (av < bv) return -s.dir;
          if (av > bv) return s.dir;
        }
        return 0;
      });
    }
    if (offset > 0) matched = matched.slice(offset);
    if (limit !== null) matched = matched.slice(0, limit);
    const cols = splitTop(selectList, ',').map(colName);
    return { rows: fmtRows(matched, cols, rowMode) };
  }

  private insert(sqlText: string, params: unknown[], rowMode?: string): { rows: unknown[] } {
    const retM = /\s+returning\s+([\s\S]+)$/i.exec(sqlText);
    const retCols = retM ? splitTop(retM[1], ',').map(colName) : null;
    const noRet = retM ? sqlText.slice(0, retM.index).trim() : sqlText;
    const confM = /\s+on\s+conflict\s*\(([^)]+)\)\s+do\s+(nothing|update\s+set\s+([\s\S]+))$/i.exec(noRet);
    const target = confM ? splitTop(confM[1], ',').map(colName) : null;
    const doNothing = Boolean(confM && confM[2].toLowerCase() === 'nothing');
    let setC = '';
    let whereC = '';
    if (confM && confM[3]) {
      const idx = findKw(confM[3].trim(), 'where');
      setC = idx >= 0 ? confM[3].trim().slice(0, idx).trim() : confM[3].trim();
      whereC = idx >= 0 ? confM[3].trim().slice(idx + 5).trim() : '';
    }
    const base = confM ? noRet.slice(0, confM.index).trim() : noRet;
    const hM = /^insert\s+into\s+"([^"]+)"\s*\(([^)]+)\)\s+values\s+([\s\S]+)$/i.exec(base);
    if (!hM) throw new Error(`Unsupported INSERT: ${sqlText}`);
    const table = hM[1];
    const cols = splitTop(hM[2], ',').map(colName);
    const tuples = splitTuples(hM[3].trim());
    const rows = this.rows(table);
    const out: Row[] = [];

    for (const tuple of tuples) {
      const exprs = splitTop(tuple, ',');
      const row: Row = {};
      for (let i = 0; i < cols.length; i++) {
        row[cols[i]] = evalInsVal(table, cols[i], exprs[i].trim(), params);
      }
      if (UUID_TABLES.has(table) && !row.id) row.id = randomUUID();
      if (table === 'projects') {
        if (!row.artifact_id) row.artifact_id = randomUUID();
        if (row.asset_name_allocations === undefined) row.asset_name_allocations = {};
        if (row.reviews === undefined) row.reviews = [];
        if (row.trashed === undefined) row.trashed = false;
        if (row.trashed_at === undefined) row.trashed_at = null;
      }
      if (table === 'workspace_blobs' && !row.gc_state) row.gc_state = 'active';
      if (target) {
        const existing = rows.find((r) => target.every((k) => r[k] === row[k]));
        if (existing) {
          if (doNothing) continue;
          if (whereC && !evalW(existing, whereC, params, (t) => this.rows(t))) continue;
          applySet(existing, setC, params);
          out.push(existing);
          continue;
        }
      }
      rows.push(row);
      out.push(row);
    }
    return { rows: retCols ? fmtRows(out, retCols, rowMode) : [] };
  }

  private update(sqlText: string, params: unknown[], rowMode?: string): { rows: unknown[] } {
    const retM = /\s+returning\s+([\s\S]+)$/i.exec(sqlText);
    const retCols = retM ? splitTop(retM[1], ',').map(colName) : null;
    const noRet = retM ? sqlText.slice(0, retM.index).trim() : sqlText;
    const m = /^update\s+"([^"]+)"\s+set\s+([\s\S]+)$/i.exec(noRet);
    if (!m) throw new Error(`Unsupported UPDATE: ${sqlText}`);
    const table = m[1];
    const body = m[2].trim();
    const wIdx = findKw(body, 'where');
    const setC = wIdx >= 0 ? body.slice(0, wIdx).trim() : body;
    const whereC = wIdx >= 0 ? body.slice(wIdx + 5).trim() : '';
    const matched = this.rows(table).filter((r) => (whereC ? evalW(r, whereC, params, (t) => this.rows(t)) : true));
    for (const r of matched) applySet(r, setC, params);
    return { rows: retCols ? fmtRows(matched, retCols, rowMode) : [] };
  }

  private del(sqlText: string, params: unknown[], rowMode?: string): { rows: unknown[] } {
    const retM = /\s+returning\s+([\s\S]+)$/i.exec(sqlText);
    const retCols = retM ? splitTop(retM[1], ',').map(colName) : null;
    const noRet = retM ? sqlText.slice(0, retM.index).trim() : sqlText;
    const m = /^delete\s+from\s+"([^"]+)"(?:\s+where\s+([\s\S]+))?$/i.exec(noRet);
    if (!m) throw new Error(`Unsupported DELETE: ${sqlText}`);
    const table = m[1];
    const whereC = m[2]?.trim() ?? '';
    const kept: Row[] = [];
    const removed: Row[] = [];
    for (const r of this.rows(table)) {
      if (!whereC || evalW(r, whereC, params, (t) => this.rows(t))) removed.push(r);
      else kept.push(r);
    }
    this.tables.set(table, kept);
    return { rows: retCols ? fmtRows(removed, retCols, rowMode) : [] };
  }
}

function evalInsVal(table: string, col: string, expr: string, params: unknown[]): unknown {
  if (/^default$/i.test(expr)) {
    if (col === 'id' && UUID_TABLES.has(table)) return randomUUID();
    if (col === 'artifact_id') return randomUUID();
    if (col.endsWith('_at') || col === 'started_at' || col === 'ended_at') return new Date().toISOString();
    if (col === 'expires_at') return new Date(Date.now() + 86_400_000).toISOString();
    if (['pinned', 'undone', 'trashed', 'remote_terminal', 'save_pending'].includes(col)) return false;
    if (['current_version_number', 'current_history_seq', 'progress'].includes(col)) return 0;
    if (['asset_name_allocations', 'input_payload', 'default_models'].includes(col)) return {};
    if (col === 'reviews') return [];
    if (col === 'gc_state') return 'active';
    if (col === 'state') return table === 'jobs' ? 'queued' : 'pending';
    if (col === 'mode') return 'motion';
    return null;
  }
  return evalSc(expr, params);
}
function applySet(row: Row, setC: string, params: unknown[]): void {
  for (const a of splitTop(setC, ',')) {
    const eq = a.indexOf('=');
    if (eq < 0) continue;
    const col = colName(a.slice(0, eq));
    const rhs = a.slice(eq + 1).trim();
    let m: RegExpExecArray | null;
    if ((m = /"ref_count"\s*\+\s*(\$\d+)/i.exec(rhs))) {
      row[col] = Number(row.ref_count ?? 0) + Number(evalSc(m[1], params));
    } else if (!/^CASE\b/i.test(rhs) && (m = /"ref_count"\s*-\s*(\$\d+)/i.exec(rhs))) {
      row[col] = Number(row.ref_count ?? 0) - Number(evalSc(m[1], params));
    } else if (/CASE\s+WHEN[\s\S]*?"ref_count"/i.test(rhs)) {
      row[col] = Number(row.ref_count ?? 0) === 0 ? new Date().toISOString() : null;
    } else if ((m = /COALESCE\([\s\S]*?"metadata"[\s\S]*?\)\s*\|\|\s*(\$\d+)::jsonb/i.exec(rhs))) {
      const inc = evalSc(m[1], params);
      row[col] = { ...((row[col] as Record<string, unknown>) ?? {}), ...((inc as Record<string, unknown>) ?? {}) };
    } else {
      row[col] = evalSc(rhs, params);
    }
  }
}

class InMemoryStorage implements StoragePort {
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();

  async putObject(key: string, body: Buffer | Uint8Array | Readable | string, contentType: string): Promise<void> {
    let buf: Buffer;
    if (Buffer.isBuffer(body)) {
      buf = Buffer.from(body);
    } else if (typeof body === 'string') {
      buf = Buffer.from(body, 'utf8');
    } else if (body instanceof Uint8Array) {
      buf = Buffer.from(body);
    } else {
      const chunks: Buffer[] = [];
      for await (const chunk of body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
      }
      buf = Buffer.concat(chunks);
    }
    this.objects.set(key, { body: buf, contentType });
  }

  async putBlobIfAbsent(key: string, body: Buffer, contentType: string): Promise<{ uploaded: boolean }> {
    if (this.objects.has(key)) return { uploaded: false };
    this.objects.set(key, { body: Buffer.from(body), contentType });
    return { uploaded: true };
  }

  async getObjectBuffer(key: string): Promise<Buffer> {
    const found = this.objects.get(key);
    if (!found) throw new Error(`NoSuchKey: ${key}`);
    return Buffer.from(found.body);
  }

  async getObjectStream(key: string): Promise<ObjectStreamResult> {
    const buf = await this.getObjectBuffer(key);
    return { stream: Readable.from([buf]), contentLength: buf.byteLength };
  }

  async headObject(key: string): Promise<HeadObjectResult | null> {
    const found = this.objects.get(key);
    if (!found) return null;
    const sha = createHash('sha256').update(found.body).digest('hex');
    return {
      contentLength: found.body.byteLength,
      contentType: found.contentType,
      etag: `"${sha}"`,
    };
  }

  async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async deletePrefix(prefix: string): Promise<number> {
    let count = 0;
    for (const key of [...this.objects.keys()]) {
      if (key.startsWith(prefix)) {
        this.objects.delete(key);
        count++;
      }
    }
    return count;
  }

  async presignPut(key: string, _opts: PresignPutOptions): Promise<string> {
    return `https://s3.local.test/${encodeURIComponent(key)}?sig=put`;
  }

  async presignGet(key: string, opts?: PresignGetOptions): Promise<string> {
    const query = opts?.responseContentType
      ? `&ct=${encodeURIComponent(opts.responseContentType)}`
      : '';
    return `https://s3.local.test/${encodeURIComponent(key)}?sig=get${query}`;
  }

  async ensureBucketAndCors(): Promise<void> {}
}

class InMemoryEventBus implements ApiEventBusPort {
  readonly published: Array<{ channel: string; payload: unknown }> = [];
  workersHealth: RenderWorkerHealth[] = [
    {
      workerId: 'render-worker-1',
      ffmpeg: true,
      ffprobe: true,
      chromium: true,
      concurrency: 2,
      activeJobs: 0,
      updatedAt: Date.now(),
    },
  ];
  healthy = true;
  private readonly channels = new Map<string, Set<(payload: unknown, ch: string) => void>>();

  async publish(channel: string, payload: unknown): Promise<number> {
    this.published.push({ channel, payload });
    const listeners = this.channels.get(channel);
    if (!listeners) return 0;
    for (const listener of listeners) listener(payload, channel);
    return listeners.size;
  }

  async subscribe(
    channel: string,
    listener: (payload: unknown, channel: string) => void,
  ): Promise<() => Promise<void>> {
    let bucket = this.channels.get(channel);
    if (!bucket) {
      bucket = new Set();
      this.channels.set(channel, bucket);
    }
    bucket.add(listener);
    return async () => {
      bucket?.delete(listener);
    };
  }

  async getRenderWorkersHealth(): Promise<RenderWorkerHealth[]> {
    return this.workersHealth;
  }

  async checkHealth(): Promise<boolean> {
    return this.healthy;
  }
}

function createFakeQueues(storage?: StoragePort): { queues: ApiQueuesPort; enqueued: Array<{ queue: string; payload: unknown }> } {
  const enqueued: Array<{ queue: string; payload: unknown }> = [];
  const reads = new Map<string, Record<string, unknown>>();
  const fakeQueue = {
    async getJob() {
      return null;
    },
  };
  const queues = {
    renderExport: fakeQueue as unknown as ApiQueuesPort['renderExport'],
    async enqueueMediaIngest(payload: unknown, data?: Record<string, unknown>, options?: { jobId?: string }) {
      enqueued.push({ queue: 'media-ingest', payload });
      const id = options?.jobId ?? randomUUID();
      if (payload === 'extract_asset_read' && data) reads.set(id, data);
      return { id } as never;
    },
    async enqueueMediaGenerate(_name: string, payload: unknown) {
      enqueued.push({ queue: 'media-generate', payload });
      return { id: randomUUID() } as never;
    },
    async enqueueRenderExport(payload: unknown) {
      enqueued.push({ queue: 'render-export', payload });
      return { id: randomUUID() } as never;
    },
    // Stands in for worker-media: stores one preview per queued asset read and returns its key.
    async waitForMediaIngestJob(job: { id: string }) {
      const read = reads.get(job.id);
      if (!read || !storage) return { previews: [] };
      const audio = read.start !== undefined;
      const mimeType = audio ? 'audio/wav' : 'image/png';
      const key = `workspaces/${read.workspaceId}/derived/fake/read-${job.id}.${audio ? 'wav' : 'png'}`;
      const bytes = Buffer.from(`preview-of-${read.versionId}`);
      await storage.putObject(key, bytes, mimeType);
      return { previews: [{ key, mimeType, bytes: bytes.byteLength, ...(audio ? { start: read.start, duration: read.duration } : { width: 1, height: 1 }) }] };
    },
    async removeFinishedMediaIngestJob() {},
  } as unknown as ApiQueuesPort;
  return { queues, enqueued };
}

function makeConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PRODUCT: 'openmotion',
    APP_PUBLIC_ORIGIN: 'https://motion.example.test',
    AUTH_MODE: 'dev',
    PAT_AUTH_ENABLED: 'true',
    DEV_PAT: 'om_pat_devlocal_123456789012345678901234',
    OIDC_ISSUER: 'https://idp.example.test',
    OIDC_CLIENT_ID: 'openmotion-cloud-client',
    OIDC_CLIENT_SECRET: 'ephemeral-test-client-secret',
    SESSION_SECRET: '0'.repeat(32),
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
    ...overrides,
  });
}

export function createApiFixture(overrides: {
  config?: Record<string, string | undefined>;
  deps?: Partial<CreateApiAppDeps>;
} = {}) {
  const config = makeConfig(overrides.config);
  const pgClient = new ApiTestPgClient();
  const db = drizzle({ client: pgClient as never, schema }) as unknown as Database;
  const storage = new InMemoryStorage();
  const eventBus = new InMemoryEventBus();
  const { queues, enqueued } = createFakeQueues(storage);
  const authStore = new InMemoryAuthStore();
  const authCache = new InMemoryAuthCache();
  const gateway = new MockModelGateway();
  const mcpSessionStore = new InMemoryMcpSessionStore();
  const library = new FakeLibraryFileStore();

  // Seed default workspace row in PG for services that query `workspaces` directly.
  pgClient.seed('workspaces', {
    id: config.DEV_WORKSPACE_ID,
    slug: 'dev-workspace',
    name: 'Local Dev Workspace',
    owner_user_id: config.DEV_USER_ID,
    active_project_id: null,
    default_models: {},
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });

  const welcomeCalls: string[] = [];
  let welcomeThrowNotFound = false;
  const fakeWelcomeBootstrap = {
    async ensureWelcomeProject(auth: AuthContext) {
      welcomeCalls.push(auth.workspaceId);
      if (welcomeThrowNotFound) {
        throw new CloudError('NOT_FOUND', 'Welcome template not synced', { status: 404, applied: false });
      }
      return { created: false, projectId: '00000000-0000-4000-8000-000000000099' };
    },
  } as unknown as WelcomeBootstrapService;

  const { app, services, cloudTracking } = createApiApp({
    config,
    db,
    storage,
    queues,
    eventBus,
    authStore,
    authCache,
    gateway,
    mcpSessionStore,
    welcomeBootstrap: fakeWelcomeBootstrap,
    logger: SILENT_LOGGER,
    runtimeRoot: REPO_ROOT,
    library,
    // This in-memory PostgreSQL fake does not model the `agent_turns` join behind the Motion soft lock.
    resolveActiveAgentTurn: async () => null,
    ...overrides.deps,
  });

  return {
    app,
    services,
    cloudTracking,
    library,
    db,
    queues,
    gateway,
    config,
    pgClient,
    storage,
    eventBus,
    enqueued,
    authStore,
    authCache,
    welcomeCalls,
    setWelcomeThrowNotFound(value: boolean) {
      welcomeThrowNotFound = value;
    },
  };
}

it('returns an uncacheable 413 for oversized user feedback without an unhandled API error', async () => {
  const lines: string[] = [];
  const logger = createLogger({ sink: (_, line) => lines.push(line) });
  const { app } = createApiFixture({ deps: { logger } });
  const response = await app.request('/motion-api/user-feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'x'.repeat(16 * 1024) }),
  });
  assert.equal(response.status, 413);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), { code: 'PAYLOAD_TOO_LARGE' });
  assert.ok(!lines.some(line => JSON.parse(line).msg === 'Unhandled API error'));
});

registerImageUploadCases(createApiFixture);
const gameProduct = 'opengame';
registerAccountApiCases(createApiFixture, SILENT_LOGGER, gameProduct);
registerVelaWorkbenchCases(createApiFixture, gameProduct);

describe('Cloud read ownership', () => {
  it('isolates project reads across OpenGame workspaces', async (t) => {
    const { app, authStore, config, eventBus, gateway, library, pgClient, services, storage } = createApiFixture({
      config: { AUTH_MODE: 'oidc', APP_PRODUCT: 'opengame' },
    });
    async function createOwner(label: string) {
      const userId = randomUUID();
      const workspaceId = randomUUID();
      const now = new Date().toISOString();
      authStore.seedWorkspace({
        userId,
        workspaceId,
        email: `${label}@example.test`,
        role: 'owner',
      });
      pgClient.seed('workspaces', {
        id: workspaceId,
        slug: `read-ownership-${label}`,
        name: `Workspace ${label}`,
        owner_user_id: userId,
        active_project_id: null,
        default_models: {},
        created_at: now,
        updated_at: now,
      });
      const auth: AuthContext = {
        authMode: 'oidc',
        authMethod: 'session_cookie',
        role: 'owner',
        userId,
        workspaceId,
        scopes: DEFAULT_PAT_SCOPES,
      };
      const pat = await createPat(authStore, auth, { name: 'Read ownership', scopes: ['projects:read', 'assets:read', 'mcp:tools'] });
      const videoPath = `clips/${label}.mp4`;
      const video = Buffer.from(`Video fixture ${label}`);
      const videoSha = createHash('sha256').update(video).digest('hex');
      const width = label === 'a' ? 320 : 640;
      const duration = label === 'a' ? 2 : 4;
      const missingImage = `missing-${label}.png`;
      const title = `Private workspace project ${label}`;
      const source = `<!doctype html><title>${title}</title>
<div data-composition-id="ownership-${label}" data-root="true" data-width="${width}" data-height="180" data-duration="${duration}">
  <img src="${missingImage}" alt="Fixture">
</div>`;
      const frame = sharp({ create: { width: 160, height: 90, channels: 3, background: label === 'a' ? '#234' : '#456' } });
      const jpeg = await frame.clone().jpeg().toBuffer();
      const png = await frame.clone().png().toBuffer();
      const webp = await frame.webp().toBuffer();
      const imagePath = `images/${label}.jpg`;
      const imageSha = createHash('sha256').update(jpeg).digest('hex');
      const peaks = { peaks: label === 'a' ? [0.25] : [0.75] };
      const project = await services.workspace.createProject(auth, {
        title,
        initialFiles: [
          { path: 'index.html', content: source },
          { path: videoPath, data: video, mimeType: 'video/mp4', metadata: { width, height: 180, hasAudio: true } },
          { path: imagePath, data: jpeg, mimeType: 'image/jpeg' },
        ],
      });
      await storage.putObject(derivedAssetKey(workspaceId, videoSha, 'waveform-peaks.json'), Buffer.from(JSON.stringify(peaks)), 'application/json');
      await storage.putObject(derivedAssetKey(workspaceId, videoSha, 'sprite-manifest.json'), Buffer.from(JSON.stringify({ sheets: [{ index: 0 }] })), 'application/json');
      await storage.putObject(derivedAssetKey(workspaceId, videoSha, 'sprite-0.webp'), webp, 'image/webp');
      await storage.putObject(thumbnailKey(workspaceId, imageSha, 'w320'), jpeg, 'image/jpeg');
      const thumbnailCacheKey = createHash('sha256').update(JSON.stringify({
        revision: project.revision, compositionPath: 'index.html', timeSec: 0, width: 320, height: 180,
      })).digest('hex').slice(0, 32);
      await storage.putObject(compThumbnailKey(workspaceId, project.projectId, thumbnailCacheKey), png, 'image/png');
      const message = `Conversation ${label}`;
      const review = `Review ${label}`;
      await services.workspace.appendMessage(auth, project.sessionId, { content: message });
      await services.workspace.recordReview(auth, project.projectId, { text: review });

      const jobId = randomUUID();
      const renderName = `render-${label}.mp4`;
      const renderKey = exportKey(workspaceId, jobId, renderName);
      await storage.putObject(renderKey, video, 'video/mp4');
      pgClient.seed('jobs', {
        id: jobId,
        workspace_id: workspaceId,
        project_id: project.projectId,
        kind: 'export_render',
        state: 'completed',
        version_id: project.versionId,
        progress: 100,
        input_payload: { outputName: renderName },
        result_json: { s3Key: renderKey, outputName: renderName, bytes: video.length, sha256: videoSha, mimeType: 'video/mp4' },
        deleted_at: null,
        created_at: now,
        updated_at: now,
      });
      const mediaJobId = randomUUID();
      pgClient.seed('jobs', {
        id: mediaJobId,
        workspace_id: workspaceId,
        project_id: project.projectId,
        kind: 'media_generate',
        state: 'completed',
        progress: 100,
        created_at: now,
        updated_at: now,
      });
      const assetId = randomUUID();
      const versionId = randomUUID();
      const assetName = `Ownership image ${label}`;
      const image = Buffer.from(`fixture bytes for ${assetName}`);
      const sha256 = createHash('sha256').update(image).digest('hex');
      const shelf = library.seed(`library-${label}`, 'image.png', image, 'image/png');
      pgClient.seed('assets', {
        id: assetId, workspace_id: workspaceId, name: assetName, modality: 'image', current_version_id: versionId,
        trashed: false, created_at: now, updated_at: now,
      });
      pgClient.seed('asset_versions', {
        id: versionId, workspace_id: workspaceId, asset_id: assetId, source: 'upload',
        filename: 'image.png', mime_type: 'image/png', sha256, size_bytes: image.length, created_at: now,
        shelf_project_id: shelf.projectId, shelf_path: shelf.path, shelf_revision: shelf.revision, shelf_etag: shelf.etag,
      });
      const headers = { Authorization: `Bearer ${pat.token}` };
      const get = (pathname: string, method = 'GET') => app.request(new URL(pathname, config.APP_PUBLIC_ORIGIN), { headers, method });
      const call = await connectMcp(app, headers);
      return {
        auth, tokenId: pat.id, project, message, review, source, jobId, mediaJobId,
        assetId, versionId, assetName, image, videoPath, imagePath, width, duration, missingImage, peaks, jpeg, png, webp, renderName, renderKey, get, call,
      };
    }

    const a = await createOwner('a');
    const b = await createOwner('b');

    await t.test('community follows and feed preferences are isolated by viewer under both API prefixes', async (t) => {
      const previous = process.env.APP_FEEDS_OFFLINE;
      process.env.APP_FEEDS_OFFLINE = '1';
      t.after(() => {
        if (previous === undefined) delete process.env.APP_FEEDS_OFFLINE;
        else process.env.APP_FEEDS_OFFLINE = previous;
      });
      const [first, second] = JSON.parse(readFileSync(new URL('../../shared/game-community-feed.json', import.meta.url), 'utf8')) as Array<{ id: string }>;
      const viewers = [
        { owner: a, post: first.id, reaction: 'fire', follows: { communities: ['steam'], topics: ['strategy'] } },
        { owner: b, post: second.id, reaction: 'love', follows: { communities: ['itch'], topics: ['puzzle'] } },
      ];
      for (const { owner, follows, post, reaction } of viewers) {
        pgClient.seed('community_follows', { user_id: owner.auth.userId, follows });
        for (const mark of ['like', reaction]) pgClient.seed('community_marks', { user_id: owner.auth.userId, item_id: post, mark });
      }
      for (const prefix of ['/motion-api/games', '/cloud-api/games']) {
        for (const { owner, follows, post, reaction } of viewers) {
          const own = await owner.get(`${prefix}/community-follows`);
          assert.equal(own.status, 200, prefix);
          assert.deepEqual(await own.json(), follows);
          const feed = await owner.get(`${prefix}/community-feed`);
          assert.equal(feed.status, 200, prefix);
          assert.deepEqual((await feed.json()).viewer, { follows, liked: [post], reactions: { [post]: [reaction] } });
        }
        const guest = await app.request(`${prefix}/community-follows`);
        assert.equal(guest.status, 200, prefix);
        assert.deepEqual(await guest.json(), { communities: [], topics: [] });
      }
    });

    await t.test('identity, workspaces, tokens, and connected apps belong to the caller', async () => {
      for (const owner of [a, b]) {
        const { userId, workspaceId } = owner.auth;
        await authStore.createOAuthClient({
          clientId: userId, clientName: `Client ${userId}`, clientSecretHash: null,
          redirectUris: ['http://localhost/callback'], grantTypes: ['authorization_code'], tokenEndpointAuthMethod: 'none',
        });
        await authStore.createOAuthToken({
          clientId: userId, userId, workspaceId, accessTokenHash: createHash('sha256').update(userId).digest('hex'),
          refreshTokenHash: null, scope: 'projects:read', resource: `${config.APP_PUBLIC_ORIGIN}/mcp`,
          accessExpiresAt: new Date(Date.now() + 60_000), refreshExpiresAt: null,
        });
        await authStore.grantProjectAccess({ projectId: owner.project.projectId, clientId: userId, userId, workspaceId });
      }
      for (const owner of [a, b]) {
        for (const pathname of ['/auth/me', '/motion-api/account/workspaces', '/motion-api/account/summary']) {
          const response = await owner.get(pathname);
          assert.equal(response.status, 200, pathname);
          const body = await response.json();
          assert.deepEqual(body.workspaces.map((workspace: { id: string }) => workspace.id), [owner.auth.workspaceId]);
          if (body.user) assert.equal(body.user.id, owner.auth.userId);
        }
        const tokens = await owner.get('/motion-api/tokens');
        assert.equal(tokens.status, 200);
        assert.deepEqual((await tokens.json()).tokens.map((token: { id: string }) => token.id), [owner.tokenId]);
        const connections = await owner.get('/motion-api/connections');
        assert.equal(connections.status, 200);
        assert.deepEqual((await connections.json()).connections.map((connection: { clientId: string }) => connection.clientId), [owner.auth.userId]);
        const grants = await owner.get(`/motion-api/projects/${owner.project.projectId}/grants`);
        assert.equal(grants.status, 200);
        const payload = await grants.json();
        assert.deepEqual(payload.grants.map((grant: { clientId: string }) => grant.clientId), [owner.auth.userId]);
        assert.deepEqual(payload.availableConnections.map((connection: { clientId: string }) => connection.clientId), [owner.auth.userId]);
        for (const prefix of ['/api', '/motion-api']) {
          const integration = await owner.get(`${prefix}/integration`);
          assert.equal(integration.status, 200);
          assert.equal((await integration.json()).workspaceId, owner.auth.workspaceId);
        }
      }
    });

    await t.test('model catalogs, workspace defaults, and MCP media actions use the current workspace', async (t) => {
      const model = (await gateway.listMediaModels({ workspaceId: a.auth.workspaceId })).find(model => model.modality === 'image');
      assert.ok(model);
      const modelId = (workspaceId: string) => `opendesign:ownership-${workspaceId}`;
      t.mock.method(gateway, 'listMediaModels', async ({ workspaceId }: { workspaceId: string }) => [
        { ...model, id: modelId(workspaceId), modelId: modelId(workspaceId) },
      ]);
      for (const owner of [a, b]) {
        const expected = modelId(owner.auth.workspaceId);
        await authStore.updateWorkspaceDefaultModels(owner.auth.workspaceId, { image: expected });
        for (const pathname of ['/motion-api/models', '/motion-api/models/catalog', '/motion-api/models/defaults']) {
          const response = await owner.get(pathname);
          assert.equal(response.status, 200, pathname);
          const body = await response.json();
          assert.deepEqual(body.defaults, { image: expected });
          if (body.models) assert.deepEqual(body.models.map((item: { id: string }) => item.id), [expected]);
        }
        const status = await owner.get('/motion-api/models/status');
        assert.equal(status.status, 200);
        assert.deepEqual((await status.json()).routes, { image: expected });
        const inspect = await owner.call('openmotion_media_use', { action: 'inspect' });
        assert.equal(inspect.isError, undefined);
        assert.deepEqual(inspect.structuredContent.routes, { image: expected });
        const models = await owner.call('openmotion_media_use', { action: 'models' });
        assert.equal(models.isError, undefined);
        assert.deepEqual(models.structuredContent.models.map((item: { id: string }) => item.id), [expected]);
        const reference = await owner.call('openmotion_media_use', { action: 'reference', provider: 'opendesign' });
        const guide = await owner.get('/motion-api/models/providers/opendesign/reference');
        assert.equal(guide.status, 200);
        assert.equal(reference.isError, undefined);
        assert.equal(reference.structuredContent.content, (await guide.json()).content);
      }
    });

    await t.test('GET project and session catalogs return only the current workspace data', async () => {
      for (const [owner, other] of [[a, b], [b, a]]) {
        const response = await owner.get('/motion-api/projects');
        assert.equal(response.status, 200);
        const catalog = await response.json();
        assert.equal(catalog.activeId, owner.project.projectId);
        assert.equal(catalog.activeSessionId, owner.project.sessionId);
        assert.deepEqual(catalog.projects.map((project: { id: string }) => project.id), [owner.project.projectId]);
        assert.deepEqual(catalog.sessions.map((session: { id: string }) => session.id), [owner.project.sessionId]);
        assert.ok(!JSON.stringify(catalog).includes(other.project.projectId));
        const studio = await owner.get('/api/projects');
        assert.equal(studio.status, 200);
        assert.deepEqual((await studio.json()).projects.map((project: { id: string }) => project.id), [owner.project.projectId]);

        const sessions = await owner.get('/motion-api/sessions');
        assert.equal(sessions.status, 200);
        assert.deepEqual((await sessions.json()).sessions.map((session: { id: string }) => session.id), [owner.project.sessionId]);
      }
    });

    await t.test('GET project, conversation, session and versions reject IDs from another workspace', async () => {
      const project = `/motion-api/projects/${b.project.projectId}`;
      const session = `/motion-api/sessions/${b.project.sessionId}`;
      const studio = `/api/projects/${b.project.projectId}`;
      const reads = [
        [project, b.review],
        [`${project}/conversation`, b.message],
        [`${project}/asset-names`, 'assetNames'],
        [`${project}/versions`, b.project.versionId],
        [`${project}/work-rounds`, 'workRounds'],
        [`${project}/grants`, 'availableConnections'],
        [`/motion-api/project?projectId=${b.project.projectId}`, b.project.title],
        [`/motion-api/project/status?projectId=${b.project.projectId}`, b.project.title],
        [session, b.message],
        [`${session}/messages`, b.message],
        [studio, 'index.html'],
        [`${studio}/files`, b.project.revision],
        [`${studio}/files/index.html`, b.project.title],
        [`${studio}/file-source?path=index.html`, b.project.title],
        [`${studio}/history`, b.project.versionId],
        [`${studio}/signature`, b.project.revision],
        [`${studio}/media/metadata?path=index.html`, 'index.html'],
        [`${studio}/renders`, b.jobId],
        [`/motion-api/exports/${b.jobId}`, b.jobId],
        [`/motion-api/models/jobs/${b.mediaJobId}`, 'completed'],
      ];
      for (const [pathname, ownedValue] of reads) {
        const own = await b.get(pathname);
        assert.equal(own.status, 200, pathname);
        assert.ok((await own.text()).includes(ownedValue), pathname);
        const foreign = await a.get(pathname);
        assert.equal(foreign.status, 404, pathname);
        assert.ok(!(await foreign.text()).includes(ownedValue), pathname);
      }
    });

    await t.test('GET project history rejects a version and blob belonging to another project', async () => {
      for (const [owner, other] of [[a, b], [b, a]]) {
        const history = `/api/projects/${owner.project.projectId}/history`;
        const peek = await owner.get(`${history}/peek/${owner.project.versionId}?path=index.html`);
        assert.equal(peek.status, 200);
        const snapshot = await peek.json();
        assert.equal(snapshot.file.content, owner.source);
        const blob = await owner.get(`${history}/blob/${snapshot.file.sha256}`);
        assert.equal(blob.status, 200);
        assert.equal(await blob.text(), owner.source);

        const otherHistory = `/api/projects/${other.project.projectId}/history`;
        assert.equal((await other.get(`${otherHistory}/peek/${owner.project.versionId}`)).status, 404);
        assert.equal((await other.get(`${otherHistory}/blob/${snapshot.file.sha256}`)).status, 404);

        const queryPeek = `/peek?point=${owner.project.versionId}&path=index.html`;
        const queryBlob = `/blob?hash=${snapshot.file.sha256}`;
        const ownPeek = await owner.get(history + queryPeek);
        assert.equal(ownPeek.status, 200);
        assert.equal((await ownPeek.json()).file.content, owner.source);
        const ownBlob = await owner.get(history + queryBlob);
        assert.equal(ownBlob.status, 200);
        assert.equal(await ownBlob.text(), owner.source);
        for (const suffix of [queryPeek, queryBlob]) {
          assert.equal((await other.get(history + suffix)).status, 404, suffix);
          assert.equal((await other.get(otherHistory + suffix)).status, 404, suffix);
        }
      }
    });

    await t.test('history blob aliases require an authorized version reference to a text checkpoint', async () => {
      const body = Buffer.from('Archived text checkpoint for project B');
      const checkpoint = createHash('sha256').update(body).digest('hex');
      const patch = createHash('sha256').update('Patch revision for project B').digest('hex');
      const { workspaceId } = b.auth;
      const sibling = await services.workspace.createProject(b.auth, { title: 'Unrelated project in workspace B', selectActive: false });
      pgClient.seed('project_text_revisions', {
        id: patch, workspace_id: workspaceId, project_id: b.project.projectId, checkpoint_sha: checkpoint,
      });
      pgClient.seed('project_version_files', {
        workspace_id: workspaceId, project_id: b.project.projectId, version_id: b.project.versionId,
        path: 'archived.txt', blob_scope: 'patch', sha256: patch, mime_type: 'text/plain', size_bytes: body.byteLength,
      });
      await storage.putObject(workspaceBlobKey(workspaceId, checkpoint), body, 'text/plain');
      const checkpoints = Object.assign(storage, {
        async ensureTextCheckpoint() { return assert.fail('The checkpoint is already materialized'); },
      });
      try {
        for (const suffix of [`/blob/${checkpoint}`, `/blob?hash=${checkpoint}`]) {
          const reference = `/api/projects/${b.project.projectId}/history${suffix}`;
          const own = await b.get(reference);
          assert.equal(own.status, 200, suffix);
          assert.deepEqual(Buffer.from(await own.arrayBuffer()), body);
          assert.equal((await a.get(reference)).status, 404, suffix);
          const indirect = `/api/projects/${a.project.projectId}/history${suffix}`;
          assert.equal((await a.get(indirect)).status, 404, suffix);
          assert.equal((await b.get(`/api/projects/${sibling.projectId}/history${suffix}`)).status, 404, suffix);
        }
      } finally {
        Reflect.deleteProperty(checkpoints, 'ensureTextCheckpoint');
      }
    });

    await t.test('work round details bind the round to the caller’s project', async () => {
      const round = await services.workRounds.create(b.auth, { projectId: b.project.projectId, mode: 'modify' });
      const url = (projectId: string) => `/motion-api/projects/${projectId}/work-rounds`;
      const pathname = `${url(b.project.projectId)}/${round.id}`;
      const own = await b.get(pathname);
      assert.equal(own.status, 200);
      assert.equal((await own.json()).id, round.id);
      assert.equal((await a.get(pathname)).status, 404);
      assert.equal((await a.get(`${url(a.project.projectId)}/${round.id}`)).status, 404);
      const ownList = await b.get(url(b.project.projectId));
      assert.equal(ownList.status, 200);
      assert.deepEqual((await ownList.json()).workRounds.map((item: { id: string }) => item.id), [round.id]);
      const otherList = await a.get(url(a.project.projectId));
      assert.equal(otherList.status, 200);
      assert.deepEqual((await otherList.json()).workRounds, []);
    });

    await t.test('empty and multi-project sessions stay inside the owning workspace', async () => {
      const empty = await services.workspace.createSession(b.auth, { title: 'Empty session B' });
      const second = await services.workspace.createProject(b.auth, {
        title: 'Second project in session B', sessionId: b.project.sessionId, selectActive: false,
      });
      const sessions = '/motion-api/sessions';
      for (const [sessionId, artifacts] of [[empty.id, []], [b.project.sessionId, [b.project.projectId, second.projectId]]] as const) {
        const owned = await b.get(`${sessions}/${sessionId}`);
        assert.equal(owned.status, 200);
        assert.deepEqual((await owned.json()).artifacts.map((artifact: { projectId: string }) => artifact.projectId).sort(), [...artifacts].sort());
        assert.equal((await a.get(`${sessions}/${sessionId}`)).status, 404);
        assert.equal((await a.get(`${sessions}/${sessionId}/messages`)).status, 404);
      }
      const list = await a.get(sessions);
      assert.equal(list.status, 200);
      assert.deepEqual((await list.json()).sessions.map((session: { id: string }) => session.id), [a.project.sessionId]);
    });

    await t.test('Studio inspection and filmstrip reads are scoped to the project', async (t) => {
      const studio = `/api/projects/${b.project.projectId}`;
      const sourceHash = createHash('sha256').update(b.source).digest('hex');
      for (const [suffix, marker] of [
        ['/lint', sourceHash], ['/lint?view=findings', b.missingImage], ['/info', `"width":${b.width}`],
        ['/timeline', `"duration":${b.duration}`], ['/gsap-animations', sourceHash], ['/gsap-animations/index.html', sourceHash],
      ]) {
        await t.test(suffix, async () => {
          const own = await b.get(studio + suffix);
          assert.equal(own.status, 200);
          assert.match(own.headers.get('content-type') ?? '', /^application\/json/);
          assert.ok((await own.text()).includes(marker), suffix);
          assert.equal((await a.get(studio + suffix)).status, 404);
        });
      }
      const cachedFilmstrip = await b.get(`${studio}/composition-filmstrip`);
      assert.equal(cachedFilmstrip.status, 204);
      const renderKey = cachedFilmstrip.headers.get(FILMSTRIP_HEADER_RENDER_KEY);
      assert.ok(renderKey);
      const filmstrip = embedFilmstripComment(b.jpeg, { version: 1, frameCount: 1, frameWidth: 160, frameHeight: 90, aspect: 16 / 9 });
      assert.ok(filmstrip);
      await storage.putObject(projectCompFilmstripKey(b.auth.workspaceId, b.project.projectId, renderKey), filmstrip, 'image/jpeg');
      for (const suffix of ['/composition-filmstrip', '/composition-filmstrip/index.html']) {
        const own = await b.get(studio + suffix);
        assert.equal(own.status, 200, suffix);
        assert.equal(own.headers.get(FILMSTRIP_HEADER_SHA256), sourceHash);
        assert.deepEqual(Buffer.from(await own.arrayBuffer()), filmstrip);
        const foreign = await a.get(studio + suffix);
        assert.equal(foreign.status, 404, suffix);
        assert.equal(foreign.headers.get(FILMSTRIP_HEADER_SHA256), null);
      }
    });

    await t.test('GSAP capabilities and cloud runtime settings contain only deployment data', async () => {
      const capabilities = `/api/projects/${b.project.projectId}/gsap-mutation-capabilities`;
      for (const owner of [a, b]) {
        const own = await owner.get(capabilities);
        assert.equal(own.status, 200);
        assert.deepEqual(await own.json(), { atomicOwnershipPairs: true });
      }
      for (const pathname of ['/motion-api/runtime', '/motion-api/tracking/preferences']) {
        const [first, second] = await Promise.all([a.get(pathname), b.get(pathname)]);
        assert.equal(first.status, 200, pathname);
        assert.equal(second.status, 200, pathname);
        const payload = await first.json();
        assert.deepEqual(await second.json(), payload);
        if (pathname.endsWith('/runtime')) {
          assert.deepEqual(payload, { ready: true, managed: false, mode: 'cloud-container', capabilities: { media: true, export: true } });
        } else {
          assert.deepEqual(Object.keys(payload).sort(), ['enabled', 'locked', 'preference', 'reason']);
          assert.equal(payload.locked, true);
        }
      }
    });

    await t.test('Studio reads authorize media paths before returning cached derivatives', async (t) => {
      const studio = (owner: typeof a) => `/api/projects/${owner.project.projectId}`;
      const file = b.videoPath;
      for (const [suffix, select, value] of [
        [`/media/metadata?path=${file}`, (body: { width: number }) => body.width, b.width],
        [`/waveform/${file}`, (body: typeof b.peaks) => body.peaks, b.peaks.peaks],
        [`/peaks/${file}`, (body: typeof b.peaks) => body.peaks, b.peaks.peaks],
        [`/sprite/${file}`, (body: { sheets: Array<{ url: string }> }) => body.sheets[0].url, `${studio(b)}/sprite-sheet/0/${file}`],
      ] as const) {
        await t.test(suffix, async () => {
          const own = await b.get(studio(b) + suffix);
          assert.equal(own.status, 200);
          assert.deepEqual(select(await own.json()), value);
          assert.equal((await a.get(studio(b) + suffix)).status, 404);
          assert.equal((await a.get(studio(a) + suffix)).status, 404);
        });
      }
      for (const [suffix, bytes, projectFile] of [
        [`/sprite-sheet/0/${file}`, b.webp, true],
        [`/image-thumbnail/${b.imagePath}?cached=1`, b.jpeg, true],
        ['/thumbnail?cached=1', b.png, false],
        ['/thumbnail/index.html?cached=1', b.png, false],
      ] as const) {
        await t.test(suffix, async () => {
          const own = await b.get(studio(b) + suffix);
          assert.equal(own.status, 302);
          assert.ok(own.headers.get('location')?.includes(b.auth.workspaceId));
          const head = await b.get(studio(b) + suffix, 'HEAD');
          assert.equal(head.status, 200);
          assert.equal(head.headers.get('content-length'), String(bytes.byteLength));
          for (const method of ['GET', 'HEAD']) {
            const foreign = await a.get(studio(b) + suffix, method);
            assert.equal(foreign.status, 404);
            assert.equal(foreign.headers.get('location'), null);
            if (projectFile) assert.equal((await a.get(studio(a) + suffix, method)).status, 404);
          }
        });
      }
    });

    await t.test('asset reads isolate search, metadata, and version bytes across workspaces', async () => {
      const base = '/motion-api/assets';
      for (const [owner, other] of [[a, b], [b, a]]) {
        const list = await owner.get(`${base}?query=Ownership%20image`);
        assert.equal(list.status, 200);
        assert.deepEqual((await list.json()).assets.map((asset: { id: string }) => asset.id), [owner.assetId]);
        const owned = await owner.get(`${base}/${owner.assetId}?versionId=${owner.versionId}`);
        assert.equal(owned.status, 200);
        assert.equal((await owned.json()).version.id, owner.versionId);
        assert.equal((await other.get(`${base}/${owner.assetId}`)).status, 404);
        assert.equal((await other.get(`${base}/${other.assetId}?versionId=${owner.versionId}`)).status, 404);

        for (const action of ['file', 'thumbnail']) {
          const pathname = `${base}/${owner.assetId}/versions/${owner.versionId}/${action}`;
          const file = await owner.get(pathname);
          assert.equal(file.status, 200, action);
          assert.deepEqual(Buffer.from(await file.arrayBuffer()), owner.image);
          for (const method of ['GET', 'HEAD']) {
            assert.equal((await other.get(pathname, method)).status, 404, action);
            const mismatched = `${base}/${other.assetId}/versions/${owner.versionId}/${action}`;
            assert.equal((await other.get(mismatched, method)).status, 404, action);
          }
        }
      }
    });

    await t.test('external MCP asset and media job reads stay within the current workspace', async () => {
      const call = (owner: typeof a, args: Record<string, unknown>) => owner.call('openmotion_assets_use', args);
      const jobs = await call(a, { action: 'jobs' });
      assert.equal(jobs.isError, undefined);
      assert.deepEqual(jobs.structuredContent.jobs.map((job: { id: string }) => job.id), [a.mediaJobId]);
      for (const args of [
        { action: 'status', jobId: b.mediaJobId },
        { action: 'get', assetId: b.assetId, versionId: b.versionId },
        { action: 'read', assetId: b.assetId, versionId: b.versionId },
      ]) {
        const own = await call(b, args);
        assert.equal(own.isError, undefined, args.action);
        const foreign = await call(a, args);
        assert.equal(foreign.isError, true, args.action);
        assert.ok(!JSON.stringify(foreign).includes(b.assetName));
      }
      for (const action of ['get', 'read']) {
        const result = await call(a, { action, assetId: a.assetId, versionId: b.versionId });
        assert.equal(result.isError, true, action);
        assert.equal(result.structuredContent.error.code, 'ASSET_VERSION_UNAVAILABLE');
      }
    });

    for (const pathname of ['/motion-api/models/jobs', '/motion-api/generations']) {
      await t.test(`GET ${pathname} rejects a project in another workspace`, async () => {
        const foreignProject = `${pathname}?projectId=${b.project.projectId}`;
        const own = await b.get(foreignProject);
        assert.equal(own.status, 200);
        assert.deepEqual((await own.json()).jobs.map((job: { id: string }) => job.id), [b.mediaJobId]);
        const listed = await a.get(pathname);
        assert.equal(listed.status, 200);
        assert.deepEqual((await listed.json()).jobs.map((job: { id: string }) => job.id), [a.mediaJobId]);
        assert.equal((await a.get(foreignProject)).status, 404);
        assert.equal((await a.get(`${pathname}?projectId=${randomUUID()}`)).status, 404);
      });
    }

    for (const suffix of ['exports', 'renders']) {
      await t.test(`GET project ${suffix} rejects a project in another workspace`, async () => {
        const pathname = `/motion-api/projects/${b.project.projectId}/${suffix}`;
        const own = await b.get(pathname);
        assert.equal(own.status, 200);
        assert.ok((await own.text()).includes(b.jobId));
        assert.equal((await a.get(pathname)).status, 404);
        assert.equal((await a.get(`/motion-api/projects/${randomUUID()}/${suffix}`)).status, 404);
      });
    }

    await t.test('authorized projects with no media jobs or exports still return empty lists', async () => {
      const project = await services.workspace.createProject(b.auth, {
        title: 'Project without jobs',
        selectActive: false,
      });
      for (const pathname of ['/motion-api/models/jobs', '/motion-api/generations']) {
        const result = await b.get(`${pathname}?projectId=${project.projectId}`);
        assert.equal(result.status, 200, pathname);
        const body = await result.json();
        assert.deepEqual(body.jobs, [], pathname);
        assert.equal(body.total, 0, pathname);
      }
      for (const suffix of ['exports', 'renders']) {
        const result = await b.get(`/motion-api/projects/${project.projectId}/${suffix}`);
        assert.equal(result.status, 200, suffix);
        assert.deepEqual(await result.json(), { exports: [], renders: [] }, suffix);
      }
    });

    await t.test('GET /api/render/:jobId/progress rejects a job in another workspace', async () => {
      const pathname = `/api/render/${b.jobId}/progress`;
      const own = await b.get(pathname);
      assert.equal(own.status, 200);
      assert.match(own.headers.get('content-type') ?? '', /^text\/event-stream/);
      assert.ok((await own.text()).includes(b.jobId));

      const inaccessibleProject = await a.get(`/motion-api/projects/${b.project.projectId}`);
      assert.equal(inaccessibleProject.status, 404);
      const foreign = await a.get(pathname);
      await foreign.body?.cancel();
      assert.equal(foreign.status, 404);
    });

    await t.test('render downloads and progress streams authorize the project or job', async () => {
      async function checkStream(pathname: string) {
        for (const method of ['GET', 'HEAD']) {
          const own = await b.get(pathname, method);
          assert.equal(own.status, 200, pathname);
          assert.match(own.headers.get('content-disposition') ?? '', /^attachment;/, pathname);
          assert.equal(own.headers.get('location'), null, pathname);
          if (method === 'GET') assert.ok((await own.arrayBuffer()).byteLength > 0, pathname);
          const foreign = await a.get(pathname, method);
          assert.equal(foreign.status, 404, pathname);
          assert.equal(foreign.headers.get('location'), null, pathname);
        }
      }
      for (const route of ['/api/render', '/motion-api/render', '/motion-api/exports']) {
        await checkStream(`${route}/${b.jobId}/download?delivery=stream`);
        for (const action of ['view', 'download']) {
          const pathname = `${route}/${b.jobId}/${action}`;
          const own = await b.get(pathname);
          assert.equal(own.status, 302, pathname);
          const location = own.headers.get('location');
          assert.ok(location, pathname);
          assert.equal(decodeURIComponent(new URL(location).pathname), `/${b.renderKey}`, pathname);
          assert.equal((await b.get(pathname, 'HEAD')).status, 200, pathname);
          for (const method of ['GET', 'HEAD']) {
            const foreign = await a.get(pathname, method);
            assert.equal(foreign.status, 404, pathname);
            assert.equal(foreign.headers.get('location'), null, pathname);
          }
        }
      }
      for (const prefix of ['/api', '/motion-api']) {
        const renderFile = `/renders/file/${b.renderName}`;
        const pathname = `${prefix}/projects/${b.project.projectId}${renderFile}`;
        assert.equal((await b.get(`${pathname}?download=1`)).status, 302, pathname);
        await checkStream(`${pathname}?download=1&delivery=stream`);
        assert.equal((await b.get(pathname)).status, 302, pathname);
        assert.equal((await a.get(pathname)).status, 404, pathname);
        const mismatched = await a.get(`${prefix}/projects/${a.project.projectId}${renderFile}`);
        assert.equal(mismatched.status, 404, pathname);
        assert.equal(mismatched.headers.get('location'), null);
      }
      for (const [pathname, jobId] of [
        [`/motion-api/render/${b.jobId}/progress`, b.jobId],
        [`/motion-api/exports/${b.jobId}/progress`, b.jobId],
        [`/api/media-jobs/${b.mediaJobId}/progress`, b.mediaJobId],
      ]) {
        const own = await b.get(pathname);
        assert.equal(own.status, 200, pathname);
        assert.ok((await own.text()).includes(jobId), pathname);
        const foreign = await a.get(pathname);
        await foreign.body?.cancel();
        assert.equal(foreign.status, 404, pathname);
      }
    });

    await t.test('events authorize the project before sending its opening revision', async () => {
      const pathname = `/api/events?projectId=${b.project.projectId}&openingHead=1`;
      const own = await b.get(pathname);
      assert.equal(own.status, 200);
      const reader = own.body!.getReader();
      try {
        const first = new TextDecoder().decode((await reader.read()).value);
        assert.match(first, /event: connected/);
        assert.ok(first.includes(b.project.revision));
      } finally {
        await reader.cancel();
      }
      const foreign = await a.get(pathname);
      await foreign.body?.cancel();
      assert.equal(foreign.status, 404);
    });

    const fixture = { app, authStore, config };
    const request = projectSessionRequest(fixture);
    const writeSelection = async (owner: typeof a, method: string, pathname: string, elementIds: string[]) => {
      const session = await createBrowserSession(authStore, owner.auth);
      return request(session, pathname, method, elementIds);
    };

    await verifyProjectSessionSwitch(t, fixture, createOwner);

    await t.test('GET /api/projects/:id/selection rejects a project in another workspace', async () => {
      const pathname = `/api/projects/${b.project.projectId}/selection`;
      const empty = await b.get(pathname);
      assert.equal(empty.status, 200);
      assert.deepEqual((await empty.json()).elementIds, []);

      assert.equal((await writeSelection(b, 'PUT', pathname, ['selection-b'])).status, 200);

      const own = await b.get(pathname);
      assert.equal(own.status, 200);
      assert.deepEqual((await own.json()).elementIds, ['selection-b']);

      const inaccessibleProject = await a.get(`/motion-api/projects/${b.project.projectId}`);
      assert.equal(inaccessibleProject.status, 404);
      const foreign = await a.get(pathname);
      const payload = await foreign.json();
      assert.equal(foreign.status, 404, JSON.stringify({
        elementIds: payload.elementIds,
        selection: payload.selection,
      }));
      assert.equal(payload.code, 'PROJECT_NOT_FOUND');
      assert.equal((await a.get(`/api/projects/${randomUUID()}/selection`)).status, 404);
    });

    await t.test('PUT and POST /api/projects/:id/selection reject a project in another workspace', async (t) => {
      const pathname = `/api/projects/${b.project.projectId}/selection`;
      const published: string[] = [];
      const publish = eventBus.publish.bind(eventBus);
      t.mock.method(eventBus, 'publish', async (channel: string, payload: unknown) => {
        published.push(channel);
        return publish(channel, payload);
      });

      assert.equal((await writeSelection(b, 'PUT', pathname, ['owner-selection'])).status, 200);
      assert.deepEqual(published, [selectionChannel(b.auth.workspaceId, b.project.projectId)]);
      published.length = 0;

      for (const method of ['PUT', 'POST']) {
        const foreign = await writeSelection(a, method, pathname, [`foreign-${method}`]);
        const payload = await foreign.json();
        assert.equal(foreign.status, 404, method);
        assert.equal(payload.code, 'PROJECT_NOT_FOUND', method);
        assert.equal(payload.ok, undefined, method);
        assert.deepEqual(published, [], method);

        const own = await b.get(pathname);
        assert.equal(own.status, 200, method);
        assert.deepEqual((await own.json()).elementIds, ['owner-selection'], method);
      }
      const missing = await writeSelection(a, 'PUT', `/api/projects/${randomUUID()}/selection`, ['missing']);
      assert.equal(missing.status, 404);
      assert.deepEqual(published, []);
    });
  });

  it('isolates private game reads for two members of the same workspace', async (t) => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'game-read-ownership-'));
    t.after(() => rm(dataDir, { recursive: true, force: true }));
    const workspaceId = randomUUID();
    const games = ['a', 'b'].map((label) => ({
      id: `ownership-arcade-${label}`,
      title: `Ownership Arcade ${label}`,
      description: '',
      genre: 'casual' as const,
      style: null,
      status: 'draft' as const,
      cover: null,
      workspaceId,
      ownerUserId: randomUUID(),
      revision: `revision-${label}`,
      updatedAt: '2026-12-01T00:00:00.000Z',
      shelfProjectId: `shelf-arcade-${label}`,
    }));
    const client = createGameShelfClient({ SHELF_BASE_URL: 'https://shelf.example.test', SHELF_SERVICE_TOKEN: 'fixture' });
    assert.ok(client);
    const shelfFetch = t.mock.method(globalThis, 'fetch', async (input: URL, init: RequestInit) => {
      const url = new URL(input);
      assert.equal(url.origin, 'https://shelf.example.test');
      assert.ok(!init.method || init.method === 'GET');
      const game = games.find((item) => url.pathname.startsWith(`/v1/projects/${item.shelfProjectId}/`));
      assert.ok(game);
      const revision = url.searchParams.get('revision') ?? game.revision;
      if (revision !== game.revision) {
        return Response.json({ error: { code: 'not_found', message: 'Unknown game revision' } }, { status: 404 });
      }
      const content = `<!doctype html><title>${game.title}</title>`;
      const etag = `"${revision}"`;
      const entry = { kind: 'file', path: 'index.html', size: Buffer.byteLength(content), etag };
      if (url.pathname.endsWith('/revision')) return Response.json({ revision });
      if (url.pathname.endsWith('/files')) return Response.json({ revision, entries: [entry] });
      assert.equal(url.searchParams.get('path'), entry.path);
      if (url.pathname.endsWith('/file/metadata')) return Response.json(entry);
      return new Response(content, { headers: { ETag: etag, 'X-Shelf-Revision': revision, 'Content-Length': String(entry.size) } });
    });
    setGameShelfForTesting(client);
    t.after(() => setGameShelfForTesting(undefined));
    const { app, config, authStore } = createApiFixture({
      config: { AUTH_MODE: 'oidc', APP_PRODUCT: 'opengame', APP_DATA_DIR: dataDir },
      deps: { gameProjectReadPort: new InMemoryGameProjectReadPort(games) },
    });

    async function connect(game: (typeof games)[number]) {
      const userId = game.ownerUserId;
      authStore.seedWorkspace({ userId, workspaceId, email: `${game.id}@example.test`, role: 'editor' });
      const auth: AuthContext = {
        authMode: 'oidc', authMethod: 'session_cookie', role: 'editor',
        workspaceId, userId, scopes: DEFAULT_PAT_SCOPES,
      };
      const pat = await createPat(authStore, auth, { name: 'Game read ownership', scopes: ['projects:read', 'mcp:tools'] });
      const headers = { Authorization: `Bearer ${pat.token}` };
      const get = (pathname: string) => app.request(new URL(pathname, config.APP_PUBLIC_ORIGIN), { headers });
      const callMcp = await connectMcp(app, headers);
      const call = (name: string, args: Record<string, unknown>) => callMcp(name, { studio: 'game', ...args });
      return { game, get, call };
    }

    const a = await connect(games[0]);
    const b = await connect(games[1]);

    await t.test('GET game search returns only owned drafts under both API prefixes', async () => {
      for (const owner of [a, b]) {
        for (const prefix of ['/motion-api', '/cloud-api']) {
          const response = await owner.get(`${prefix}/games/search?q=Ownership%20Arcade&scope=projects`);
          assert.equal(response.status, 200);
          assert.deepEqual((await response.json()).projects.map((game: { id: string }) => game.id), [owner.game.id]);
        }
      }
    });

    await t.test('GET game files, export, and publication status reject another owner’s game', async () => {
      for (const pathname of [
        `/motion-api/games/${b.game.id}/files`,
        `/cloud-api/games/${b.game.id}/files`,
        `/motion-api/games/${b.game.id}/export`,
        `/cloud-api/games/${b.game.id}/export`,
        `/motion-api/games/${b.game.id}/compliance-audit`,
        `/cloud-api/games/${b.game.id}/compliance-audit`,
        `/motion-api/web-publish/game/${b.game.id}`,
      ]) {
        const own = await b.get(pathname);
        assert.equal(own.status, 200, pathname);
        await own.body?.cancel();
        const before = shelfFetch.mock.callCount();
        assert.equal((await a.get(pathname)).status, 404, pathname);
        assert.equal(shelfFetch.mock.callCount(), before, pathname);
      }
    });

    await t.test('external MCP project, source, and share reads enforce the game owner and revision', async () => {
      const listed = await a.call('opendesign_project_read', { action: 'list' });
      assert.equal(listed.isError, undefined);
      assert.deepEqual(listed.structuredContent.projects.map((project: { projectId: string }) => project.projectId), [a.game.id]);

      for (const [name, args, key, value] of [
        ['opendesign_project_read', { action: 'get' }, 'versionId', b.game.revision],
        ['opendesign_file_read', { action: 'list', versionId: b.game.revision }, 'versionId', b.game.revision],
        ['opendesign_file_read', { action: 'read', versionId: b.game.revision, path: 'index.html' }, 'versionId', b.game.revision],
        ['opendesign_present', { action: 'status', target: 'share' }, 'status', 'unshared'],
      ] as const) {
        const input = { ...args, projectId: b.game.id };
        const own = await b.call(name, input);
        assert.equal(own.isError, undefined, `${name}/${args.action}`);
        assert.equal(own.structuredContent[key], value);
        const before = shelfFetch.mock.callCount();
        const foreign = await a.call(name, input);
        assert.equal(foreign.isError, true, `${name}/${args.action}`);
        assert.equal(foreign.structuredContent.error.code, 'PROJECT_NOT_FOUND');
        assert.equal(shelfFetch.mock.callCount(), before);
      }

      for (const args of [{ action: 'list' }, { action: 'read', path: 'index.html' }]) {
        const result = await a.call('opendesign_file_read', {
          ...args, projectId: a.game.id, versionId: b.game.revision,
        });
        assert.equal(result.isError, true);
        assert.equal(result.structuredContent.error.code, 'NOT_FOUND');
      }
    });
  });
});

// ---------------------------------------------------------------------------
// 1. Unauthenticated Health Probes
// ---------------------------------------------------------------------------

describe('Cloud media generation and library save', () => {
  async function videoFixture(t: import('node:test').TestContext, modelId = 'dual') {
    const fixture = createApiFixture();
    const { app, config: { DEV_WORKSPACE_ID: workspaceId }, pgClient, library, gateway } = fixture;
    const models = await gateway.listMediaModels({ workspaceId });
    const single = models.find(m => m.modality === 'video')!;
    const dual = { ...single, id: `opendesign:${modelId}`, modelId, maxInputImages: 2 };
    t.mock.method(gateway, 'listMediaModels', async () => [...models, dual]);
    function pin(filename: string) {
      const assetId = randomUUID(), versionId = randomUUID(), bytes = generateDeterministicPng(filename);
      const shelf = library.seed('frames', filename, bytes, 'image/png');
      pgClient.seed('assets', { id: assetId, workspace_id: workspaceId, modality: 'image', current_version_id: randomUUID(), trashed: false });
      pgClient.seed('asset_versions', {
        id: versionId, asset_id: assetId, workspace_id: workspaceId, filename, mime_type: 'image/png',
        sha256: createHash('sha256').update(bytes).digest('hex'), size_bytes: bytes.length,
        shelf_project_id: shelf.projectId, shelf_path: shelf.path, shelf_revision: shelf.revision, shelf_etag: shelf.etag,
      });
      return { bytes, ref: { assetId, versionId } };
    }
    const call = (references: unknown[], overrides: Record<string, unknown> = {}) => app.request('/motion-api/phase1/call', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'openmotion_assets_use', channel: 'gui', arguments: {
        action: 'generate', modality: 'video', model: dual.id, capabilityId: 'image-to-video',
        requestId: randomUUID(), prompt: 'Move across the sky', references, ...overrides,
      } }),
    });
    return { ...fixture, workspaceId, call, start: pin('start.png'), end: pin('end.png') };
  }

  registerSeedance26VideoCases(videoFixture);

  for (const roles of [[undefined], ['first_frame'], ['first_frame', 'last_frame'], ['reference'], ['reference', 'reference']]) {
    it(`OPEND-6828 passes pinned ${roles.join(' + ') || 'legacy'} video inputs through the cloud worker once`, async (t) => {
      const { call, start, end, workspaceId, gateway, db, pgClient, storage, library, eventBus, enqueued } = await videoFixture(t);
      const upload = t.mock.method(gateway, 'uploadReference');
      const submit = t.mock.method(gateway, 'submitTask');
      const pins = [start, end].slice(0, roles.length);
      const references = pins.map(({ ref }, i) => ({ ...ref, ...(roles[i] ? { role: roles[i] } : {}) }));
      const requestId = randomUUID();
      const response = await call(references, { requestId });
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      assert.equal(body.job.state, 'queued');
      const payload = { jobId: body.job.id, workspaceId };
      assert.equal((await (await call(references, { requestId })).json()).job.id, payload.jobId);
      if (roles[0] === 'first_frame') {
        const changed = pins.map(({ ref }) => ({ ...ref, role: 'reference' }));
        assert.equal((await call(changed, { requestId })).status, 409);
      }
      assert.deepEqual(enqueued.filter(entry => entry.queue === 'media-generate'), [{ queue: 'media-generate', payload }]);
      const input = pgClient.rows('jobs')[0].input_payload as { references: Array<Record<string, unknown>> };
      assert.deepEqual(input.references.map(({ assetId, versionId, role }) => ({ assetId, versionId, ...(role ? { role } : {}) })), references);
      const result = await processMediaGenerateJob({
        db, storage, library, eventBus, gateway, logger: SILENT_LOGGER, workerId: 'video-test',
        generateThumbnailBuffer: async () => null,
      }, 'generate_media', payload);
      assert.equal(result.state, 'completed');
      assert.deepEqual(pgClient.rows('asset_versions').find(row => row.job_id === payload.jobId)?.references, references);
      assert.deepEqual(upload.mock.calls.map(c => c.arguments[1].bytes), pins.map(p => p.bytes));
      assert.equal(submit.mock.callCount(), 1);
      const uploaded = await Promise.all(upload.mock.calls.map(c => c.result!));
      assert.deepEqual(submit.mock.calls[0].arguments[1].inputs,
        uploaded.map((item, i) => ({ ...item, ...(roles[i] ? { role: roles[i] } : {}) })));
    });
  }

  it('OPEND-6828 rejects invalid roles, unsupported end frames and mixed inputs before queueing', async (t) => {
    const { call, start, end, pgClient, enqueued } = await videoFixture(t);
    const first = { ...start.ref, role: 'first_frame' };
    const last = { ...end.ref, role: 'last_frame' };
    for (const refs of [
      [{ ...first, role: 'middle' }], [{ ...first, extra: true }], [{ ...first, assetId: 'bad' }],
      [{ ...first, versionId: 'bad' }], [{ assetId: first.assetId, role: 'first_frame' }],
      [last], [first, first], [last, first], [first, { ...end.ref, role: 'reference' }], [first, end.ref],
    ]) {
      assert.equal((await call(refs)).status, 400, JSON.stringify(refs));
    }
    assert.equal((await call([first, last], { model: 'opendesign:mock-video-1' })).status, 400);
    assert.equal((await call([first], { model: 'opendesign:missing' })).status, 400);
    assert.equal((await call([first], { modality: 'image', capabilityId: 'image-edit' })).status, 400);
    assert.equal((await call([first], { action: 'jobs' })).status, 400);
    assert.equal((await call([first], { parameters: { images: ['old-input'] } })).status, 400);
    assert.equal(pgClient.rows('jobs').length, 0);
    assert.equal(enqueued.length, 0);
  });

  for (const failFirstSave of [false, true]) {
    it(failFirstSave ? 'OPEND-5749 retries a failed CAS save without resubmitting or duplicating assets' : 'commits one asset for one successful model submission', async (t) => {
      const { app, db, queues, gateway, config, pgClient, storage, library, eventBus } = createApiFixture();
      const enqueue = t.mock.method(queues, 'enqueueMediaGenerate');
      const submitTask = t.mock.method(gateway, 'submitTask');
      const pollTask = t.mock.method(gateway, 'pollTask');
      if (failFirstSave) {
        t.mock.method(library, 'put', async () => {
          throw new Error('Injected CAS write failure');
        }, { times: 1 });
      }
      const worker = {
        db, storage, library, eventBus, gateway, logger: SILENT_LOGGER, workerId: 'media-test',
        generateThumbnailBuffer: async () => null,
      };
      const submitted = await app.request('/motion-api/models/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modality: 'image', model: 'opendesign:mock-image-1', prompt: 'Yellow flower',
          requestId: 'generate-image-1',
        }),
      });
      assert.equal(submitted.status, 202);
      const { job: { id: jobId } } = await submitted.json();
      const payload = { jobId, workspaceId: config.DEV_WORKSPACE_ID };
      assert.deepEqual(enqueue.mock.calls[0].arguments.slice(0, 2), ['generate_media', payload]);
      const initial = processMediaGenerateJob(worker, 'generate_media', payload);

      if (failFirstSave) {
        await assert.rejects(initial, /Injected CAS write failure/);
        const status = await app.request(`/motion-api/models/jobs/${jobId}`);
        assert.equal(status.status, 200);
        const { job } = await status.json();
        assert.equal(job.state, 'failed');
        assert.equal(job.savePending, true);
        assert.equal(job.failureStage, 'saving');
        assert.equal(job.remoteId, pollTask.mock.calls[0].arguments[1].remoteTaskId);
        assert.equal(pgClient.rows('assets').length, 0);
        assert.equal(pgClient.rows('asset_versions').length, 0);

        const initialClaimToken = String(pgClient.rows('jobs').find((row) => row.id === jobId)?.claim_token ?? 'init');
        const firstRetry = await app.request('/motion-api/phase1/call', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'openmotion_assets_use',
            arguments: { action: 'retry_save', jobId, requestId: 'retry-image-save-1' },
          }),
        });
        const firstRetryBody = await firstRetry.text();
        assert.equal(firstRetry.status, 200, firstRetryBody);
        const { job: queuedRetry } = JSON.parse(firstRetryBody);
        assert.equal(queuedRetry.state, 'queued');
        assert.equal(queuedRetry.phase, 'saving');
        assert.equal(queuedRetry.savePending, true);

        // Replaying the exact same requestId while queued is idempotent and uses the same BullMQ jobId
        // (also recovers if an API process crashed between PG update and Redis enqueue).
        const replaySameRequest = await app.request('/motion-api/phase1/call', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'openmotion_assets_use',
            arguments: { action: 'retry_save', jobId, requestId: 'retry-image-save-1' },
          }),
        });
        assert.equal(replaySameRequest.status, 200);
        assert.deepEqual(enqueue.mock.calls[1].arguments, [
          'retry_save_generation',
          payload,
          { jobId: `${jobId}__retry_save__${initialClaimToken}__retry-image-save-1` },
        ]);
        assert.deepEqual(enqueue.mock.calls[2].arguments, enqueue.mock.calls[1].arguments);

        // Concurrent retry with a different requestId while already queued must reject with 409 and not enqueue.
        const secondRetry = await app.request('/motion-api/phase1/call', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'openmotion_assets_use',
            arguments: { action: 'retry_save', jobId, requestId: 'retry-image-save-2' },
          }),
        });
        assert.equal(secondRetry.status, 409);
        assert.equal(enqueue.mock.callCount(), 3);

        // Even if two workers race on the same queued retry, atomic claim fencing commits exactly once.
        const results = await Promise.all([
          processMediaGenerateJob(worker, 'retry_save_generation', payload),
          processMediaGenerateJob(worker, 'retry_save_generation', payload),
        ]);
        assert.equal(results.filter((result) => result.state === 'completed').length, 1);
        assert.equal(results.filter((result) => result.skipped).length, 1);
        assert.equal(pollTask.mock.calls[1].arguments[1].remoteTaskId, job.remoteId);
      } else {
        assert.equal((await initial).state, 'completed');
      }

      assert.equal(submitTask.mock.callCount(), 1);
      assert.equal(pollTask.mock.callCount(), failFirstSave ? 2 : 1);
      const completed = await app.request(`/motion-api/models/jobs/${jobId}`);
      assert.equal(completed.status, 200);
      const { job } = await completed.json();
      assert.equal(job.state, 'completed');
      assert.equal(job.savePending, false);
      assert.equal(job.failureStage, undefined);
      assert.equal(job.errorCode, undefined);
      assert.equal(job.libraryAssets.length, 1);
      assert.deepEqual(pgClient.rows('assets').map((asset) => asset.id), [job.libraryAssets[0].assetId]);
      assert.deepEqual(pgClient.rows('asset_versions').map((version) => version.id), [job.libraryAssets[0].versionId]);
      // The generated file is in the workspace's Shelf library project, not the S3 blob store.
      assert.equal(pgClient.rows('workspace_blobs').length, 0);
      const [version] = pgClient.rows('asset_versions');
      assert.ok(version.shelf_project_id && version.shelf_path && version.shelf_revision);
      assert.ok(library.bytesAt(String(version.shelf_path), String(version.shelf_project_id)));
    });
  }

  it('cancelling a queued retry_save marks it cancelled and prevents worker pickup from saving an asset', async (t) => {
    const { app, db, queues, gateway, config, pgClient, storage, library, eventBus } = createApiFixture();
    const enqueue = t.mock.method(queues, 'enqueueMediaGenerate');
    t.mock.method(library, 'put', async () => {
      throw new Error('Injected CAS write failure');
    }, { times: 1 });
    const worker = {
      db, storage, library, eventBus, gateway, logger: SILENT_LOGGER, workerId: 'media-test',
      generateThumbnailBuffer: async () => null,
    };

    const submitted = await app.request('/motion-api/models/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modality: 'image', model: 'opendesign:mock-image-1', prompt: 'Blue iris',
        requestId: 'generate-cancel-queued-retry',
      }),
    });
    assert.equal(submitted.status, 202);
    const { job: { id: jobId } } = await submitted.json();
    const payload = { jobId, workspaceId: config.DEV_WORKSPACE_ID };
    await assert.rejects(processMediaGenerateJob(worker, 'generate_media', payload), /Injected CAS write failure/);

    const retried = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'retry_save', jobId, requestId: 'retry-before-cancel' },
      }),
    });
    assert.equal(retried.status, 200);
    const claimToken = String(pgClient.rows('jobs').find((row) => row.id === jobId)?.claim_token ?? 'init');
    assert.equal(enqueue.mock.calls[1].arguments[2]?.jobId, `${jobId}__retry_save__${claimToken}__retry-before-cancel`);

    const cancelled = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'cancel', jobId },
      }),
    });
    assert.equal(cancelled.status, 200);
    const { job: cancelledJob } = await cancelled.json();
    assert.equal(cancelledJob.state, 'cancelled');
    assert.equal(cancelledJob.savePending, false);

    const workerResult = await processMediaGenerateJob(worker, 'retry_save_generation', payload);
    assert.equal(workerResult.skipped, true);
    assert.equal(pgClient.rows('assets').length, 0);
    assert.equal(pgClient.rows('asset_versions').length, 0);
  });

  it('finalizes cancelling retry_save cleanly to cancelled if Redis cancel notification is missed and CAS fails', async (t) => {
    const { app, db, gateway, config, pgClient, storage, library, eventBus } = createApiFixture();
    const publishedEvents: Array<Record<string, unknown>> = [];
    const origPublish = eventBus.publish.bind(eventBus);
    let dropCancelPub = false;
    t.mock.method(eventBus, 'publish', async (channel: string, payload: unknown) => {
      if (dropCancelPub && channel.startsWith('om:cancel:')) {
        return 0;
      }
      if (channel.startsWith('om:job:') && payload && typeof payload === 'object') {
        publishedEvents.push(payload as Record<string, unknown>);
      }
      return origPublish(channel, payload);
    });

    let casAttempts = 0;
    t.mock.method(library, 'put', async () => {
      casAttempts += 1;
      if (casAttempts === 1) {
        throw new Error('First CAS write failure');
      }
      // Simulate API transitioning the running retry to cancelling while Redis notification is dropped.
      dropCancelPub = true;
      const cancelRes = await app.request('/motion-api/phase1/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'openmotion_assets_use',
          arguments: { action: 'cancel', jobId },
        }),
      });
      assert.equal(cancelRes.status, 200);
      const { job: cancellingJob } = await cancelRes.json();
      assert.equal(cancellingJob.state, 'cancelling');
      throw new Error('Second CAS write failure after cancel');
    });

    const worker = {
      db, storage, library, eventBus, gateway, logger: SILENT_LOGGER, workerId: 'media-test',
      generateThumbnailBuffer: async () => null,
    };

    const submitted = await app.request('/motion-api/models/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modality: 'image', model: 'opendesign:mock-image-1', prompt: 'Silver fern',
        requestId: 'generate-cancel-missed-redis',
      }),
    });
    assert.equal(submitted.status, 202);
    const { job: { id: jobId } } = await submitted.json();
    const payload = { jobId, workspaceId: config.DEV_WORKSPACE_ID };
    await assert.rejects(processMediaGenerateJob(worker, 'generate_media', payload), /First CAS write failure/);

    const retried = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'retry_save', jobId, requestId: 'retry-cancelling-cas' },
      }),
    });
    assert.equal(retried.status, 200);
    publishedEvents.length = 0;

    const retryResult = await processMediaGenerateJob(worker, 'retry_save_generation', payload);
    assert.equal(retryResult.state, 'cancelled');

    const status = await app.request(`/motion-api/models/jobs/${jobId}`);
    assert.equal(status.status, 200);
    const { job: finalJob } = await status.json();
    assert.equal(finalJob.state, 'cancelled');
    assert.equal(finalJob.savePending, false);
    assert.equal(publishedEvents.some((evt) => evt.state === 'failed'), false);
    assert.equal(publishedEvents.some((evt) => evt.state === 'cancelled'), true);
    assert.equal(pgClient.rows('assets').length, 0);

    const retryAfterCancel = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'retry_save', jobId, requestId: 'retry-after-cancel' },
      }),
    });
    assert.equal(retryAfterCancel.status, 409);
  });

  it('uses distinct caller requestIds for sequential retry_save attempts without millisecond collisions', async (t) => {
    const { app, db, queues, gateway, config, pgClient, storage, library, eventBus } = createApiFixture();
    const enqueue = t.mock.method(queues, 'enqueueMediaGenerate');
    const submitTask = t.mock.method(gateway, 'submitTask');
    let casFailures = 0;
    const origPut = library.put.bind(library);
    t.mock.method(library, 'put', async (...args: Parameters<typeof origPut>) => {
      if (casFailures < 2) {
        casFailures += 1;
        throw new Error(`CAS failure #${casFailures}`);
      }
      return origPut(...args);
    });
    const worker = {
      db, storage, library, eventBus, gateway, logger: SILENT_LOGGER, workerId: 'media-test',
      generateThumbnailBuffer: async () => null,
    };

    const submitted = await app.request('/motion-api/models/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modality: 'image', model: 'opendesign:mock-image-1', prompt: 'Red maple',
        requestId: 'generate-two-retries',
      }),
    });
    const { job: { id: jobId } } = await submitted.json();
    const payload = { jobId, workspaceId: config.DEV_WORKSPACE_ID };
    await assert.rejects(processMediaGenerateJob(worker, 'generate_media', payload), /CAS failure #1/);

    const claim1 = String(pgClient.rows('jobs').find((row) => row.id === jobId)?.claim_token ?? 'init');
    const retry1 = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'retry_save', jobId, requestId: `save-${jobId}` },
      }),
    });
    assert.equal(retry1.status, 200);
    await assert.rejects(processMediaGenerateJob(worker, 'retry_save_generation', payload), /CAS failure #2/);

    // Reusing the same Studio requestId (`save-${jobId}`) after a second failure gets a fresh BullMQ jobId
    // via the new claimToken epoch, so it cannot be silently dropped while the previous BullMQ job finishes.
    const claim2 = String(pgClient.rows('jobs').find((row) => row.id === jobId)?.claim_token ?? 'init');
    assert.notEqual(claim2, claim1);
    const retry2 = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'retry_save', jobId, requestId: `save-${jobId}` },
      }),
    });
    assert.equal(retry2.status, 200);
    assert.equal(enqueue.mock.calls[1].arguments[2]?.jobId, `${jobId}__retry_save__${claim1}__save-${jobId}`);
    assert.equal(enqueue.mock.calls[2].arguments[2]?.jobId, `${jobId}__retry_save__${claim2}__save-${jobId}`);

    const finalRes = await processMediaGenerateJob(worker, 'retry_save_generation', payload);
    assert.equal(finalRes.state, 'completed');
    assert.equal(submitTask.mock.callCount(), 1);
    assert.equal(pgClient.rows('assets').length, 1);
  });

  it('does not overwrite a pending cancellation when an upstream poll returns failed', async (t) => {
    const { app, db, gateway, config, pgClient, storage, library, eventBus } = createApiFixture();
    const publishedEvents: Array<Record<string, unknown>> = [];
    const origPublish = eventBus.publish.bind(eventBus);
    let dropCancelPub = false;
    t.mock.method(eventBus, 'publish', async (channel: string, payload: unknown) => {
      if (dropCancelPub && channel.startsWith('om:cancel:')) {
        return 0;
      }
      if (channel.startsWith('om:job:') && payload && typeof payload === 'object') {
        publishedEvents.push(payload as Record<string, unknown>);
      }
      return origPublish(channel, payload);
    });
    const origPoll = gateway.pollTask.bind(gateway);
    let pollCalls = 0;
    t.mock.method(gateway, 'pollTask', async (...args: Parameters<typeof origPoll>) => {
      pollCalls += 1;
      if (pollCalls === 1) return origPoll(...args);
      dropCancelPub = true;
      const cancelRes = await app.request('/motion-api/phase1/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'openmotion_assets_use',
          arguments: { action: 'cancel', jobId },
        }),
      });
      assert.equal(cancelRes.status, 200);
      return {
        remoteTaskId: args[1].remoteTaskId,
        status: 'failed' as const,
        error: { code: 'UPSTREAM_ERR', message: 'Upstream failed after cancel' },
      };
    });
    t.mock.method(library, 'put', async () => {
      throw new Error('First CAS write failure');
    }, { times: 1 });
    const worker = {
      db, storage, library, eventBus, gateway, logger: SILENT_LOGGER, workerId: 'media-test',
      generateThumbnailBuffer: async () => null,
    };

    const submitted = await app.request('/motion-api/models/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modality: 'image', model: 'opendesign:mock-image-1', prompt: 'Snow pine',
        requestId: 'generate-poll-fail-cancel-race',
      }),
    });
    const { job: { id: jobId } } = await submitted.json();
    const payload = { jobId, workspaceId: config.DEV_WORKSPACE_ID };
    await assert.rejects(processMediaGenerateJob(worker, 'generate_media', payload), /First CAS write failure/);

    const retried = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'retry_save', jobId, requestId: 'retry-poll-cancel' },
      }),
    });
    assert.equal(retried.status, 200);
    publishedEvents.length = 0;

    const result = await processMediaGenerateJob(worker, 'retry_save_generation', payload);
    assert.equal(result.state, 'cancelled');
    const status = await app.request(`/motion-api/models/jobs/${jobId}`);
    const { job: finalJob } = await status.json();
    assert.equal(finalJob.state, 'cancelled');
    assert.equal(finalJob.savePending, false);
    assert.equal(publishedEvents.some((evt) => evt.state === 'failed'), false);
    assert.equal(publishedEvents.some((evt) => evt.state === 'cancelled'), true);
    assert.equal(pgClient.rows('assets').length, 0);
  });

  it('rolls back retry_save to failed with savePending=true when enqueueMediaGenerate rejects once', async (t) => {
    const { app, db, gateway, config, storage, library, eventBus, queues } = createApiFixture();
    t.mock.method(library, 'put', async () => {
      throw new Error('Transient CAS failure');
    }, { times: 1 });
    const worker = {
      db, storage, library, eventBus, gateway, logger: SILENT_LOGGER, workerId: 'media-test',
      generateThumbnailBuffer: async () => null,
    };

    const submitted = await app.request('/motion-api/models/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modality: 'image', model: 'opendesign:mock-image-1', prompt: 'Cedar lantern',
        requestId: 'generate-enqueue-rollback',
      }),
    });
    assert.equal(submitted.status, 202);
    const { job: { id: jobId } } = await submitted.json();
    const payload = { jobId, workspaceId: config.DEV_WORKSPACE_ID };
    await assert.rejects(processMediaGenerateJob(worker, 'generate_media', payload), /Transient CAS failure/);

    const origEnqueue = queues.enqueueMediaGenerate.bind(queues);
    t.mock.method(queues, 'enqueueMediaGenerate', async (...args: Parameters<typeof origEnqueue>) => {
      throw new Error('Redis queue down');
    }, { times: 1 });

    const failedEnqueue = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'retry_save', jobId, requestId: 'retry-enqueue-fails' },
      }),
    });
    assert.equal(failedEnqueue.status, 500);

    const statusAfterRollback = await app.request(`/motion-api/models/jobs/${jobId}`);
    assert.equal(statusAfterRollback.status, 200);
    const { job: rolledBack } = (await statusAfterRollback.json()) as {
      job: { state: string; savePending: boolean; failureStage?: string };
    };
    assert.equal(rolledBack.state, 'failed');
    assert.equal(rolledBack.savePending, true);
    assert.equal(rolledBack.failureStage, 'saving');

    // A subsequent retry_save with a fresh requestId must succeed cleanly instead of hitting 409.
    const nextRetry = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'retry_save', jobId, requestId: 'retry-enqueue-recovers' },
      }),
    });
    assert.equal(nextRetry.status, 200);
    const { job: recovered } = (await nextRetry.json()) as {
      job: { state: string; stage: string; failureStage?: string };
    };
    assert.equal(recovered.state, 'queued');
    assert.equal(recovered.stage, 'saving');
    assert.equal(recovered.failureStage, undefined);
  });

  it('OPEND-6614 replays a retry_save request while it saves and after it completes without a 409', async (t) => {
    const { app, db, gateway, config, storage, library, eventBus, queues, pgClient } = createApiFixture();
    const enqueue = t.mock.method(queues, 'enqueueMediaGenerate');
    const realPut = library.put.bind(library);
    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => { releaseSave = resolve; });
    let markSaving!: () => void;
    const saving = new Promise<void>((resolve) => { markSaving = resolve; });
    let putCalls = 0;
    t.mock.method(library, 'put', async (...args: Parameters<typeof realPut>) => {
      putCalls += 1;
      if (putCalls === 1) throw new Error('Shelf unreachable');
      markSaving();
      await saveGate;
      return realPut(...args);
    });
    const worker = {
      db, storage, library, eventBus, gateway, logger: SILENT_LOGGER, workerId: 'media-test',
      generateThumbnailBuffer: async () => null,
    };
    const retrySave = (requestId: string) => app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'openmotion_assets_use', arguments: { action: 'retry_save', jobId, requestId } }),
    });

    const submitted = await app.request('/motion-api/models/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modality: 'image', model: 'opendesign:mock-image-1', prompt: 'Copper kite',
        requestId: 'generate-replay-retry-save',
      }),
    });
    assert.equal(submitted.status, 202);
    const { job: { id: jobId } } = (await submitted.json()) as { job: { id: string } };
    const payload = { jobId, workspaceId: config.DEV_WORKSPACE_ID };
    await assert.rejects(processMediaGenerateJob(worker, 'generate_media', payload), /Shelf unreachable/);

    const first = await retrySave('retry-after-response-loss');
    assert.equal(first.status, 200, await first.clone().text());
    assert.equal(enqueue.mock.callCount(), 2);

    // In flight: the worker has claimed the retry and is writing to Shelf.
    const running = processMediaGenerateJob(worker, 'retry_save_generation', payload);
    await saving;
    const inFlightReplay = await retrySave('retry-after-response-loss');
    assert.equal(inFlightReplay.status, 200, await inFlightReplay.clone().text());
    const { job: inFlightJob } = (await inFlightReplay.json()) as { job: { id: string; state: string; savePending: boolean } };
    assert.equal(inFlightJob.id, jobId);
    assert.equal(inFlightJob.state, 'running');
    assert.equal(inFlightJob.savePending, true);
    assert.equal(enqueue.mock.callCount(), 2, 'an in-flight replay must not enqueue another save');
    // A different request for the same job is still a conflict.
    assert.equal((await retrySave('retry-someone-else')).status, 409);

    releaseSave();
    assert.equal((await running).state, 'completed');

    // Completed: the replay returns the saved result instead of a conflict.
    const completedReplay = await retrySave('retry-after-response-loss');
    assert.equal(completedReplay.status, 200, await completedReplay.clone().text());
    const { job: completedJob } = (await completedReplay.json()) as {
      job: { state: string; savePending: boolean; libraryAssets: Array<{ assetId: string; versionId: string }> };
    };
    assert.equal(completedJob.state, 'completed');
    assert.equal(completedJob.savePending, false);
    assert.equal(completedJob.libraryAssets.length, 1);
    assert.deepEqual(pgClient.rows('assets').map((asset) => asset.id), [completedJob.libraryAssets[0].assetId]);
    assert.deepEqual(pgClient.rows('asset_versions').map((version) => version.id), [completedJob.libraryAssets[0].versionId]);
    assert.equal(enqueue.mock.callCount(), 2, 'a completed replay must not enqueue another save');
    assert.equal((await retrySave('retry-someone-else')).status, 409);
  });

  it('OPEND-6234 accepts a page capabilityId and applies the shared capability checks', async (t) => {
    const { app, queues, pgClient } = createApiFixture();
    t.mock.method(queues, 'enqueueMediaGenerate', async () => undefined);
    const call = (args: Record<string, unknown>) => app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'openmotion_assets_use', arguments: args }),
    });
    const accepted = await call({
      action: 'generate', requestId: 'cap-text-to-image-1', model: 'opendesign:mock-image-1', modality: 'image',
      prompt: 'Yellow flower', capabilityId: 'text-to-image', capabilityOptions: {},
    });
    assert.equal(accepted.status, 200, await accepted.clone().text());
    assert.equal(pgClient.rows('jobs').filter((row) => row.kind === 'media_generate').length, 1);

    for (const [capabilityId, modality] of [['asr-transcribe', 'audio'], ['3d-asset', 'image'], ['no-such-capability', 'image']]) {
      const rejected = await call({
        action: 'generate', requestId: `cap-${capabilityId}`, model: 'opendesign:mock-image-1', modality,
        prompt: 'A rejected request', capabilityId,
      });
      assert.equal(rejected.status, 400);
      const body = (await rejected.json()) as { code?: string; message?: string; applied?: unknown };
      assert.equal(body.code, 'INVALID_ARGUMENT');
      assert.equal(body.applied, false);
      assert.match(body.message ?? '', /^CAPABILITY_[A-Z_]+:/);
    }
    assert.equal(pgClient.rows('jobs').filter((row) => row.kind === 'media_generate').length, 1);
  });

  it('OPEND-7004 rejects unknown model and invalid seedream-5.0 / elevenlabs-music-v2 parameters pre-flight with 400 without queueing', async (t) => {
    const { app, queues, pgClient } = createApiFixture();
    let enqueued = 0;
    t.mock.method(queues, 'enqueueMediaGenerate', async () => {
      enqueued += 1;
    });
    const call = (args: Record<string, unknown>) => app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'openmotion_assets_use', arguments: args }),
    });

    const cases: Array<{ args: Record<string, unknown>; expected: RegExp }> = [
      {
        args: { action: 'generate', requestId: 'preflight-unknown-1', model: 'unknown', modality: 'image', prompt: 'Hero sprite' },
        expected: /valid model ID|unknown/i,
      },
      {
        args: {
          action: 'generate',
          requestId: 'preflight-seedream-1',
          model: 'opendesign:seedream-5.0',
          modality: 'image',
          prompt: 'Hero sprite',
          parameters: { aspect_ratio: '16:9', resolution: '2K' },
        },
        expected: /does not support aspect_ratio, resolution/i,
      },
      {
        args: {
          action: 'generate',
          requestId: 'preflight-music-1',
          model: 'opendesign:elevenlabs-music-v2',
          modality: 'audio',
          mode: 'text-to-audio',
          prompt: 'Upbeat arcade loop',
          parameters: { duration_seconds: 15 },
        },
        expected: /duration_seconds/i,
      },
      {
        args: {
          action: 'generate',
          requestId: 'preflight-music-2',
          model: 'opendesign:elevenlabs-music-v2',
          modality: 'audio',
          mode: 'text-to-audio',
          prompt: 'Upbeat arcade loop',
          parameters: { music_length_ms: 1000 },
        },
        expected: /between 3000 and 300000/i,
      },
      {
        args: {
          action: 'generate', requestId: 'preflight-music-too-long',
          model: 'opendesign:elevenlabs-music-v2', modality: 'audio', mode: 'text-to-audio',
          prompt: '乐'.repeat(4100) + '🎵',
        },
        expected: /ElevenLabs Music.*prompt.*4100 characters/i,
      },
    ];

    for (const item of cases) {
      const res = await call(item.args);
      assert.equal(res.status, 400, `Expected 400 for ${JSON.stringify(item.args)}`);
      const body = (await res.json()) as { code?: string; message?: string; applied?: unknown };
      assert.equal(body.code, 'INVALID_ARGUMENT');
      assert.equal(body.applied, false);
      assert.match(body.message ?? '', item.expected);
    }

    assert.equal(enqueued, 0);
    assert.equal(pgClient.rows('jobs').filter((row) => row.kind === 'media_generate').length, 0);

    // When catalog lookup is temporarily unavailable, profile-dependent image requests like lone
    // aspect_ratio must not be falsely rejected as 400 against a profile-less synthetic model.
    const outageFixture = createApiFixture();
    let outageEnqueued = 0;
    t.mock.method(outageFixture.gateway, 'listMediaModels', async () => {
      throw new Error('catalog temporarily unavailable');
    });
    t.mock.method(outageFixture.queues, 'enqueueMediaGenerate', async () => {
      outageEnqueued += 1;
    });
    const outageRes = await outageFixture.app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: {
          action: 'generate',
          requestId: 'preflight-catalog-outage-1',
          model: 'opendesign:nano-banana-3',
          modality: 'image',
          prompt: 'Wide scenic horizon',
          parameters: { aspect_ratio: '16:9' },
        },
      }),
    });
    assert.equal(outageRes.status, 200, await outageRes.clone().text());
    assert.equal(outageEnqueued, 1);

    // Static fixed-shape checks (e.g. seedream-5.0) must STILL reject invalid parameters with 400
    // even when catalog lookup is unavailable.
    const outageFixedInvalidRes = await outageFixture.app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: {
          action: 'generate',
          requestId: 'preflight-catalog-outage-fixed-invalid-1',
          model: 'opendesign:seedream-5.0',
          modality: 'image',
          prompt: 'Hero sprite',
          parameters: { aspect_ratio: '16:9', resolution: '2K' },
        },
      }),
    });
    assert.equal(outageFixedInvalidRes.status, 400);
    const outageFixedBody = (await outageFixedInvalidRes.json()) as { code?: string; message?: string; applied?: unknown };
    assert.equal(outageFixedBody.code, 'INVALID_ARGUMENT');
    assert.equal(outageFixedBody.applied, false);
    assert.match(outageFixedBody.message ?? '', /does not support aspect_ratio, resolution/i);
    assert.equal(outageEnqueued, 1);
  });

  it('returns 400 INVALID_ARGUMENT with applied=false when openmotion_media_use retry_save omits requestId', async () => {
    const { app } = createApiFixture();
    const res = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_media_use',
        arguments: { action: 'retry_save', jobId: randomUUID() },
      }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as {
      code?: string;
      message?: string;
      applied?: unknown;
    };
    assert.equal(body.code, 'INVALID_ARGUMENT');
    assert.equal(body.applied, false);
    assert.match(body.message ?? '', /requestId is required for retry_save/i);
  });

  it('emits a retry_save-specific timeout hint when retry_save_generation exhausts its poll window', async (t) => {
    const { app, db, gateway, config, storage, library, eventBus, pgClient } = createApiFixture();
    t.mock.method(library, 'put', async () => {
      throw new Error('Initial CAS save failure');
    }, { times: 1 });
    const worker = {
      db, storage, library, eventBus, gateway, logger: SILENT_LOGGER, workerId: 'media-test',
      generateThumbnailBuffer: async () => null,
    };

    const submitted = await app.request('/motion-api/models/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modality: 'image', model: 'opendesign:mock-image-1', prompt: 'Silver lake',
        requestId: 'generate-retry-save-timeout',
      }),
    });
    assert.equal(submitted.status, 202);
    const { job: { id: jobId } } = await submitted.json();
    const payload = { jobId, workspaceId: config.DEV_WORKSPACE_ID };
    await assert.rejects(processMediaGenerateJob(worker, 'generate_media', payload), /Initial CAS save failure/);

    const retry1 = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'retry_save', jobId, requestId: 'retry-save-poll-timeout-1' },
      }),
    });
    assert.equal(retry1.status, 200);

    t.mock.method(gateway, 'pollTask', async (_ctx: unknown, input: { remoteTaskId: string }) => ({
      remoteTaskId: input.remoteTaskId,
      status: 'running' as const,
    }));

    await assert.rejects(
      processMediaGenerateJob({ ...worker, pollIntervalMs: 5, maxPollMs: 15 }, 'retry_save_generation', payload),
      /use retry_save/i,
    );

    const status = await app.request(`/motion-api/models/jobs/${jobId}`);
    assert.equal(status.status, 200);
    const { job: timedOut } = (await status.json()) as {
      job: { state: string; savePending: boolean; failureStage?: string; error?: string };
    };
    const dbRow = pgClient.rows('jobs').find((row) => row.id === jobId)!;
    assert.equal(timedOut.state, 'failed');
    assert.equal(timedOut.savePending, true);
    assert.equal(timedOut.failureStage, 'saving');
    assert.match(String(timedOut.error ?? dbRow.error_message ?? ''), /retry_save/i);
    assert.doesNotMatch(String(timedOut.error ?? dbRow.error_message ?? ''), /use resume/i);

    const resumeAttempt = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'resume', jobId, requestId: 'resume-after-retry-save-timeout' },
      }),
    });
    assert.equal(resumeAttempt.status, 409);

    const retry2 = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'retry_save', jobId, requestId: 'retry-save-poll-timeout-2' },
      }),
    });
    assert.equal(retry2.status, 200);
  });

  registerMediaQueue100ApiCases(createApiFixture, SILENT_LOGGER);

  it('derives text-to-speech from matched catalog audio_speech model when mode is omitted and modelId is opaque (OPEND-7848)', async (t) => {
    const { app, gateway, pgClient } = createApiFixture();
    t.mock.method(gateway, 'listMediaModels', async () => [
      {
        id: 'opendesign:acme/narrator-v2',
        provider: 'opendesign',
        modelId: 'acme/narrator-v2',
        label: 'Acme Narrator',
        modality: 'audio',
        mode: 'text-to-speech',
        audioKind: 'speech',
        source: 'live',
      },
      {
        id: 'opendesign:acme/voice-music-box',
        provider: 'opendesign',
        modelId: 'acme/voice-music-box',
        label: 'Voice Music Box',
        modality: 'audio',
        mode: 'text-to-audio',
        audioKind: 'music',
        source: 'live',
      },
    ]);

    const speechRes = await app.request(modelsGeneratePath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modality: 'audio',
        model: 'opendesign:acme/narrator-v2',
        prompt: 'Welcome to the stage.',
        parameters: { voice: 'voice_narrator_1' },
        requestId: 'opaque-speech-omitted-mode-1',
      }),
    });
    assert.equal(speechRes.status, 202, await speechRes.clone().text());
    const speechBody = (await speechRes.json()) as {
      job: { mode: string; model: { mode: string } };
    };
    assert.equal(speechBody.job.mode, 'text-to-speech');
    assert.equal(speechBody.job.model.mode, 'text-to-speech');
    const persistedSpeechJob = pgClient
      .rows('jobs')
      .find((row) => row.request_id === 'opaque-speech-omitted-mode-1');
    assert.ok(persistedSpeechJob);
    const speechPayload = persistedSpeechJob.input_payload as Record<string, unknown>;
    assert.equal(speechPayload.mode, 'text-to-speech');
    // Verify OpenDesignModelGateway fallback path routes persisted job to /audio/speech even when catalog hydration fails.
    const submitCalls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const adapter = new OpenDesignModelGateway({
      apiUrl: 'https://api.example.test',
      linkUrl: 'https://link.example.test',
      internalToken: 'test-internal-token',
      fetcher: async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        const method = init?.method ?? 'GET';
        if (method === 'GET' && url.includes('/media/models')) {
          return new Response('catalog unavailable', { status: 503 });
        }
        submitCalls.push({
          url,
          body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        });
        return Response.json({ task_id: 'task-opaque-speech-1' });
      },
    });
    const submitted = await adapter.submitTask(
      { workspaceId: 'ws-test' },
      {
        jobId: String(persistedSpeechJob.id),
        modality: 'audio',
        mode: speechPayload.mode as 'text-to-speech' | 'text-to-audio',
        modelId: String(speechPayload.modelId),
        prompt: String(speechPayload.prompt),
        parameters: (speechPayload.parameters ?? {}) as Record<string, unknown>,
        inputs: [],
      },
    );
    assert.equal(submitted.remoteTaskId, 'task-opaque-speech-1');
    assert.equal(submitCalls.length, 1);
    assert.ok(new URL(submitCalls[0].url).pathname.endsWith('/media/audio/speech'));
    assert.equal(submitCalls[0].body?.model, 'acme/narrator-v2');
    assert.equal(submitCalls[0].body?.voice, 'voice_narrator_1');

    // Also verify catalog audioKind: 'music' overrides ID heuristic containing 'voice' when mode is omitted.
    const musicRes = await app.request(modelsGeneratePath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modality: 'audio',
        model: 'opendesign:acme/voice-music-box',
        prompt: 'Warm acoustic melody',
        parameters: {},
        requestId: 'catalog-music-overrides-heuristic-1',
      }),
    });
    assert.equal(musicRes.status, 202, await musicRes.clone().text());
    const musicBody = (await musicRes.json()) as { job: { mode: string } };
    assert.equal(musicBody.job.mode, 'text-to-audio');
  });
});

it('logs registered project read/write routes without recording request paths or query strings', async () => {
  const lines: string[] = [];
  const logger = createLogger({ sink: (_, line) => lines.push(line) });
  const { app } = createApiFixture({ deps: { logger } });
  const prefix = '/api/projects/00000000-0000-4000-8000-000000000099/';
  for (const [method, suffix, expected] of [
    ['GET', 'file-source?path=private-name.html', 'file-source'],
    ['GET', 'files/private-name.html', 'files/*'],
    ['POST', 'text-edits', 'text-edits'],
    ['POST', 'text-edits/batch', 'text-edits/batch'],
    ['GET', 'preview/private-name.html', null],
  ] as const) {
    const res = await app.request(prefix + suffix, { method });
    const record = lines.map(line => JSON.parse(line)).filter(log => log.msg === 'HTTP request completed').at(-1);
    assert.equal(record.path, expected ? '/api/projects/:id/' + expected : '[REDACTED]');
    assert.equal(record.status, res.status);
    assert.equal(record.method, method);
    assert.equal(typeof record.durationMs, 'number');
    assert.ok(!JSON.stringify(record).includes('private-name'));
  }
});

describe('Cloud API Entrypoint — Health Probes', () => {
  it('warms the shared OpenGame release before the first gallery request without blocking other routes', async t => {
    const cache = await mkdtemp(path.join(tmpdir(), 'catalog-startup-'));
    t.after(() => rm(cache, { recursive: true, force: true }));
    const originalEnv = process.env;
    process.env = { ...originalEnv, APP_PRISM_ENV: 'dev', APP_PRISM_CACHE_DIR: cache, APP_PRISM_TEMPLATE_DIR: '' };
    t.after(() => { process.env = originalEnv; });
    const publication = {
      publicationId: randomUUID(), resourceId: 'b298833a-6acd-4353-8244-1b9353648f67',
      environment: 'dev', channel: 'default', defaultLocale: 'en', content: { en: { pageId: 'templates.game', games: [] } },
    };
    const manifestRequested = Promise.withResolvers<void>();
    const download = Promise.withResolvers<void>();
    let manifests = 0;
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url.endsWith('/manifest.json')) {
        manifests++;
        manifestRequested.resolve();
        await download.promise;
        return Response.json({ ...publication, mainUrl: 'versions/v1/main.json' });
      }
      assert.ok(url.endsWith('/versions/v1/main.json'));
      return Response.json(publication);
    });
    const { app } = createApiFixture({ config: { APP_PRODUCT: 'opengame', AUTH_MODE: 'oidc' }, deps: {
      checkDbHealth: async () => true, checkRedisHealth: async () => true, checkStorageHealth: async () => true,
    } });
    await manifestRequested.promise;
    try {
      assert.equal((await app.request('/api/health/live')).status, 200);
      assert.equal((await app.request('/api/health/ready')).status, 200);
    } finally { download.resolve(); }
    const gallery = await app.request('/motion-api/games?limit=24');
    assert.equal(gallery.status, 200);
    assert.equal((await gallery.json()).publicationId, publication.publicationId);
    assert.equal(manifests, 1);
  });

  it('returns a bounded guest random trial with a fresh choice outside the exclusions', async () => {
    const { app } = createApiFixture({ config: { AUTH_MODE: 'oidc' } });
    const pick = (body: unknown) => app.request('/cloud-api/games/random-trial', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const request = { seed: 'trial-test', limit: 1, excludeIds: [], reactions: {} };
    const first = await pick(request);
    assert.equal(first.status, 200);
    const { items, totalAvailable } = await first.json();
    assert.equal(items.length, 1);
    assert.ok(totalAvailable > 1);
    assert.notEqual(items[0].source, 'mine');
    const next = await pick({ ...request, excludeIds: [items[0].id], currentId: items[0].id });
    assert.notEqual((await next.json()).items[0].id, items[0].id);
    assert.equal((await pick({ ...request, limit: 500 })).status, 400);
  });

  registerPrismReadinessCases(createApiFixture);

  it('serves /api/health/live (200), /api/health/ready (200 healthy, 503 degraded), and /api/health', async () => {
    let pgOk = true;
    let redisOk = true;
    let s3Ok = true;

    const { app } = createApiFixture({
      config: { AUTH_MODE: 'oidc' },
      deps: {
        checkDbHealth: async () => pgOk,
        checkRedisHealth: async () => redisOk,
        checkStorageHealth: async () => s3Ok,
      },
    });

    const liveRes = await app.request('/api/health/live');
    assert.equal(liveRes.status, 200);
    const live = (await liveRes.json()) as { ok: boolean; status: string; service: string };
    assert.equal(live.ok, true);
    assert.equal(live.status, 'live');
    assert.equal(live.service, 'api');

    const readyRes = await app.request('/api/health/ready');
    assert.equal(readyRes.status, 200);
    const ready = (await readyRes.json()) as {
      ok: boolean;
      status: string;
      checks: { postgres: boolean; redis: boolean; storage: boolean };
    };
    assert.equal(ready.ok, true);
    assert.equal(ready.status, 'ready');
    assert.deepEqual(ready.checks, { postgres: true, redis: true, storage: true });

    const healthRes = await app.request('/api/health');
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      ok: boolean;
      mcp: { protocol: number; tools: string[] };
    };
    assert.equal(health.ok, true);
    assert.equal(health.mcp.protocol, 1);
    assert.equal(health.mcp.tools.length, 23);

    // Degrade Redis -> /api/health/ready must return 503 while /api/health/live stays 200.
    redisOk = false;
    const degradedRes = await app.request('/api/health/ready');
    assert.equal(degradedRes.status, 503);
    const degraded = (await degradedRes.json()) as typeof ready;
    assert.equal(degraded.ok, false);
    assert.equal(degraded.status, 'not_ready');
    assert.deepEqual(degraded.checks, { postgres: true, redis: false, storage: true });

    const stillLive = await app.request('/api/health/live');
    assert.equal(stillLive.status, 200);

    // Degrade Postgres and S3 as well.
    pgOk = false;
    s3Ok = false;
    const allDown = await app.request('/api/health/ready');
    assert.equal(allDown.status, 503);
  });

  it('flips /api/health/ready to 503 shuttingDown and sets Connection: close during graceful drain while /api/health/live stays 200', async () => {
    let draining = false;
    let dbChecks = 0;
    const { app } = createApiFixture({
      config: { APP_PRODUCT: 'opengame', AUTH_MODE: 'oidc' },
      deps: {
        isShuttingDown: () => draining,
        checkDbHealth: async () => {
          dbChecks += 1;
          return true;
        },
        checkRedisHealth: async () => true,
        checkStorageHealth: async () => true,
      },
    });

    const healthyReady = await app.request('/api/health/ready');
    assert.equal(healthyReady.status, 200);
    assert.equal(healthyReady.headers.get('connection'), null);
    assert.equal(dbChecks, 1);

    draining = true;

    for (const readinessPath of ['/api/health/ready', '/api/health', '/motion-api/health']) {
      const res = await app.request(readinessPath);
      assert.equal(res.status, 503, readinessPath);
      assert.equal(res.headers.get('connection'), 'close', readinessPath);
      const body = (await res.json()) as {
        ok: boolean;
        status: string;
        shuttingDown?: boolean;
        errors?: string[];
      };
      assert.equal(body.ok, false);
      assert.equal(body.status, 'not_ready');
      assert.equal(body.shuttingDown, true);
      assert.deepEqual(body.errors, ['server: shutting down']);
    }
    // Readiness short-circuits without probing downstream dependencies once shutdown begins.
    assert.equal(dbChecks, 1);

    const liveDuringDrain = await app.request('/api/health/live');
    assert.equal(liveDuringDrain.status, 200);
    assert.equal(liveDuringDrain.headers.get('connection'), 'close');
  });
});

// ---------------------------------------------------------------------------
// 2. Dual-Mode Auth, OAuth 2.1 Discovery, Bearer-Only /mcp & Welcome Bootstrap
// ---------------------------------------------------------------------------

describe('Cloud API Entrypoint — Auth Isolation & First-Access Welcome Bootstrap', () => {
  it('offers workspace media and owned games to external OpenGame clients independently of Pilot', async (t) => {
    const { app, authStore, config, db, gateway, eventBus, storage, library } = createApiFixture({ config: { APP_PRODUCT: 'opengame', AUTH_MODE: 'oidc' } });
    const names = ['openmotion_media_use', 'openmotion_assets_use', 'get_balance_and_plans', 'create_topup_checkout', 'opendesign_project_read', 'opendesign_project_write', 'opendesign_file_read', 'opendesign_file_write', 'opendesign_studio_action', 'opendesign_verify', 'opendesign_present', 'opendesign_catalog'];
    for (const path of ['/api/health', '/motion-api/health']) {
      const health = await (await app.request(path)).json();
      assert.equal(health.mcp.protocol, 1);
      assert.deepEqual(health.mcp.tools.toSorted(), names.toSorted());
    }
    const authorizationUrl = `${config.OIDC_ISSUER}/authorize`;
    t.mock.method(OidcService.prototype, 'startLogin', async () => ({ authorizationUrl, state: 'state', txCookieValue: 'test-login' }));
    const login = await app.request('/auth/login');
    assert.equal(login.status, 302);
    assert.equal(login.headers.get('location'), authorizationUrl);
    const userId = config.DEV_USER_ID;
    const workspaceId = config.DEV_WORKSPACE_ID;
    authStore.seedWorkspace({ userId, workspaceId, oidcSub: 'game-creator', role: 'owner', slug: 'game', name: 'Game' });
    const session = await createBrowserSession(authStore, { userId, workspaceId });
    const cookie = `${SESSION_COOKIE_NAME}=${session.token}`;
    for (const path of ['/install.md', '/connect/guide', '/connect/config?host=codex']) {
      const response = await app.request(path);
      assert.equal(response.status, 200);
      assert.ok((await response.text()).includes(config.APP_PUBLIC_ORIGIN + '/mcp'));
    }
    const resource = await (await app.request('/.well-known/oauth-protected-resource/mcp')).json();
    assert.deepEqual(resource.scopes_supported, ['mcp:tools', 'assets:read', 'media:generate', 'projects:read', 'projects:write', 'assets:write']);
    assert.equal((await app.request('/mcp', { method: 'POST' })).status, 401);
    const redirectUri = 'http://127.0.0.1:43877/callback';
    const registration = await app.request('/oauth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Media client', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' }),
    });
    assert.equal(registration.status, 201);
    const { client_id } = await registration.json();
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const authorization = new URLSearchParams({
      client_id, redirect_uri: redirectUri, response_type: 'code', code_challenge: codeChallenge,
      code_challenge_method: 'S256', resource: resource.resource,
    });
    const consent = await app.request('/oauth/authorize?' + authorization, { headers: { Cookie: cookie } });
    const consentPage = await consent.text();
    assert.match(consentPage, /创建和修改我的游戏/);
    assert.match(consentPage, /上传图片到此工作区的素材库/);
    assert.match(consentPage, /assets:write · PNG, JPEG, WebP, GIF · ≤ 16 MiB/);
    assert.match(consentPage, /停止分享/);
    const consentToken = /name="consent_token" value="([^"]+)"/.exec(consentPage)?.[1];
    assert.ok(consentToken);
    const approval = await app.request('/oauth/authorize', {
      method: 'POST', headers: { Cookie: cookie, Origin: config.APP_PUBLIC_ORIGIN },
      body: new URLSearchParams({ ...Object.fromEntries(authorization), decision: 'approve', consent_token: consentToken }),
    });
    assert.equal(approval.status, 302);
    const code = new URL(approval.headers.get('location')!).searchParams.get('code')!;
    const token = await app.request('/oauth/token', { method: 'POST', body: new URLSearchParams({
      grant_type: 'authorization_code', redirect_uri: redirectUri, code_verifier: codeVerifier, client_id, code,
    }) });
    assert.equal(token.status, 200);
    const credentials = await token.json();
    assert.equal(credentials.scope, resource.scopes_supported.join(' '));
    const headers: Record<string, string> = {
      Authorization: `Bearer ${credentials.access_token}`, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json',
    };
    assert.equal((await app.request('/motion-api/projects', { headers })).status, 401);
    let id = 0;
    const rpc = (method: string, params: unknown) => app.request('/mcp', {
      method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'media-client', version: '1' } });
    assert.equal(init.status, 200);
    headers['Mcp-Session-Id'] = init.headers.get('mcp-session-id')!;
    const listed = (await (await rpc('tools/list', {})).json()).result.tools;
    assert.deepEqual(listed.map((tool: { name: string }) => tool.name).sort(), names.toSorted());
    const invoke = async (name: string, action: string, args: Record<string, unknown> = {}) =>
      (await (await rpc('tools/call', { name, arguments: { action, ...args } })).json()).result;
    await verifyMediaDiscovery(listed, invoke);
    assert.equal((await invoke('openmotion_get_project', 'get')).isError, true);
    const models = await invoke('openmotion_media_use', 'models');
    const createdJobIds: string[] = [];
    for (const [modality, model] of [
      ['image', 'opendesign:mock-image-1'], ['video', 'opendesign:mock-video-1'], ['audio', 'opendesign:mock-music-1'],
    ]) {
      assert.ok(models.structuredContent.models.some((model: { modality: string }) => model.modality === modality));
      const generated = await invoke('openmotion_assets_use', 'generate', {
        requestId: `external-${modality}`, model, modality, prompt: 'A yellow flower',
      });
      assert.ok(!generated.isError, JSON.stringify(generated));
      const jobId = generated.structuredContent.jobId ?? generated.structuredContent.job?.id;
      assert.ok(jobId);
      createdJobIds.push(jobId);
      await processMediaGenerateJob({ db, storage, library, eventBus, gateway, logger: SILENT_LOGGER,
        workerId: 'external-media', generateThumbnailBuffer: async () => null,
      }, 'generate_media', { jobId, workspaceId });
      const completed = await invoke('openmotion_assets_use', 'status', { jobId });
      assert.ok(!completed.isError);
      const savedJob = completed.structuredContent.job ?? completed.structuredContent;
      assert.equal(savedJob.state, 'completed');
      const [asset] = savedJob.libraryAssets;
      const saved = await invoke('openmotion_assets_use', 'get', { assetId: asset.assetId });
      assert.ok(!saved.isError);
      const read = await invoke('openmotion_assets_use', 'read', {
        assetId: asset.assetId, versionId: asset.versionId,
      });
      assert.ok(!read.isError, JSON.stringify(read));
      // The pinned version's preview reaches the Agent as native media content, not as a download link alone.
      const media = read.content.filter((item: { type: string }) => item.type === (modality === 'audio' ? 'audio' : 'image'));
      assert.equal(media.length, 1, modality);
      assert.equal(Buffer.from(media[0].data, 'base64').toString(), `preview-of-${asset.versionId}`);
      const file = read.structuredContent;
      const download = await app.request(file.url, { headers: { Authorization: headers.Authorization } });
      assert.equal(download.status, 200);
      assert.equal(createHash('sha256').update(Buffer.from(await download.arrayBuffer())).digest('hex'), file.sha256);
    }
    assert.equal((await app.request('/auth/me', { headers: { Cookie: cookie } })).status, 200);
    for (const path of ['/motion-api/account/integration', '/motion-api/integration', '/api/integration']) {
      const res = await app.request(path, { headers: { Cookie: cookie } });
      assert.equal(res.status, 200, path);
      const info = await res.json();
      assert.ok(isIntegrationInfo(info));
      assert.equal(info.workspaceId, workspaceId);
      assert.equal(info.transport.type, 'streamable-http');
      assert.deepEqual(info.tools.map((tool: { name: string }) => tool.name).sort(), names.toSorted());
    }

    const call = (headers: Record<string, string>) => app.request('/motion-api/phase1/call', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ name: 'openmotion_assets_use', arguments: { action: 'jobs' } }),
    });
    assert.equal((await call({})).status, 401);
    const jobs = await call({ Cookie: cookie, Origin: config.APP_PUBLIC_ORIGIN });
    assert.equal(jobs.status, 200);
    assert.deepEqual(new Set((await jobs.json()).jobs.map((job: { id: string }) => job.id)), new Set(createdJobIds));
  });


  it('keeps Pilot turn credentials separate from external media clients', async () => {
    const secret = 'p'.repeat(40);
    const { app } = createApiFixture({
      config: { APP_PRODUCT: 'opengame', AUTH_MODE: 'oidc', PILOT_OAUTH_CLIENT_ID: 'amr-pilot', PILOT_OAUTH_CLIENT_SECRET: secret },
    });
    const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
    const refresh = await app.request('/oauth/token', {
      method: 'POST',
      headers: { ...form, Authorization: `Basic ${Buffer.from(`amr-pilot:${secret}`).toString('base64')}` },
      body: 'grant_type=refresh_token&refresh_token=og_ptr_garbage',
    });
    assert.equal(refresh.status, 400);
    assert.equal((await refresh.json()).error, 'invalid_grant');

    const other = await app.request('/oauth/token', {
      method: 'POST', headers: form, body: 'grant_type=refresh_token&refresh_token=x&client_id=someone-else',
    });
    assert.equal(other.status, 401);
    assert.equal((await other.json()).error, 'invalid_client');

    const mcp = await app.request('/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer og_ptt_garbage', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(mcp.status, 401, 'the turn token is checked, not refused as an external Agent');
    assert.notEqual((await mcp.json()).code, 'EXTERNAL_AGENT_UNAVAILABLE');
  });

  for (const enabled of [true, false]) {
    it(`keeps integration tool names consistent with HTML Explore ${enabled ? 'on' : 'off'}`, async () => {
      const unexpectedTicketAccess = () => { throw new Error('Discovery should not access upload tickets'); };
      const { app } = createApiFixture({
        config: { HTML_COMMUNITY_ENABLED: String(enabled), S3_BUCKET: 'test-bucket' },
        deps: { chatTickets: { set: unexpectedTicketAccess, get: unexpectedTicketAccess, getdel: unexpectedTicketAccess } },
      });

      async function toolNames(path: string) {
        const res = await app.request(path);
        assert.equal(res.status, 200, path);
        const info: IntegrationInfo = await res.json();
        assert.ok(isIntegrationInfo(info));
        return info.tools.map(tool => tool.name);
      }

      const publicTools = await toolNames('/connect/integration');
      assert.equal(publicTools.includes('opendesign_publish'), enabled);
      assert.deepEqual(await toolNames(apiUrl('account/integration')), publicTools);
      assert.deepEqual(await toolNames(apiUrl('integration')), publicTools);
    });
  }

  it('enforces AUTH_MODE=oidc on protected APIs, rejects browser cookie on /mcp, and accepts PAT Bearer', async () => {
    const fixture = createApiFixture({ config: { AUTH_MODE: 'oidc' } });
    const { app, authStore, pgClient } = fixture;

    // Unauthenticated API requests -> 401
    for (const url of [
      '/motion-api/projects',
      '/api/projects',
      `/api/media-jobs/${randomUUID()}/progress`,
      '/motion-api/models',
      '/motion-api/models/defaults',
      '/motion-api/account/summary',
      '/motion-api/integration',
      `/motion-api/project-archives/${randomUUID()}/file`,
    ]) {
      const res = await app.request(url);
      assert.equal(res.status, 401, `expected 401 for unauthenticated ${url}`);
    }

    // Public read-only model catalog & status for guest parameter preview (no defaults or billing leaked)
    const publicCatalogRes = await app.request('/motion-api/models/catalog');
    assert.equal(publicCatalogRes.status, 200);
    // The same URL answers guests and signed-in users, so shared caches must vary and not store it.
    assert.equal(publicCatalogRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(publicCatalogRes.headers.get('vary'), 'Cookie, Authorization');
    const publicCatalog = (await publicCatalogRes.json()) as {
      defaults?: Record<string, unknown>;
      models?: Array<{ modality?: string }>;
    };
    assert.deepEqual(publicCatalog.defaults, {});
    assert.ok(Array.isArray(publicCatalog.models) && publicCatalog.models.length > 0);
    assert.ok(publicCatalog.models.some((m) => m.modality === 'image'));
    assert.ok(publicCatalog.models.some((m) => m.modality === 'video'));
    assert.ok(publicCatalog.models.some((m) => m.modality === 'audio'));

    const publicStatusRes = await app.request('/motion-api/models/status');
    assert.equal(publicStatusRes.status, 200);
    assert.equal(publicStatusRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(publicStatusRes.headers.get('vary'), 'Cookie, Authorization');
    const publicStatus = (await publicStatusRes.json()) as {
      providers?: Array<Record<string, unknown>>;
    };
    assert.ok(Array.isArray(publicStatus.providers) && publicStatus.providers.length >= 1);
    assert.equal('plan' in publicStatus.providers[0]!, false);
    assert.equal('hasBalance' in publicStatus.providers[0]!, false);

    // Public read-only cloud MCP discovery, install guide & connect routes work without authentication (no workspaceId leaked)
    const publicIntegrationRes = await app.request('/connect/integration?product=opengame', {
      headers: { 'X-OpenMotion-Product': 'opengame' },
    });
    assert.equal(publicIntegrationRes.status, 200);
    const publicIntegration = (await publicIntegrationRes.json()) as {
      workspaceId?: string;
      dataDirectory?: string;
      transport?: { type?: string; url?: string };
    };
    assert.equal(publicIntegration.workspaceId, undefined);
    assert.equal(publicIntegration.dataDirectory, '');
    assert.equal(publicIntegration.transport?.type, 'streamable-http');
    assert.equal(publicIntegration.transport?.url, 'https://motion.example.test/mcp');

    const publicGuideAgentRes = await app.request('/connect/guide?host=mcp');
    assert.equal(publicGuideAgentRes.status, 200);
    assert.match(publicGuideAgentRes.headers.get('content-type') ?? '', /^text\/markdown/);
    assert.match(publicGuideAgentRes.headers.get('vary') ?? '', /\bAccept\b/i);
    const publicGuideAgentBody = await publicGuideAgentRes.text();
    assert.ok(publicGuideAgentBody.includes('https://motion.example.test/mcp'));
    assert.ok(publicGuideAgentBody.includes('Mode B (task-driven handoff)'));

    const publicGuideBrowserRes = await app.request('/connect/guide?host=codex', {
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });
    assert.equal(publicGuideBrowserRes.status, 302);
    assert.equal(
      publicGuideBrowserRes.headers.get('location'),
      '/mcp-setup?host=codex&utm_source=local_agent&utm_medium=connect_guide&utm_campaign=codex&utm_content=connect_guide',
    );
    assert.match(publicGuideBrowserRes.headers.get('vary') ?? '', /\bAccept\b/i);
    assert.equal(publicGuideBrowserRes.headers.get('cache-control'), 'no-store');

    const workbuddyGuideBrowserRes = await app.request('/connect/guide?host=workbuddy', {
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });
    assert.equal(workbuddyGuideBrowserRes.status, 302);
    assert.equal(
      workbuddyGuideBrowserRes.headers.get('location'),
      '/mcp-setup?host=codex&utm_source=local_agent&utm_medium=connect_guide&utm_campaign=workbuddy&utm_content=connect_guide',
    );

    const publicConfigRes = await app.request('/connect/config?host=codex');
    assert.equal(publicConfigRes.status, 200);
    assert.match(await publicConfigRes.text(), /https:\/\/motion\.example\.test\/mcp/);

    // Unauthenticated /mcp distinguishes Agent instructions from human setup help.
    const unauthMcpRes = await app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assert.equal(unauthMcpRes.status, 401);
    const unauthMcpBody = (await unauthMcpRes.json()) as {
      authGuidance?: {
        preferred?: string; installGuideUrl?: string; installGuideAudience?: string;
        connectPageUrl?: string; postAuthorizationInstructions?: string;
      };
    };
    assert.equal(unauthMcpBody.authGuidance?.preferred, 'oauth2.1');
    assert.equal(unauthMcpBody.authGuidance?.installGuideUrl, 'https://motion.example.test/install.md');
    assert.equal(unauthMcpBody.authGuidance?.installGuideAudience, 'agent');
    assert.equal(unauthMcpBody.authGuidance?.connectPageUrl, 'https://motion.example.test/mcp-setup');
    assert.match(unauthMcpBody.authGuidance?.postAuthorizationInstructions ?? '', /a new chat in this client/);
    assert.doesNotMatch(unauthMcpBody.authGuidance?.postAuthorizationInstructions ?? '', /\bCodex\b/);

    // OAuth 2.1 discovery endpoints are public
    const prmRes = await app.request('/.well-known/oauth-protected-resource');
    assert.equal(prmRes.status, 200);
    const prm = (await prmRes.json()) as { resource: string; authorization_servers: string[] };
    assert.equal(prm.resource, 'https://motion.example.test/mcp');
    assert.ok(prm.authorization_servers.length >= 1);

    const asMetaRes = await app.request('/.well-known/oauth-authorization-server');
    assert.equal(asMetaRes.status, 200);

    // Provision an OIDC user + workspace
    const userId = randomUUID();
    const workspaceId = randomUUID();
    authStore.seedWorkspace({
      workspaceId,
      userId,
      oidcSub: 'oidc-sub-integration-1',
      email: 'creator@example.test',
      displayName: 'Creator One',
      role: 'owner',
      slug: 'creator-ws',
      name: 'Creator Workspace',
    });
    pgClient.seed('workspaces', {
      id: workspaceId,
      slug: 'creator-ws',
      name: 'Creator Workspace',
      owner_user_id: userId,
      active_project_id: null,
      default_models: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    // Browser session cookie works on product & Studio APIs
    const browserSession = await createBrowserSession(authStore, { userId, workspaceId });
    const projectsRes = await app.request('/motion-api/projects', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${browserSession.token}` },
    });
    assert.equal(projectsRes.status, 200);

    // First-access welcome bootstrap ran exactly once for workspaceId and cached for subsequent requests
    assert.deepEqual(fixture.welcomeCalls, [workspaceId]);
    const secondRes = await app.request('/motion-api/account/summary', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${browserSession.token}` },
    });
    assert.equal(secondRes.status, 200);
    assert.deepEqual(fixture.welcomeCalls, [workspaceId]);

    // Browser cookie is STRICTLY REJECTED on /mcp (RFC 9728 Bearer challenge)
    const mcpCookieRes = await app.request('/mcp', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${browserSession.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assert.equal(mcpCookieRes.status, 401);
    assert.match(
      mcpCookieRes.headers.get('www-authenticate') ?? '',
      /Bearer\s+resource_metadata="https:\/\/motion\.example\.test\/\.well-known\/oauth-protected-resource\/mcp"/,
    );

    // PAT Bearer token succeeds on /mcp AND /motion-api/projects
    const ownerAuth: AuthContext = {
      workspaceId,
      userId,
      role: 'owner',
      scopes: [...DEFAULT_PAT_SCOPES],
      authMode: 'oidc',
      authMethod: 'session_cookie',
    };
    const writeOnly = await createPat(authStore, ownerAuth, { name: 'Write only', scopes: ['projects:write'] });
    for (const resource of ['projects', 'sessions']) {
      const restricted = await app.request(`/motion-api/${resource}/${randomUUID()}/open?view=editor`, {
        method: 'POST', headers: { Authorization: `Bearer ${writeOnly.token}` },
      });
      assert.equal(restricted.status, 403);
      assert.equal((await restricted.json()).code, 'INSUFFICIENT_SCOPE');
    }
    const createdPat = await createPat(authStore, ownerAuth, {
      name: 'Integration Test PAT',
      scopes: [...DEFAULT_PAT_SCOPES],
    });

    const mcpPatRes = await app.request('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${createdPat.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'integration-test', version: '1.0.0' },
        },
      }),
    });
    assert.equal(mcpPatRes.status, 200);
    assert.ok(mcpPatRes.headers.get('mcp-session-id'));
  });

  it('survives unsynced welcome template (NOT_FOUND) gracefully during AUTH_MODE=dev workspace access', async () => {
    const fixture = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    fixture.setWelcomeThrowNotFound(true);

    const res = await fixture.app.request('/motion-api/projects');
    assert.equal(res.status, 200);
    assert.equal(fixture.welcomeCalls.length, 1);

    // Since welcome template was not synced, it was NOT cached as bootstrapped.
    fixture.setWelcomeThrowNotFound(false);
    const res2 = await fixture.app.request('/motion-api/projects');
    assert.equal(res2.status, 200);
    assert.equal(fixture.welcomeCalls.length, 2);

    // Once bootstrapped, subsequent requests hit the in-memory cache.
    const res3 = await fixture.app.request('/motion-api/projects');
    assert.equal(res3.status, 200);
    assert.equal(fixture.welcomeCalls.length, 2);
  });
});

// ---------------------------------------------------------------------------
// 3. End-to-End Wired Product + Diskless Studio + Streamable HTTP /mcp
// ---------------------------------------------------------------------------

describe('Cloud API Entrypoint — End-to-End Product, Studio & Streamable HTTP /mcp', () => {
  it('creates a project, edits via /mcp, reads via Diskless Studio, and enforces MCP limits & P2 codes', async () => {
    const { app, config, pgClient } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const mcpHeaders = {
      Authorization: `Bearer ${config.DEV_PAT}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };

    // 1. Create a project via /motion-api/projects
    const createRes = await app.request('/motion-api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Cloud API E2E Video' }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      projectId: string;
      title: string;
      revision: string;
      versionId: string;
    };
    const projectId = created.projectId;
    assert.ok(projectId);
    assert.equal(created.title, 'Cloud API E2E Video');
    assert.ok(created.revision);
    assert.ok(created.versionId);

    // 2. Verify Diskless Studio sees the project and serves index.html with ETag
    const studioListRes = await app.request('/api/projects');
    assert.equal(studioListRes.status, 200);
    const studioList = (await studioListRes.json()) as { projects: Array<{ id: string }> };
    assert.ok(studioList.projects.some((p) => p.id === projectId));

    const indexRes = await app.request(`/api/projects/${projectId}/files/index.html`);
    assert.equal(indexRes.status, 200);
    assert.ok(indexRes.headers.get('etag'));
    const indexHtml = await indexRes.text();
    assert.match(indexHtml, /<html/i);

    // 3. Initialize Streamable HTTP MCP session
    const initRes = await app.request('/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'api-e2e-client', version: '1.0.0' },
        },
      }),
    });
    assert.equal(initRes.status, 200);
    const sessionId = initRes.headers.get('mcp-session-id');
    assert.ok(sessionId, 'Mcp-Session-Id header must be issued on initialize');

    const callMcp = async (id: number, method: string, params: Record<string, unknown> = {}) => {
      const res = await app.request('/mcp', {
        method: 'POST',
        headers: { ...mcpHeaders, 'Mcp-Session-Id': sessionId },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      });
      assert.equal(res.status, 200, `MCP ${method} expected 200, got ${res.status}`);
      return (await res.json()) as {
        jsonrpc: string;
        id: number;
        result?: Record<string, unknown>;
        error?: { code: number; message: string };
      };
    };

    // 4. tools/list must advertise all 23 registered domain openmotion_* tools
    const listPayload = await callMcp(2, 'tools/list');
    const tools = (listPayload.result?.tools ?? []) as Array<{
      name: string;
      description: string;
      inputSchema: { properties: { action?: { enum: string[] }; sourcePath?: unknown } };
    }>;
    assert.deepEqual(tools.map(tool => tool.name), [
      ...cloudPhase1Tools(config.APP_PUBLIC_ORIGIN).map(tool => tool.name),
      'get_balance_and_plans',
      'create_topup_checkout',
    ]);
    assert.equal(tools.length, 25);
    const archiveTool = tools.find(tool => tool.name === 'openmotion_project_archive');
    assert.ok(archiveTool);
    assert.deepEqual(archiveTool.inputSchema.properties.action?.enum, ['export']);
    assert.equal(archiveTool.inputSchema.properties.sourcePath, undefined);
    assert.doesNotMatch(archiveTool.description, /sourcePath|local ZIP path/);
    assert.ok(archiveTool.description.includes(`POST ${config.APP_PUBLIC_ORIGIN}/motion-api/project-archives/import`));
    assert.match(archiveTool.description, /projects:write/);
    assert.match(archiveTool.description, /projects:read/);

    const legacyArchive = await callMcp(21, 'tools/call', {
      name: 'openmotion_project_archive',
      arguments: { action: 'import', requestId: 'archive-legacy', sourcePath: '/tmp/project.zip' },
    });
    assert.equal(legacyArchive.result?.isError, true);
    const legacyError = (legacyArchive.result?.structuredContent as {
      error: { status: number; details: { legacyCode: string } };
    }).error;
    assert.equal(legacyError.status, 400);
    assert.equal(legacyError.details.legacyCode, 'LOCAL_PATH_UNSUPPORTED_IN_CLOUD');
    assert.ok(JSON.stringify(legacyArchive.result).includes(`POST ${config.APP_PUBLIC_ORIGIN}/motion-api/project-archives/import`));
    const transcriptGuide = tools.find(tool => tool.name === 'openmotion_assets_use')?.description;
    assert.ok(transcriptGuide);
    assert.match(transcriptGuide, /Cloud ASR submit\/status is unavailable/);
    assert.match(transcriptGuide, /your own execution environment[\s\S]+ffmpeg[\s\S]+speech-to-text[\s\S]+caption_add/);

    // MCP discovery returns the whole index, including entries beyond Studio's page limit.
    const templateIds = Array.from({ length: 501 }, (_, i) => `mcp-template-${i}`);
    for (const [sortOrder, id] of templateIds.entries()) {
      pgClient.seed('catalog_templates', {
        id, kind: 'builtin', sort_order: sortOrder, catalog_version: 'mcp-e2e',
        metadata: { title: id }, updated_at: new Date().toISOString(),
      });
    }
    const catalog = await callMcp(20, 'tools/call', { name: 'openmotion_list_templates', arguments: {} });
    assert.equal(catalog.result?.isError, undefined);
    const index = catalog.result?.structuredContent as {
      catalogVersion: string; total: number; templates: Array<{ id: string }>;
    };
    assert.equal(index.catalogVersion, 'mcp-e2e');
    assert.equal(index.total, templateIds.length);
    assert.deepEqual(index.templates.map(template => template.id), templateIds);

    // 5. openmotion_get_project (without projectId) lists workspace projects including our created one
    const listProjectsRes = await callMcp(3, 'tools/call', {
      name: 'openmotion_get_project',
      arguments: {},
    });
    assert.equal(listProjectsRes.result?.isError, undefined);
    const listStructured = listProjectsRes.result?.structuredContent as {
      projects: Array<{ projectId?: string; id?: string }>;
    };
    assert.ok(listStructured.projects.some((p) => (p.projectId ?? p.id) === projectId));

    // 6. openmotion_edit_project writes notes.txt and advances revision
    const editRes = await callMcp(4, 'tools/call', {
      name: 'openmotion_edit_project',
      arguments: {
        projectId,
        requestId: 'req-e2e-edit-1',
        expectedRevision: created.revision,
        expectedVersionId: created.versionId,
        summary: 'Add integration test notes',
        files: [{ path: 'notes.txt', content: 'Hello from cloud MCP' }],
      },
    });
    assert.equal(editRes.result?.isError, undefined);
    const editStructured = editRes.result?.structuredContent as {
      revision: string;
      version: { versionId: string; versionNumber: number };
    };
    assert.notEqual(editStructured.revision, created.revision);
    assert.ok(editStructured.version.versionNumber >= 2);

    // 6b. Regression: openmotion_edit_project MUST enforce optimistic locking on assetNames-only edits
    const staleRevAssetNames = await callMcp(41, 'tools/call', {
      name: 'openmotion_edit_project',
      arguments: {
        projectId,
        requestId: 'req-e2e-asset-names-stale-rev',
        expectedRevision: '0'.repeat(64),
        expectedVersionId: editStructured.version.versionId,
        assetNames: [{ path: 'assets/hero.png', name: 'Hero Frame' }],
      },
    });
    assert.equal(staleRevAssetNames.result?.isError, true);
    assert.equal(
      (staleRevAssetNames.result?.structuredContent as { error: { code: string } }).error.code,
      'VERSION_CONFLICT',
    );

    const staleVerAssetNames = await callMcp(42, 'tools/call', {
      name: 'openmotion_edit_project',
      arguments: {
        projectId,
        requestId: 'req-e2e-asset-names-stale-ver',
        expectedRevision: editStructured.revision,
        expectedVersionId: randomUUID(),
        assetNames: [{ path: 'assets/hero.png', name: 'Hero Frame' }],
      },
    });
    assert.equal(staleVerAssetNames.result?.isError, true);
    assert.equal(
      (staleVerAssetNames.result?.structuredContent as { error: { code: string } }).error.code,
      'VERSION_CONFLICT',
    );

    const validAssetNames = await callMcp(43, 'tools/call', {
      name: 'openmotion_edit_project',
      arguments: {
        projectId,
        requestId: 'req-e2e-asset-names-ok',
        expectedRevision: editStructured.revision,
        expectedVersionId: editStructured.version.versionId,
        assetNames: [{ path: 'assets/hero.png', name: 'Hero Frame' }],
      },
    });
    assert.equal(validAssetNames.result?.isError, undefined);
    const assetNamesStructured = validAssetNames.result?.structuredContent as { revision: string };
    assert.notEqual(assetNamesStructured.revision, editStructured.revision);

    // 7. openmotion_get_project reads back notes.txt written via MCP
    const readRes = await callMcp(5, 'tools/call', {
      name: 'openmotion_get_project',
      arguments: { projectId, file: { path: 'notes.txt' } },
    });
    assert.equal(readRes.result?.isError, undefined);
    const readStructured = readRes.result?.structuredContent as {
      file?: { content?: string };
      content?: string;
    };
    assert.equal(readStructured.file?.content ?? readStructured.content, 'Hello from cloud MCP');

    // 8. openmotion_media_use(models) returns MockModelGateway models
    const mediaModels = await callMcp(6, 'tools/call', {
      name: 'openmotion_media_use',
      arguments: { action: 'models' },
    });
    assert.equal(mediaModels.result?.isError, undefined);
    const mediaStructured = mediaModels.result?.structuredContent as {
      provider: string;
      models: unknown[];
    };
    assert.equal(mediaStructured.provider, 'opendesign');
    assert.ok(Array.isArray(mediaStructured.models) && mediaStructured.models.length > 0);

    // 9. openmotion_list_skills & openmotion_open_preview(templates)
    const skillsRes = await callMcp(7, 'tools/call', {
      name: 'openmotion_list_skills',
      arguments: {},
    });
    assert.equal(skillsRes.result?.isError, undefined);

    const previewRes = await callMcp(8, 'tools/call', {
      name: 'openmotion_open_preview',
      arguments: { target: 'templates' },
    });
    assert.equal(previewRes.result?.isError, undefined);
    const previewStructured = previewRes.result?.structuredContent as {
      url?: string;
      previewUrl?: string;
    };
    assert.ok(
      (previewStructured.url ?? previewStructured.previewUrl ?? '').startsWith(
        'https://motion.example.test/',
      ),
    );
    const templatesPreviewUrl = new URL(previewStructured.url ?? previewStructured.previewUrl ?? '');
    assert.equal(templatesPreviewUrl.searchParams.get('utm_source'), 'local_agent');
    assert.equal(templatesPreviewUrl.searchParams.get('utm_medium'), 'mcp');
    assert.equal(templatesPreviewUrl.searchParams.get('utm_content'), 'templates');

    // 9b. openmotion_open_preview(providers) aligns with CLOUD_P1_FEATURES.modelProviders gate
    const providersPreviewRes = await callMcp(801, 'tools/call', {
      name: 'openmotion_open_preview',
      arguments: { target: 'providers', entry: 'agent_media_upgrade_free' },
    });
    assert.equal(providersPreviewRes.result?.isError, undefined);
    const providersPreview = providersPreviewRes.result?.structuredContent as {
      previewUrl: string;
      previewHandoff: { previewUrl: string; instructions: string };
    };
    const providersPreviewUrl = new URL(providersPreview.previewUrl);
    assert.equal(providersPreview.previewHandoff.previewUrl, providersPreview.previewUrl);
    assert.equal(providersPreviewUrl.pathname, '/settings/models');
    assert.equal(providersPreviewUrl.searchParams.get('entry_from'), 'agent_media_upgrade_free');
    assert.equal(providersPreviewUrl.searchParams.get('embed'), '1');
    assert.equal(providersPreviewUrl.searchParams.get('provider'), null);
    assert.equal(providersPreviewUrl.searchParams.get('utm_source'), 'local_agent');
    assert.equal(providersPreviewUrl.searchParams.get('utm_medium'), 'mcp');
    assert.equal(providersPreviewUrl.searchParams.get('utm_content'), 'providers');
    assert.match(providersPreview.previewHandoff.instructions, /Verify that Default models is visible/);
    assert.match(providersPreview.previewHandoff.instructions, /Settings > Account/);
    assert.match(providersPreview.previewHandoff.instructions, /Subscription & usage/);
    assert.doesNotMatch(providersPreview.previewHandoff.instructions, /Model providers is visible/);
    assert.doesNotMatch(providersPreview.previewHandoff.instructions, /save or replace their OpenDesign Cloud/);

    // 10. Legacy sourcePath on openmotion_import_assets -> LOCAL_PATH_UNSUPPORTED_IN_CLOUD
    const legacyImport = await callMcp(9, 'tools/call', {
      name: 'openmotion_import_assets',
      arguments: {
        projectId,
        requestId: 'req-e2e-legacy-import',
        items: [{ itemId: 'item-1', sourcePath: '/tmp/local-file.png' }],
      },
    });
    assert.equal(legacyImport.result?.isError, true);
    const legacyStructured = legacyImport.result?.structuredContent as { error: { code: string } };
    assert.equal(legacyStructured.error.code, 'LOCAL_PATH_UNSUPPORTED_IN_CLOUD');

    // 11. P2 deferred MCP tools return structured FEATURE_DEFERRED_P2
    const designRes = await callMcp(10, 'tools/call', {
      name: 'openmotion_design_project',
      arguments: { action: 'list' },
    });
    assert.equal(designRes.result?.isError, true);
    assert.equal(
      (designRes.result?.structuredContent as { error: { code: string } }).error.code,
      'FEATURE_DEFERRED_P2',
    );

    const commentsRes = await callMcp(11, 'tools/call', {
      name: 'openmotion_manage_project',
      arguments: { action: 'comments', projectId },
    });
    assert.equal(commentsRes.result?.isError, true);
    assert.equal(
      (commentsRes.result?.structuredContent as { error: { code: string } }).error.code,
      'FEATURE_DEFERRED_P2',
    );

    // 12. MCP_MAX_BODY_BYTES limit enforcement (413)
    const smallLimitFixture = createApiFixture({
      config: { AUTH_MODE: 'dev', MCP_MAX_BODY_BYTES: '1048576' },
    });
    const oversizedRes = await smallLimitFixture.app.request('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${smallLimitFixture.config.DEV_PAT}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', pad: 'x'.repeat(1_050_000) }),
    });
    assert.equal(oversizedRes.status, 413);

    // 13. DELETE /mcp tears down session cleanly
    const deleteRes = await app.request('/mcp', {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${config.DEV_PAT}`,
        'Mcp-Session-Id': sessionId,
      },
    });
    assert.equal(deleteRes.status, 204);
  });
});

// ---------------------------------------------------------------------------
// 4. Models, Account, Catalog, Integration, Environment & P2 Deferred Routes
// ---------------------------------------------------------------------------

describe('Cloud API Entrypoint — Models, Account, Catalog, Integration & P2 Routes', () => {
  it('lets guests browse free model catalog pages and previews while protecting workspace actions', async () => {
    const { app } = createApiFixture({ config: { APP_PRODUCT: 'opengame', AUTH_MODE: 'oidc' } });
    for (const prefix of ['/motion-api', '/cloud-api']) {
      const catalog = `${prefix}/model-catalog`;
      const search = `${catalog}/search?q=opengame-kits&dimension=3d`;
      const first = await app.request(search);
      assert.equal(first.status, 200);
      const { models, nextCursor } = await first.json() as { models: Array<{ id: string; provider: string; thumbnailUrl: string }>; nextCursor?: string };
      assert.ok(models.length > 0 && models.every(model => model.provider === 'opengame-kits'));
      assert.equal(typeof nextCursor, 'string');

      const next = await app.request(`${search}&cursor=${encodeURIComponent(nextCursor!)}`);
      assert.equal(next.status, 200);
      const secondPage = (await next.json() as { models: Array<{ id: string; provider: string }> }).models;
      assert.ok(secondPage.length > 0 && secondPage.every(model => models.every(firstModel => firstModel.id !== model.id)));
      assert.equal((await app.request(`${search}&cursor=invalid`)).status, 400);

      const preview = await app.request(models[0].thumbnailUrl.replace('/motion-api', prefix));
      assert.equal(preview.status, 200);
      assert.equal(preview.headers.get('content-type'), 'image/png');
      assert.deepEqual(Buffer.from(await preview.arrayBuffer()).subarray(0, 4), Buffer.from([137, 80, 78, 71]));
      assert.equal((await app.request(`${catalog}/kit-preview/vehicles/missing.png`)).status, 404);

      for (const action of ['import', 'acquire', 'open']) {
        assert.equal((await app.request(`${catalog}/${action}`, { method: 'POST' })).status, 401, action);
      }
    }
    assert.equal((await app.request('/motion-api/assets')).status, 401);
  });

  it('bounds per-client concurrent public catalog searches without starving other clients', async () => {
    const { app } = createApiFixture({ config: { APP_PRODUCT: 'opengame', AUTH_MODE: 'oidc', TRUST_PROXY_HOPS: '1' } });
    const originalFetch = globalThis.fetch;
    let releaseUpstream!: () => void;
    const upstreamGate = new Promise<void>(resolve => { releaseUpstream = resolve; });
    let pendingUpstream = 0;
    let upstreamReady!: () => void;
    const bothInFlight = new Promise<void>(resolve => { upstreamReady = resolve; });

    globalThis.fetch = (async () => {
      pendingUpstream += 1;
      if (pendingUpstream >= 2) upstreamReady();
      await upstreamGate;
      return new Response(JSON.stringify({ results: [], providers: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const req1 = app.request('/motion-api/model-catalog/search?q=concurrency-alpha-1&dimension=3d', {
        headers: { 'x-forwarded-for': '203.0.113.10' },
      });
      const req2 = app.request('/motion-api/model-catalog/search?q=concurrency-alpha-2&dimension=3d', {
        headers: { 'x-forwarded-for': '203.0.113.10' },
      });
      await bothInFlight;

      const thirdSameIp = await app.request('/motion-api/model-catalog/search?q=concurrency-alpha-3&dimension=3d', {
        headers: { 'x-forwarded-for': '203.0.113.10' },
      });
      assert.equal(thirdSameIp.status, 429);
      assert.equal(thirdSameIp.headers.get('retry-after'), '5');

      const otherClient = await app.request('/motion-api/model-catalog/search?q=opengame-kits&dimension=3d', {
        headers: { 'x-forwarded-for': '203.0.113.20' },
      });
      assert.equal(otherClient.status, 200);

      releaseUpstream();
      const [r1, r2] = await Promise.all([req1, req2]);
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
    } finally {
      releaseUpstream();
      globalThis.fetch = originalFetch;
    }
  });

  it('wires /motion-api/models, /motion-api/account, /motion-api/integration, catalog & P2 501 routes', async () => {
    const { app } = createApiFixture({ config: { AUTH_MODE: 'dev' } });

    const readModels = async (api: typeof app) => {
      const response = await api.request('/motion-api/models');
      assert.equal(response.status, 200);
      return await response.json() as { provider: string; mode: string; models: Array<{ id: string }> };
    };
    const modelsBody = await readModels(app);
    assert.equal(modelsBody.provider, 'opendesign');
    assert.equal(modelsBody.mode, 'mock');
    assert.ok(modelsBody.models.length > 0);

    const accountRes = await app.request('/motion-api/account/summary');
    assert.equal(accountRes.status, 200);
    const account = (await accountRes.json()) as {
      authenticated: boolean;
      modelGateway: { provider: string; mode: string };
    };
    assert.equal(account.authenticated, true);
    assert.equal(account.modelGateway.provider, 'opendesign');

    // Integration & connect endpoints
    const integrationRes = await app.request('/motion-api/integration');
    assert.equal(integrationRes.status, 200);
    const integration = (await integrationRes.json()) as {
      transport?: { type?: string; url?: string };
      tools?: unknown[];
    };
    assert.equal(integration.transport?.type, 'streamable-http');
    assert.equal(integration.transport?.url, 'https://motion.example.test/mcp');
    assert.equal(integration.tools?.length, 23);

    const cfgRes = await app.request('/connect/config?host=codex');
    assert.equal(cfgRes.status, 200);
    assert.match(await cfgRes.text(), /https:\/\/motion\.example\.test\/mcp/);

    const guideRes = await app.request('/connect/guide?host=codex');
    assert.equal(guideRes.status, 200);
    assert.match(guideRes.headers.get('content-type') ?? '', /^text\/markdown/);
    assert.match(await guideRes.text(), /https:\/\/motion\.example\.test\/mcp/);

    // Public catalog listing on BOTH /api/templates and /motion-api/templates
    const apiTemplatesRes = await app.request('/api/templates');
    assert.equal(apiTemplatesRes.status, 200);
    const motionTemplatesRes = await app.request('/motion-api/templates');
    assert.equal(motionTemplatesRes.status, 200);

    // Runtime & Diskless environment probes
    const runtimeRes = await app.request('/motion-api/runtime');
    assert.equal(runtimeRes.status, 200);
    assert.equal(((await runtimeRes.json()) as { mode: string }).mode, 'cloud-container');

    const ffmpegRes = await app.request('/api/environment/ffmpeg');
    assert.equal(ffmpegRes.status, 200);
    const ffmpeg = (await ffmpegRes.json()) as { available: boolean; workerCount?: number };
    assert.equal(ffmpeg.available, true);

    // Regression: /api/media-jobs/:jobId/progress has auth middleware wired (reaches handler -> 404, never 401)
    const mediaJobProgress = await app.request(`/api/media-jobs/${randomUUID()}/progress`);
    assert.equal(mediaJobProgress.status, 404);

    // Regression: createApiApp wires authCache into OpenDesignModelGateway when MODEL_GATEWAY_MODE=opendesign
    const cachedAuthCache = new InMemoryAuthCache();
    await cachedAuthCache.set(
      'om:gateway:models:global:anon',
      JSON.stringify([
        {
          id: 'opendesign:cached-image-1',
          provider: 'opendesign',
          modelId: 'cached-image-1',
          label: 'Cached Test Image',
          modality: 'image',
          mode: 'text-to-image',
          modes: ['text-to-image'],
          supportsImageReference: false,
          options: [],
        },
      ]),
      300,
    );
    const liveGwFixture = createApiFixture({
      config: {
        AUTH_MODE: 'dev',
        MODEL_GATEWAY_MODE: 'opendesign',
        OPENDESIGN_API_URL: 'https://api.opendesign.invalid',
        OPENDESIGN_S2S_API_KEY: 'ephemeral-test-s2s-key',
      },
      deps: {
        gateway: undefined,
        authCache: cachedAuthCache,
      },
    });
    const cachedModelsBody = await readModels(liveGwFixture.app);
    assert.equal(cachedModelsBody.mode, 'opendesign');
    assert.deepEqual(cachedModelsBody.models.map((m) => m.id), ['opendesign:cached-image-1']);

    const desktopGet = await app.request('/api/open-in-desktop');
    assert.equal(desktopGet.status, 200);
    assert.equal(((await desktopGet.json()) as { available: boolean }).available, false);

    const desktopPost = await app.request('/api/open-in-desktop', { method: 'POST' });
    assert.equal(desktopPost.status, 501);

    // Explicit P2 501 FEATURE_DEFERRED_P2 HTTP routes
    for (const [method, url] of [
      ['GET', '/motion-api/design/projects'],
      ['POST', '/motion-api/brand-kits'],
      ['GET', '/motion-api/transcripts'],
      ['GET', '/motion-api/review-comments'],
    ] as const) {
      const res = await app.request(url, { method });
      assert.equal(res.status, 501, `expected 501 for ${method} ${url}`);
      const body = (await res.json()) as { code: string };
      assert.equal(body.code, 'FEATURE_DEFERRED_P2');
    }

    // Cloud scenario bundle route validates UUID and returns 404 (not 501) for unknown bundle IDs.
    const missingBundleRes = await app.request('/motion-api/scenarios/bundles/test/file');
    assert.equal(missingBundleRes.status, 404);
    assert.deepEqual(await missingBundleRes.json(), { error: 'BUNDLE_NOT_FOUND' });

    // Conversations, games and Agent runtime directories need a data disk and the
    // native Node request, which app.request() does not provide (OPEND-5989).
    // `/cloud-api/games` reaches Cloud Bridge exactly like `/motion-api/games` (OPEND-5964).
    const withDataDisk = createApiFixture({ config: { APP_DATA_DIR: '/tmp/workspace-data' } });
    for (const fixtureApp of [app, withDataDisk.app]) {
      for (const url of [
        '/motion-api/games',
        '/cloud-api/games',
        '/motion-api/super-agent/chats',
        '/motion-api/agent-runtimes',
      ]) {
        const res = await fixtureApp.request(url);
        assert.equal(res.status, 503, `expected 503 for ${url}`);
        assert.equal(((await res.json()) as { code: string }).code, 'CLOUD_BRIDGE_UNAVAILABLE');
      }
    }

    // Play routes only fall through to Cloud Bridge when a data disk enables it; both prefixes stay in lockstep.
    for (const url of [
      '/motion-api/games/workspace-game-1/play/index.html',
      '/cloud-api/games/workspace-game-1/play/index.html',
    ]) {
      assert.equal((await app.request(url)).status, 404, `expected 404 without a data disk for ${url}`);
      const bridged = await withDataDisk.app.request(url);
      assert.equal(bridged.status, 503, `expected 503 with a data disk for ${url}`);
      assert.equal(((await bridged.json()) as { code: string }).code, 'CLOUD_BRIDGE_UNAVAILABLE');
    }

    // Static read-only Brand Kit catalog JSON remains available (200)
    const brandCatalogRes = await app.request('/motion-api/brand-kits/catalog');
    assert.equal(brandCatalogRes.status, 200);
    const brandCatalog = (await brandCatalogRes.json()) as { entries: unknown[] };
    assert.ok(Array.isArray(brandCatalog.entries));
  });
});

// ---------------------------------------------------------------------------
// 5. Static Design System, Read-Only GSAP Vendor, Studio Runtime & SPA Fallback
// ---------------------------------------------------------------------------

describe('Cloud API Entrypoint — Static Assets, Read-Only GSAP & API 404 vs SPA Fallback', () => {
  it('serves design-system assets, GSAP vendor bundle, runtime.js, inline-video.html, and separates API 404 from SPA fallback', async () => {
    const { app } = createApiFixture({ config: { AUTH_MODE: 'dev' } });

    const tokensRes = await app.request('/design-system/tokens.css');
    assert.equal(tokensRes.status, 200);
    assert.match(tokensRes.headers.get('content-type') ?? '', /^text\/css/);

    const fontRes = await app.request('/web/design-system/fonts/AlbertSans-VariableFont_wght.ttf');
    assert.equal(fontRes.status, 200);
    assert.equal(fontRes.headers.get('access-control-allow-origin'), '*');

    const woff2Res = await app.request('/web/design-system/fonts/AlbertSans-VariableFont_wght.woff2');
    assert.equal(woff2Res.status, 200);
    assert.equal(woff2Res.headers.get('access-control-allow-origin'), '*');

    const runtimeJsRes = await app.request('/api/runtime.js');
    assert.equal(runtimeJsRes.status, 200);
    assert.match(runtimeJsRes.headers.get('content-type') ?? '', /javascript/);

    const gsapRes = await app.request('/api/vendor/gsap/gsap.min.js');
    assert.equal(gsapRes.status, 200);
    assert.match(gsapRes.headers.get('content-type') ?? '', /javascript/);

    const gsapVersionedPluginRes = await app.request(
      '/api/vendor/gsap/gsap@3.15.0/dist/MotionPathPlugin.min.js',
    );
    assert.equal(gsapVersionedPluginRes.status, 200);
    assert.match(gsapVersionedPluginRes.headers.get('content-type') ?? '', /javascript/);

    const gsapTraversal = await app.request('/api/vendor/gsap/%2e%2e/%2e%2e/package.json');
    assert.ok(gsapTraversal.status === 400 || gsapTraversal.status === 404);

    const gsapVersionedTraversal = await app.request(
      '/api/vendor/gsap/gsap@3.15.0/dist/%2e%2e/%2e%2e/package.json',
    );
    assert.ok(gsapVersionedTraversal.status === 400 || gsapVersionedTraversal.status === 404);

    const hfConfigRes = await app.request('/__hyperframes_config');
    assert.equal(hfConfigRes.status, 200);
    const hfConfig = (await hfConfigRes.json()) as { diskless?: boolean };
    assert.equal(hfConfig.diskless, true);

    const inlineVideoJs = await app.request('/web/inline-video.js');
    assert.equal(inlineVideoJs.status, 200);
    assert.match(inlineVideoJs.headers.get('content-type') ?? '', /javascript/);

    const finalVideoComp = await app.request('/web/final-video-component.js');
    assert.equal(finalVideoComp.status, 200);
    assert.match(finalVideoComp.headers.get('content-type') ?? '', /javascript/);

    const mcpUiFragment = await app.request('/mcp-ui/template-recommendations/inline.fragment.html');
    assert.equal(mcpUiFragment.status, 200);
    assert.match(mcpUiFragment.headers.get('content-type') ?? '', /^text\/html/);

    // Unknown API paths MUST return JSON 404 (never SPA HTML)
    for (const apiPath of ['/api/does-not-exist', '/motion-api/does-not-exist']) {
      const res = await app.request(apiPath);
      assert.equal(res.status, 404, `expected 404 for ${apiPath}`);
      assert.match(res.headers.get('content-type') ?? '', /application\/json/);
      const body = (await res.json()) as { code: string };
      assert.equal(body.code, 'NOT_FOUND');
    }

    // Valid SPA client-side route serves studio/build/index.html (200) or clean 503 if unbuilt
    const spaRes = await app.request('/editor/client-route');
    const studioBuilt = existsSync(path.join(REPO_ROOT, 'studio/build/index.html'));
    assert.equal(spaRes.status, studioBuilt ? 200 : 503);
    if (studioBuilt) {
      const spaHtml = await spaRes.text();
      assert.match(spaHtml, /<html lang="en"/);
      assert.match(spaHtml, /<title>OpenDesign — AI Creative Suite<\/title>/);
      assert.match(spaHtml, /<meta property="og:locale" content="en_US" \/>/);
      const descriptions = [...spaHtml.matchAll(/<meta (?:name|property)="(?:description|og:description|twitter:description)" content="([^"]+)"/g)];
      assert.equal(descriptions.length, 3);
      assert.equal(new Set(descriptions.map(([, description]) => description)).size, 1);
      assert.match(descriptions[0][1], /^AI Creative Suite/);
      assert.doesNotMatch(spaHtml, /open.source|开源/i);
      // Unsupported browser languages (e.g. Thai) fall back to English; supported Chinese serves zh-CN (OPEND-8526).
      const thaiHtml = await (await app.request('/explore', { headers: { 'Accept-Language': 'th-TH,th;q=0.9' } })).text();
      assert.match(thaiHtml, /<html lang="en"/);
      assert.match(thaiHtml, /<meta property="og:locale" content="en_US" \/>/);
      assert.match(thaiHtml, /<meta property="og:description" content="Browse community templates,/);
      const zhHtml = await (await app.request('/explore', { headers: { 'Accept-Language': 'zh-CN,zh;q=0.9' } })).text();
      assert.match(zhHtml, /<html lang="zh-CN"/);
      assert.match(zhHtml, /<meta property="og:locale" content="zh_CN" \/>/);
      assert.match(zhHtml, /<meta property="og:description" content="浏览社区设计模板/);
      assert.match(spaHtml, /<link rel="preconnect" href="https:\/\/r\.open-design\.ai" crossorigin>/);
      await assertStudioFeatureMeta(spaHtml, createApiFixture);
      const withTv = createApiFixture({ config: {
        APP_DATA_DIR: '/tmp/workspace-data',
        APP_GAME_SHELL_ENABLED: 'true',
        OPENTV_INTERNAL_BASE_URL: 'https://tv.example.test',
        OPENTV_SUPERAGENT_SERVICE_TOKEN: 'test-tv-service-token',
      } });
      const tvHtml = await (await withTv.app.request('/studios/tv')).text();
      assert.match(tvHtml, /<meta name="cloud-features" content="gameStudio,opentvCloud">/);
      assert.doesNotMatch(tvHtml, /test-tv-service-token|tv\.example\.test/);
      const spaEtag = spaRes.headers.get('etag') ?? '';
      assert.match(spaEtag, new RegExp(`^"sha256:${createHash('sha256').update(spaHtml).digest('hex')}:[A-Za-z0-9_-]{43}"$`));
      const spaNotModified = await app.request('/editor/client-route', {
        headers: { 'If-None-Match': spaEtag },
      });
      assert.equal(spaNotModified.status, 304);
      assert.equal(spaNotModified.headers.get('etag'), spaEtag);

      const nb3 = await app.request('/pt-BR/models/nano-banana-3?prompt=hello');
      assert.equal(nb3.status, 200);
      const nb3Html = await nb3.text();
      assert.match(nb3Html, /<html lang="pt-BR"/);
      assert.ok(nb3Html.includes('rel="canonical" href="https://motion.example.test/pt-BR/models/nano-banana-3"'));
      assert.ok(nb3Html.includes('href="https://motion.example.test/en/models/nano-banana-3" hreflang="x-default"'));
      assert.equal((await app.request('/model-hub/nano-banana-3')).status, 200);
      const overview = await app.request('/models/nano-banana-3');
      assert.equal(overview.status, 200);
      assert.doesNotMatch(await overview.text(), /data-localized-model-hub/);

      // Unknown SPA paths and /404 return HTTP 404 with the Studio HTML shell (never 200 or 304)
      for (const unknownPath of ['/brand-kits', '/projects/client-route', '/404', '/xx/models/nano-banana-3', '/en/models/happywan', '/en/explore']) {
        const missingRes = await app.request(unknownPath, {
          headers: { 'If-None-Match': spaEtag },
        });
        assert.equal(missingRes.status, 404, `expected 404 for ${unknownPath}`);
        assert.match(missingRes.headers.get('content-type') ?? '', /^text\/html/);
        assert.equal(missingRes.headers.get('cache-control'), 'no-store');
        const missingHtml = await missingRes.text();
        assert.match(missingHtml, /<meta name="openmotion-runtime" content="cloud-diskless"/);
      }

      const isolated = createApiFixture({
        config: {
          AUTH_MODE: 'dev',
          PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test',
          PREVIEW_TOKEN_SECRET: 'test-preview-secret-0123456789abcdef',
        },
      });
      const isolatedSpa = await isolated.app.request('/explore');
      assert.equal(isolatedSpa.status, 200);
      const isolatedHtml = await isolatedSpa.text();
      assert.match(
        isolatedHtml,
        /<link rel="preconnect" href="https:\/\/preview\.example\.test" crossorigin>/,
      );
      assert.match(
        isolatedHtml,
        /<link rel="preconnect" href="https:\/\/r\.open-design\.ai" crossorigin>/,
      );
      assert.equal(
        (isolatedHtml.match(/rel="preconnect" href="https:\/\/r\.open-design\.ai"/g) ?? []).length,
        1,
      );
      const isolatedAgent = await isolated.app.request('/agent');
      assert.equal(isolatedAgent.status, 200);
      const isolatedAgentHtml = await isolatedAgent.text();
      assert.doesNotMatch(
        isolatedAgentHtml,
        /<link rel="preconnect" href="https:\/\/preview\.example\.test"/,
      );
      assert.equal(
        (isolatedAgentHtml.match(/rel="preconnect" href="https:\/\/r\.open-design\.ai"/g) ?? []).length,
        1,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// 6. Studio UI ↔ Cloud Backend Wiring Parity Regressions (#74 / #75)
// ---------------------------------------------------------------------------

describe('Cloud API Entrypoint — Studio UI Wiring Parity (/preview/open, WorkspaceStatus, /phase1/call, /generations, /tracking/preferences)', () => {
  it('names writes at commit and steps one project history across Studio and the agent', async () => {
    const { app } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const post = async (url: string, body: unknown) => {
      const response = await app.request(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      assert.ok(response.ok, await response.clone().text());
      return response.json();
    };
    const { projectId } = await post('/motion-api/projects', { title: 'Shared undo' });
    const base = `/api/projects/${projectId}`;
    const file = base + '/files/title.txt';
    const history = async () => (await app.request(base + '/history')).json();
    const write = async (title: string, headers: Record<string, string>) => {
      const saved = await app.request(file, { method: 'PUT', headers, body: title });
      assert.equal(saved.status, 200);
      return saved.json();
    };

    const first = await write('First title', { 'If-None-Match': '*' });
    const second = await write('New title', { 'If-Match': first.version });
    const beforeAgent = await history();
    assert.equal(beforeAgent.currentSeq, 3);
    const args = { projectId, requestId: 'save-caption', expectedRevision: second.revision,
      expectedVersionId: second.versionId, files: [{ path: 'captions.srt', content: 'Hello' }] };
    const agentEdit = () => post('/motion-api/phase1/call', { name: 'openmotion_edit_project', arguments: args });
    await agentEdit();
    assert.equal((await agentEdit()).replayed, true);
    await post(base + '/history/claim', { label: 'Late title label' });
    const afterAgent = await history();
    assert.equal(afterAgent.currentSeq, 4);
    assert.equal(afterAgent.back.label, 'Edited captions.srt');
    assert.equal(afterAgent.entries[0].who.kind, 'agent');

    const undo = await post(base + '/history/undo', { entryId: beforeAgent.back.id });
    assert.equal(undo.stepLabel, 'Edited captions.srt');
    assert.equal(undo.seq, 3);
    assert.equal((await (await app.request(file)).json()).content, 'New title');
    assert.equal((await app.request(base + '/files/captions.srt')).status, 404);
    const step = (direction: string) => post(base + '/history/step', { direction });
    assert.equal((await step('back')).seq, 2);
    assert.equal((await (await app.request(file)).json()).content, 'First title');
    assert.equal((await step('forward')).seq, 3);
    assert.equal((await step('forward')).stepLabel, 'Edited captions.srt');
    assert.equal((await (await app.request(base + '/files/captions.srt')).json()).content, 'Hello');
  });

  it('names and coalesces saves from the same Studio edit window while retaining separate gestures', async () => {
    const { app } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const created = await app.request('/motion-api/projects', {method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({title: 'Edit windows'})});
    const {projectId} = await created.json();
    const base = '/api/projects/' + projectId;
    const save = async (text: string, window: string, label: string, version?: string) => {
      const res = await app.request(base + '/files/notes.txt', {method: 'PUT', body: text, headers: {
        'X-OpenMotion-Edit-Window': window, 'X-OpenMotion-Edit-Label': encodeURIComponent(label),
        ...(version ? {'If-Match': version} : {'If-None-Match': '*'}),
      }});
      assert.equal(res.status, 200, await res.clone().text());
      return res.json();
    };
    const window = randomUUID();
    const first = await save('one', window, 'Edit source');
    const second = await save('two', window, 'Edit source', first.version);
    assert.equal(second.versionId, first.versionId);
    const third = await save('three', randomUUID(), '移动标题', second.version);
    assert.notEqual(third.versionId, second.versionId);
    const history = await (await app.request(base + '/history')).json();
    assert.equal(history.currentSeq, 3);
    assert.equal(history.back.label, '移动标题');
    assert.equal(history.back.targetVersionId, second.versionId);
    assert.equal(history.back.targetRevision, second.revision);
    assert.equal(history.entries[1].label, 'Edit source');

    const step = (body: object, guarded = true) => app.request(base + (guarded ? '/history/step-guarded' : '/history/step'), { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const guard = { expectedVersionId: third.versionId, expectedRevision: third.revision,
      expectedTargetVersionId: second.versionId, expectedTargetRevision: second.revision };
    assert.equal((await step({ direction: 'back' })).status, 400);
    assert.equal((await step({ direction: 'back', expectedRevision: third.revision })).status, 400);
    // The first two saves share an ID, but only the second revision is a valid destination.
    assert.equal((await step({ direction: 'back', ...guard, expectedTargetRevision: first.revision })).status, 409);
    assert.equal((await step({ direction: 'back', ...guard, expectedVersionId: first.versionId })).status, 409);
    const unchanged = await (await app.request(base + '/history')).json();
    assert.equal(unchanged.currentVersionId, third.versionId);
    assert.equal(unchanged.forward, null);
    const undone = await step({ direction: 'back', ...guard });
    assert.equal(undone.status, 200);
    const { navigation } = await undone.json();
    assert.equal(navigation.revision, second.revision);
    assert.equal(navigation.currentVersionId, second.versionId);
    assert.equal(navigation.forward.targetVersionId, third.versionId);
    assert.equal(navigation.forward.targetRevision, third.revision);
    const redo = { expectedVersionId: second.versionId, expectedRevision: second.revision,
      expectedTargetVersionId: third.versionId, expectedTargetRevision: third.revision };
    // A collaborator creates a different redo branch from the same starting snapshot.
    const branch = await save('peer branch', randomUUID(), 'Peer edit', second.version);
    assert.equal((await step({ direction: 'back' }, false)).status, 200);
    assert.equal((await step({ direction: 'forward', ...redo })).status, 409);
    const available = await (await app.request(base + '/history')).json();
    assert.equal(available.currentVersionId, second.versionId);
    assert.equal(available.forward.versionId, branch.versionId);
  });

  it('undoes a timeline deletion and its follow-up ripple as one named action', async () => {
    const { app } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const json = async (url: string, init?: RequestInit) => {
      const response = await app.request(url, init);
      assert.ok(response.ok, await response.clone().text());
      return response.json();
    };
    const { projectId } = await json('/motion-api/projects', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Delete history' }),
    });
    const base = `/api/projects/${projectId}`;
    const file = base + '/files/scene.html';
    await json(file, { method: 'PUT', headers: { 'If-None-Match': '*' }, body:
      '<html><body><main data-composition-id="main" data-duration="6"><div id="first" data-track-index="0" data-start="0" data-duration="2"></div><div id="middle" data-track-index="0" data-start="2" data-duration="2"></div><div id="tail" data-track-index="0" data-start="4" data-duration="2"></div></main></body></html>' });
    const before = await json(file);
    const { currentSeq, revision, currentVersionId } = await json(base + '/history');
    const label = 'Delete timeline clip';
    const middle = before.content.match(/<div [^>]*id="middle"[^>]*>/)?.[0].match(/data-hf-id="([^"]+)"/)?.[1];
    assert.ok(middle);
    const deleted = await applyProjectEdit(before.content, {
      kind: 'deleteClips', hfIds: [middle], rippleTrack: 0, compositionPath: 'scene.html',
    }, new Map());
    const saved = await json(base + '/text-edits/batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({operations: [{id: 'delete-and-ripple', label,
        files: [{path: 'scene.html', baseVersion: before.version, content: deleted.content}]}]}),
    });
    assert.equal(saved.committed.length, 1);
    assert.equal(saved.committed[0].parentRevision, revision);
    assert.equal(saved.committed[0].parentVersionId, currentVersionId);
    assert.equal(saved.committed[0].historySeq, currentSeq + 1);
    assert.equal(saved.committed[0].coalesced, false);
    const shrunk = (await json(file)).content;
    assert.doesNotMatch(shrunk, /id="middle"|data-start="4"/);
    assert.match(shrunk, /id="tail"/);
    const after = await json(base + '/history');
    assert.equal(after.currentSeq, currentSeq + 1);
    assert.equal(after.back.label, label);
    const step = (direction: 'back' | 'forward') => json(base + '/history/step', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ direction }),
    });
    assert.equal((await step('back')).seq, currentSeq);
    assert.equal((await json(file)).content, before.content);
    await step('forward');
    assert.equal((await json(file)).content, shrunk);
  });

  it('reads only one MCP file, pins pages and downloads, and scopes historical bytes to that project and path', async () => {
    const { app, services, config } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const post = async (url: string, body: unknown, headers: Record<string, string> = {}) =>
      app.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const { projectId } = await (await post('/motion-api/projects', { title: 'Single file' })).json();
    const { projectId: other } = await (await post('/motion-api/projects', { title: 'Other files' })).json();
    const auth: AuthContext = { workspaceId: config.DEV_WORKSPACE_ID, userId: config.DEV_USER_ID, role: 'owner',
      scopes: [...DEFAULT_PAT_SCOPES], authMode: 'dev', authMethod: 'dev_bypass' };
    const path = 'notes.txt';
    const before = 'Hello 🌙\r\n原文';
    const origin = await services.files.commitChanges(auth, { projectId, source: 'agent', ops: [
      { op: 'upsert_text', path, content: before },
      { op: 'upsert_binary', path: 'assets/song.mp3', data: Buffer.from([0, 255, 111]) },
    ] });
    const headers: Record<string, string> = {
      Authorization: `Bearer ${config.DEV_PAT}`, Accept: 'application/json, text/event-stream',
    };
    let rpcId = 1;
    const rpc = async (method: string, params: unknown) => post('/mcp', { jsonrpc: '2.0', id: rpcId++, method, params }, headers);
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'single-file', version: '1' } });
    headers['Mcp-Session-Id'] = init.headers.get('mcp-session-id')!;
    const read = async (file: Record<string, unknown>, id = projectId) => (await (await rpc('tools/call', {
      name: 'openmotion_get_project', arguments: { projectId: id, file },
    })).json()).result;
    services.files.loadVirtualProject = async () => { throw new Error('Single file must not load the project'); };
    services.files.listFiles = async () => { throw new Error('Single file must not list the project'); };

    const first = (await read({ path, length: 5 })).structuredContent.file;
    assert.equal(first.content, 'Hello');
    assert.equal(first.nextOffset, 5);
    const snapshot = (await read({ path, mode: 'download' })).structuredContent.file;
    assert.equal(snapshot.fileVersion, first.fileVersion);
    assert.match(snapshot.downloadUrl, /^https:/);
    assert.ok(Date.parse(snapshot.expiresAt) > Date.now());

    const changed = await services.files.commitChanges(auth, { projectId, source: 'agent', ops: [
      { op: 'upsert_text', path, content: 'Changed' },
    ] });
    const second = (await read({ path, offset: first.nextOffset, atFileVersion: first.fileVersion })).structuredContent.file;
    assert.equal(first.content + second.content, before);
    assert.equal((await read({ path, atProjectVersion: origin.versionId })).structuredContent.file.content, before);
    assert.equal((await read({ path, atProjectVersion: changed.versionId })).structuredContent.file.content, 'Changed');
    assert.equal((await read({ path, atProjectVersion: changed.versionId, atFileVersion: first.fileVersion })).isError, true);
    assert.equal((await read({ path, atProjectVersion: origin.versionId }, other)).isError, true);
    assert.equal((await read({ path: 'other.txt', atFileVersion: first.fileVersion })).isError, true);

    const baseline = (await read({ path, mode: 'sync', atFileVersion: first.fileVersion })).structuredContent.file;
    assert.equal(baseline.baseline.downloadUrl, snapshot.downloadUrl);
    assert.deepEqual(baseline.patches, []);
    const unchanged = (await read({ path, mode: 'sync', fromFileVersion: baseline.fileVersion, atFileVersion: first.fileVersion })).structuredContent.file;
    assert.equal(unchanged.baseline, undefined);
    assert.deepEqual(unchanged.patches, []);
    assert.equal((await read({ path: 'assets/song.mp3' })).isError, true);
    const audio = (await read({ path: 'assets/song.mp3', mode: 'download' })).structuredContent.file;
    assert.equal(audio.bytes, 3);
    assert.match(audio.downloadUrl, /^https:/);
    assert.equal((await read({ path, mode: 'download', offset: 1 })).isError, true);
  });

  it('persists the same clip and animation through programmatic HTTP and remote MCP, once per request', async () => {
    const { app, config, services } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
      app.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const { projectId } = await (await post('/motion-api/projects', { title: 'Clip move parity' })).json();
    const file = (path: string) => `/api/projects/${projectId}/files/${path}`;
    const source = '<html><body><div data-composition-id="scene" data-duration="12"><div id="title" data-hf-id="hf-title" data-start="2" data-duration="3"><span class="word"></span></div><script>const tl=gsap.timeline();tl.to("#title",{opacity:1,duration:0.5},2.25);tl.to(".word",{duration:1,keyframes:{"0%":{x:20},"100%":{x:80}}},2.5);tl.to("#other",{x:10},7);</script></div></body></html>';
    for (const path of ['ui.html', 'agent.html']) {
      const seed = await app.request(file(path), { method: 'PUT', headers: { 'If-None-Match': '*' }, body: source });
      assert.equal(seed.status, 200);
    }

    const original = await (await app.request(file('ui.html'))).json();
    const base = original.version;
    const command = { kind: 'moveClip', hfId: 'hf-title', start: 5 };
    const studio = (key: string) => post(`/api/projects/${projectId}/edits/ui.html`, command,
      { 'If-Match': base, 'Idempotency-Key': key, Authorization: 'Bearer ' + config.DEV_PAT });
    const first = await studio('drag');
    assert.equal(first.status, 200, await first.clone().text());
    assert.equal((await (await studio('drag')).json()).version, (await first.json()).version);
    const noop = await (await studio('stale-drag')).json();
    assert.equal(noop.rebased, true);
    assert.deepEqual(noop.changedPaths, []);
    assert.equal(noop.version, (await app.request(file('ui.html'))).headers.get('etag'));
    const { content } = await (await app.request(file('ui.html'))).json();
    const synced = await app.request(file('ui.html'), { headers: { [TEXT_PATCH_BASE_HEADER]: base } });
    assert.equal(synced.headers.get('X-OpenMotion-Representation'), null);
    assert.equal((await synced.json()).content, content);
    const missed = await app.request(file('ui.html'), { headers: { [TEXT_PATCH_BASE_HEADER]: '"sha256:' + '0'.repeat(64) + '"' } });
    assert.equal((await missed.json()).content, content);
    assert.match(content, /data-start="5"/);
    assert.match(content, /duration:0.5},5.25\)/);
    assert.match(content, /"100%":\{x:80\}\}\},5\.5\)/);
    assert.match(content, /hf-hold/);
    assert.match(content, /"#other",\{x:10\},7\)/);

    const headers: Record<string, string> = { Authorization: `Bearer ${config.DEV_PAT}`, Accept: 'application/json, text/event-stream' };
    const rpc = (method: string, params: unknown) => post('/mcp', { jsonrpc: '2.0', id: 1, method, params }, headers);
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'move-parity', version: '1' } });
    headers['Mcp-Session-Id'] = init.headers.get('mcp-session-id')!;
    const tool = async (name: string, args: unknown) => (await (await rpc('tools/call', { name, arguments: args })).json()).result;
    const project = (await tool('openmotion_get_project', { projectId })).structuredContent;
    const args = { projectId, requestId: 'agent-move', expectedRevision: project.revision, expectedVersionId: project.currentVersionId,
      edit: { ...command, compositionPath: 'agent.html' } };
    for (const edit of [{ ...args.edit, start: 10 }, { ...args.edit, hfId: 'missing' }]) {
      assert.equal((await tool('openmotion_edit_project', { ...args, edit })).isError, true);
    }
    const moved = await tool('openmotion_edit_project', args);
    assert.equal(moved.isError, undefined, JSON.stringify(moved));
    assert.equal((await (await app.request(file('agent.html'))).json()).content, content);
    const replay = (await tool('openmotion_edit_project', args)).structuredContent;
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.version, moved.structuredContent.version);
    assert.equal((await tool('openmotion_edit_project', { ...args, requestId: 'stale-agent' })).isError, undefined);

    // Template imports can preserve the raw HTML, while the preview stamps the
    // headline as hf-933r. Another MCP write moves the project base only.
    const introPath = 'compositions/intro.html';
    const intro = readFileSync(new URL('../../template-library/openmotion-welcome/compositions/intro.html', import.meta.url), 'utf8');
    assert.doesNotMatch(intro, /data-hf-id="hf-933r"/);
    const auth: AuthContext = { workspaceId: config.DEV_WORKSPACE_ID, userId: config.DEV_USER_ID, role: 'owner',
      scopes: [...DEFAULT_PAT_SCOPES], authMode: 'dev', authMethod: 'dev_bypass' };
    const imported = await services.files.commitChanges(auth, { projectId, source: 'studio',
      ops: [{ op: 'upsert_text', path: introPath, content: intro }] });
    const observedBase = { projectId, expectedRevision: imported.revision, expectedVersionId: imported.versionId };
    const note = await tool('openmotion_edit_project', { ...observedBase, requestId: 'separate-note',
      files: [{ path: 'qa-note.txt', content: 'Another editor wrote here' }] });
    assert.equal(note.isError, undefined);
    const headline = await tool('openmotion_edit_project', { ...observedBase, requestId: 'welcome-headline',
      edit: { kind: 'editElements', compositionPath: introPath, patches: [
        { target: { id: 'intro-headline', hfId: 'hf-933r' }, operations: [{ type: 'inline-style', property: 'color', value: 'red' }] },
      ] } });
    assert.equal(headline.isError, undefined, JSON.stringify(headline));
    assert.equal(headline.structuredContent.rebased, true);
    const updated = (await (await app.request(file(introPath))).json()).content;
    assert.match(updated.match(/<div[^>]*id="intro-headline"[^>]*>/)?.[0] ?? '', /color:\s*red/);
  });

  it('reapplies a competing audio trim to the current file and replays the original acknowledgements', async () => {
    const { app, config, services } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
      app.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.DEV_PAT, ...headers }, body: JSON.stringify(body) });
    const { projectId } = await (await post('/motion-api/projects', { title: 'Concurrent audio trims' })).json();
    const base = '/api/projects/' + projectId;
    const path = 'scene.html';
    const file = base + '/files/' + path;
    const html = '<html><body><main data-composition-id="scene" data-duration="10"><span id="other"></span><span id="other"></span><audio id="singer" data-hf-id="song" src="music.mp3" data-start="0" data-duration="10"></audio></main></body></html>';
    assert.equal((await app.request(file, { method: 'PUT', headers: { 'If-None-Match': '*' }, body: html })).status, 200);
    const etag = (await app.request(file)).headers.get('etag')!;
    const edit = (requestId: string, command: unknown) => post(base + '/edits/' + path, command,
      { 'If-Match': etag, 'Idempotency-Key': requestId });
    const trim = (seconds: number) => ({ kind: 'trimClips', changes: [{ hfId: 'song', start: 0, duration: seconds }] });
    const starting = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const commit = services.files.commitChanges.bind(services.files);
    let attempts = 0;
    services.files.commitChanges = async (ctx, input) => {
      if (input.requestId === 'six' && ++attempts === 1) {
        starting.resolve();
        await release.promise;
      }
      return commit(ctx, input);
    };
    const later = edit('six', trim(6));
    await starting.promise;
    let eight;
    try {
      eight = await edit('eight', trim(8));
      assert.equal(eight.status, 200);
      const color = await edit('color', { kind: 'editElements', patches: [
        { target: { hfId: 'song' }, operations: [{ type: 'inline-style', property: 'color', value: 'red' }] },
      ] });
      assert.equal(color.status, 200, await color.clone().text());
      assert.equal((await color.json()).rebased, true);
    } finally { release.resolve(); }
    const six = await later;
    assert.equal(six.status, 200, await six.clone().text());
    const ack = await six.json();
    assert.equal(attempts, 2);
    assert.equal(ack.rebased, true);
    assert.deepEqual(ack.changedPaths, [path]);
    assert.deepEqual(await (await edit('eight', trim(8))).json(), await eight.json());
    assert.deepEqual(await (await edit('six', trim(6))).json(), ack);
    assert.equal((await edit('six', trim(4))).status, 409);
    const oldSelector = await edit('selector-only', { kind: 'editElements', patches: [{
      target: { selector: 'audio', selectorIndex: 0 },
      operations: [{ type: 'inline-style', property: 'color', value: 'blue' }],
    }] });
    assert.equal(oldSelector.status, 409);
    const oldRanks = await edit('stale-ranks', { kind: 'moveClips', changes: [{ hfId: 'song', start: 0 }],
      stacking: { ranks: [{ hfId: 'song', zIndex: 3 }] } });
    assert.equal(oldRanks.status, 409);
    const ambiguous = await edit('ambiguous-id', { kind: 'editElements', patches: [{
      target: { id: 'other' }, operations: [{ type: 'inline-style', property: 'color', value: 'blue' }],
    }] });
    assert.equal(ambiguous.status, 409);
    const previousId = await edit('reused-id', { kind: 'editElements', patches: [{
      target: { hfId: 'song', id: 'other' },
      operations: [{ type: 'inline-style', property: 'color', value: 'blue' }],
    }] });
    assert.equal(previousId.status, 409);
    const final = await (await app.request(file)).json();
    const audio = final.content.match(/<audio[^>]*>/)?.[0] ?? '';
    assert.match(audio, /data-duration="6"/);
    assert.match(audio, /color:\s*red/);
    assert.equal(final.version, ack.version);
    assert.equal((await app.request(file, { method: 'PUT', headers: { 'If-Match': etag }, body: html })).status, 409);
  });

  it('creates, replays and updates beat grids over HTTP while rejecting invalid project media', async () => {
    const { app, config, pgClient } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const post = (url: string, body: unknown, headers: Record<string, string> = {}) => app.request(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.DEV_PAT, ...headers }, body: JSON.stringify(body),
    });
    const { projectId } = await (await post('/motion-api/projects', { title: 'Beat markers' })).json();
    const base = '/api/projects/' + projectId;
    const assetPath = 'media/music.mp3';
    const path = 'beats/' + assetPath + '.json';
    const file = (name: string) => base + '/files/' + encodeURIComponent(name);
    const upload = new FormData();
    upload.set('file', new File([new Uint8Array([0x49, 0x44, 0x33, 0])], 'music.mp3', { type: 'audio/mpeg' }));
    upload.set('path', assetPath);
    const uploaded = await app.request(base + '/upload', { method: 'POST', body: upload });
    assert.equal(uploaded.status, 201, await uploaded.clone().text());
    assert.equal((await app.request(file('notes.html'), {method: 'PUT', headers: {'If-None-Match':'*'}, body:'<p>Notes</p>'})).status, 200);
    const countHistory = () => pgClient.rows('project_history_entries').length;
    const initial = countHistory();
    const beats = [{ time: 2, strength: 0.25 }, { time: 1, strength: 0.8 }];
    const grid = (audio: string, markers = beats) => ({ kind: 'setBeatGrid', assetPath: audio, beats: markers });
    const save = (markers: typeof beats, requestId: string, version?: string) => post(base + '/edits/' + encodeURIComponent(path),
      grid(assetPath, markers), { 'Idempotency-Key': requestId, ...(version ? { 'If-Match': version } : { 'If-None-Match': '*' }) });

    const created = await save(beats, 'create-grid');
    assert.equal(created.status, 200, await created.clone().text());
    const first = await created.json();
    const replayed = await save(beats, 'create-grid');
    assert.equal(replayed.status, 200);
    assert.deepEqual(await replayed.json(), first);
    assert.equal(countHistory(), initial + 1);
    const read = async () => JSON.parse((await (await app.request(file(path))).json()).content);
    assert.deepEqual(await read(), { version: 1, audio: assetPath, beats: [beats[1], beats[0]] });
    assert.equal((await save(beats, 'stale-create')).status, 409);
    const changed = [{ time: 0.5, strength: 1 }];
    const update = await save(changed, 'update-grid', first.version);
    assert.equal(update.status, 200, await update.clone().text());
    assert.deepEqual((await read()).beats, changed);
    assert.equal((await save(beats, 'stale-update', first.version)).status, 409);

    for (const [audio, status] of [['notes.html', 400], ['media/missing.mp3', 404], ['../music.mp3', 400]] as const) {
      const invalid = await post(base + '/edits', { edit: grid(audio), versions: { ['beats/' + audio + '.json']: null } }, { 'Idempotency-Key': 'invalid-' + status + audio.length });
      assert.equal(invalid.status, status, await invalid.clone().text());
    }
    const unrelated = await post(base + '/edits/' + encodeURIComponent('beats/other.json'), grid(assetPath),
      { 'If-None-Match': '*', 'Idempotency-Key': 'wrong-sidecar' });
    assert.equal(unrelated.status, 400);
    assert.equal(countHistory(), initial + 2);
    assert.deepEqual((await read()).beats, changed);
  });

  it('commits locally prepared MCP edits with Agent attribution and guarded, atomic history', {
    skip: !process.env.OPENMOTION_TEST_DATABASE_URL,
  }, async () => {
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { runMigrations } = await import('../../src/db/migrate.ts');
    const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const handle = createDbHandle({ connectionString });
    const userId = randomUUID(), workspaceId = randomUUID();
    try {
      await handle.pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES ($1,$2,$2)', [userId, userId]);
      await handle.pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES ($1,$2,$2,$3)', [workspaceId, workspaceId, userId]);
      const storage = new InMemoryStorage();
      const { TextRevisionStorage } = await import('../../src/infra/text-revisions.ts');
      const revisions = new TextRevisionStorage(handle.db, storage);
      const readPhysical = storage.getObjectBuffer.bind(storage);
      storage.getObjectBuffer = key => key.startsWith('workspaces/' + workspaceId + '/text-revisions/')
        ? revisions.read(workspaceId, key.split('/').at(-1)!) : readPhysical(key);
      const { app, config, services } = createApiFixture({ deps: { db: handle.db, storage }, config: {
        DEV_WORKSPACE_ID: workspaceId, DEV_USER_ID: userId, TEXT_PATCH_WRITES: 'true',
      } });
      const post = (url: string, body: unknown, headers: Record<string, string> = {}) => app.request(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
      });
      const { projectId } = await (await post('/motion-api/projects', { title: 'CLI edits' })).json();
      const base = '/api/projects/' + projectId;
      const headers: Record<string,string> = {Authorization: 'Bearer ' + config.DEV_PAT, Accept: 'application/json, text/event-stream'};
      const rpc = (method: string, params: unknown) => post('/mcp', {jsonrpc:'2.0', id:1, method, params}, headers);
      headers['Mcp-Session-Id'] = (await rpc('initialize', {protocolVersion:'2025-06-18', capabilities:{}, clientInfo:{name:'edit-cli',version:'1'}})).headers.get('mcp-session-id')!;
      const tool = async (name: string, args: unknown) => (await (await rpc('tools/call', {name, arguments:args})).json()).result;
      const asset = 'media/music.mp3', grid = 'beats/' + asset + '.json';
      const upload = new FormData();
      upload.set('file', new File([new Uint8Array([73,68,51,0])], 'music.mp3', {type:'audio/mpeg'}));
      upload.set('path', asset);
      assert.equal((await app.request(base + '/upload', { method:'POST', body:upload })).status, 201);
      const path = 'graded.html';
      const seed = '<main data-hf-id="stage"><img data-hf-id="photo" src="pic.png"></main>';
      assert.equal((await app.request(base + '/files/' + path,{method:'PUT',headers:{'If-None-Match':'*'},body:seed})).status, 200);
      const inventory = (await tool('openmotion_get_project', {projectId})).structuredContent;
      if (existsSync(new URL('../../studio/build/edit-core-sha256', import.meta.url))) {
        const response = await app.request(new URL(inventory.localEditCli.url).pathname);
        assert.equal(response.status, 200);
        assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'), inventory.localEditCli.sha256);
      }
      const audio = inventory.files.find((f: {path:string}) => f.path === asset);
      const source = (await tool('openmotion_get_project', {projectId, file:{path, atProjectVersion:inventory.currentVersionId}})).structuredContent.file;
      const { prepareFileEdits } = await import('../../packages/edit-core/prepare-file-edits.ts');
      const textEdits = await prepareFileEdits({kind:'batch', commands:[
        {kind:'gradeMedia', compositionPath:path, value:'warm'},
        {kind:'setBeatGrid', assetPath:asset, beats:[{time:0.5,strength:1}]},
      ]}, [source, audio, {path:grid, fileVersion:null}]);
      assert.ok(textEdits.files.some(f => 'patch' in f), 'small grade changes travel as a patch');
      const args = {projectId, requestId:'prepared-grade-and-grid', expectedRevision:inventory.revision, expectedVersionId:inventory.currentVersionId, textEdits};
      await app.request(base + '/files/unrelated.txt',{method:'PUT',headers:{'If-None-Match':'*'},body:'peer edit'});
      const count = async () => Number((await handle.pool.query('SELECT count(*) FROM project_history_entries WHERE project_id=$1',[projectId])).rows[0].count);
      const initial = await count();
      const semantic = services.files.readEditInputs;
      services.files.readEditInputs = () => { throw Error('Prepared edits must not run a server command'); };
      const saved = await tool('openmotion_edit_project', args);
      assert.equal(saved.isError, undefined, JSON.stringify(saved));
      assert.deepEqual(new Set(saved.structuredContent.changedFiles), new Set([path,grid]));
      const replay = await tool('openmotion_edit_project', args);
      assert.equal(replay.structuredContent.replayed, true);
      assert.deepEqual(replay.structuredContent.version, saved.structuredContent.version);
      assert.equal((await tool('openmotion_edit_project', {...args, requestId:'stale-grid'})).isError, true);
      assert.equal(await count(), initial + 1);
      const entry = await handle.pool.query('SELECT actor_kind FROM project_history_entries WHERE project_id=$1 ORDER BY seq DESC LIMIT 1',[projectId]);
      assert.equal(entry.rows[0].actor_kind,'agent');
      const read = async (p: string) => (await (await app.request(base + '/files/' + encodeURIComponent(p))).json()).content;
      assert.match(await read(path), /data-color-grading="warm"/);
      assert.equal(JSON.parse(await read(grid)).beats[0].time, 0.5);
      assert.equal(await read('unrelated.txt'), 'peer edit');
      assert.equal((await post(base + '/history/step', {direction:'back'})).status, 200);
      assert.equal(await read(path), source.content);
      assert.equal((await app.request(base + '/files/' + encodeURIComponent(grid))).status, 404);
      assert.equal(await read('unrelated.txt'), 'peer edit');
      assert.equal((await post(base + '/history/step', {direction:'forward'})).status, 200);
      assert.equal(JSON.parse(await read(grid)).beats[0].time, 0.5);
      services.files.readEditInputs = semantic;
    } finally {
      await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
      await handle.pool.query('DELETE FROM users WHERE id=$1', [userId]);
      await handle.close();
    }
  });

  it('commits canvas properties and timeline edits as one undoable gesture through programmatic HTTP or remote MCP', async () => {
    const { app, config, pgClient } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
      app.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const { projectId } = await (await post('/motion-api/projects', { title: 'Composite edit' })).json();
    const base = '/api/projects/' + projectId;
    const original = '<html><body><div data-composition-id="scene" data-duration="10"><div id="title" data-hf-id="hf-title" data-start="1" data-duration="3">Title</div></div></body></html>';
    const read = async (path: string) => (await app.request(base + '/files/' + path)).json();
    const paths = ['ui.html', 'ui-track.html', 'agent.html', 'agent-track.html'];
    for (const path of paths) {
      assert.equal((await app.request(base + '/files/' + path, { method: 'PUT', headers: { 'If-None-Match': '*' }, body: original })).status, 200);
    }
    const edit = (comp: string, track: string) => ({ kind: 'batch', commands: [
      { compositionPath: comp, kind: 'editElements', patches: [{ target: { hfId: 'hf-title' }, operations: [
        { type: 'text-content', property: 'textContent', value: 'Hello' },
        { type: 'inline-style', property: 'font-size', value: '32px' },
        { type: 'inline-style', property: 'color', value: 'red' },
      ] }] },
      { compositionPath: comp, kind: 'moveCanvasElement', target: { hfId: 'hf-title' }, x: 30, y: 12 },
      { compositionPath: track, kind: 'splitClips', hfIds: ['hf-title'], at: 2.5 },
    ] });
    const version = (await read(paths[0]!)).version;
    const before = (await read(paths[0]!)).content;
    const versions = { 'ui.html': version, 'ui-track.html': version };
    const historyCount = () => pgClient.tables.get('project_history_entries')!.length;
    const count = historyCount();
    const studio = (body: unknown, key: string) => post(base + '/edits', body, { 'Idempotency-Key': key, Authorization: 'Bearer ' + config.DEV_PAT });
    const bad = edit(paths[0]!, paths[1]!);
    Object.assign(bad.commands[2]!, { hfIds: ['missing'] });
    assert.equal((await studio({ edit: bad, versions }, 'invalid-batch')).status, 400);
    assert.equal((await read(paths[0]!)).content, before);
    assert.equal(historyCount(), count);
    const input = { edit: edit(paths[0]!, paths[1]!), versions };
    const first = await studio(input, 'gesture');
    assert.equal(first.status, 200, await first.clone().text());
    const replay = await studio(input, 'gesture');
    assert.equal(replay.status, 200);
    assert.deepEqual((await replay.json()).versions, (await first.json()).versions);
    assert.equal(historyCount(), count + 1);
    assert.equal((await studio(input, 'stale-gesture')).status, 409);
    const ui = await read(paths[0]!);
    const split = await read(paths[1]!);
    assert.match(ui.content, /Hello/);
    assert.match(ui.content, /font-size:\s*32px/);
    assert.match(ui.content, /color:\s*red/);
    assert.match(ui.content, /translate:\s*30px 12px/);
    assert.match(split.content, /title-split/);
    assert.equal((await post(base + '/history/step', { direction: 'back' })).status, 200);
    for (const path of paths.slice(0, 2)) assert.equal((await read(path)).content, before);

    const headers: Record<string, string> = { Authorization: 'Bearer ' + config.DEV_PAT, Accept: 'application/json, text/event-stream' };
    const rpc = (method: string, params: unknown) => post('/mcp', { jsonrpc: '2.0', id: 1, method, params }, headers);
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'project-edits', version: '1' } });
    headers['Mcp-Session-Id'] = init.headers.get('mcp-session-id')!;
    const call = async (name: string, args: unknown) => (await (await rpc('tools/call', { name, arguments: args })).json()).result;
    const project = (await call('openmotion_get_project', { projectId, inspect: { compositionPath: paths[2], limit: 100 } })).structuredContent;
    const target = project.elements.find((element: { id?: string; text?: string }) => element.id === 'title' && element.text === 'Title');
    assert.equal(target.sourceFile, paths[2]);
    assert.equal(target.hfId, 'hf-title');
    assert.equal(target.start, 1);
    const agent = await call('openmotion_edit_project', { projectId, requestId: 'agent-gesture', expectedRevision: project.revision,
      expectedVersionId: project.currentVersionId, edit: edit(paths[2]!, paths[3]!) });
    assert.equal(agent.isError, undefined, JSON.stringify(agent));
    assert.equal((await read(paths[2]!)).content, ui.content);
    assert.equal((await read(paths[3]!)).content, split.content);
  });

  it('persists the same authored keyframe values in Studio and a remote MCP session', async () => {
    const { app, config } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
      app.request(url, { method:'POST', headers:{'Content-Type':'application/json', ...headers}, body:JSON.stringify(body) });
    const {projectId} = await (await post('/motion-api/projects', {title:'Animated drag'})).json();
    const base = '/api/projects/' + projectId;
    const source = '<div data-composition-id="stage" data-duration="6"><div id="title">Title</div><script>const tl=gsap.timeline();tl.fromTo("#title",{x:0,y:0},{x:100,y:80,ease:"none",duration:4},0);</script></div>';
    for (const path of ['studio.html','agent.html']) {
      assert.equal((await app.request(base+'/files/'+path,{method:'PUT',headers:{'If-None-Match':'*'},body:source})).status,200);
    }
    const before = await (await app.request(base+'/gsap-animations/studio.html')).json();
    const animationId = before.animations[0].id;
    const at = {time:2};
    const values = {x:44,y:28};
    const ui = await (await app.request(base + '/files/studio.html')).json();
    const local = await applyProjectEdit(ui.content, {kind:'editAnimation', compositionPath:'studio.html',
      mutations:[{type:'set-animated-values', animationId, at, values}]}, new Map());
    const studio = await post(base + '/text-edits/batch', {operations:[{
      id:'local-keyframe', label:local.label, files:[{path:'studio.html', baseVersion:ui.version, content:local.content}],
    }]});
    assert.equal(studio.status,200,await studio.clone().text());
    assert.equal((await studio.json()).committed.length, 1);
    const headers: Record<string,string> = {Authorization:'Bearer '+config.DEV_PAT,Accept:'application/json, text/event-stream'};
    const rpc = (method:string,params:unknown) => post('/mcp',{jsonrpc:'2.0',id:1,method,params},headers);
    const init = await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'canvas',version:'1'}});
    headers['Mcp-Session-Id'] = init.headers.get('mcp-session-id')!;
    const call = async(name:string,args:unknown) => (await (await rpc('tools/call',{name,arguments:args})).json()).result;
    const edit = async (requestId:string,command:unknown) => {
      const current = (await call('openmotion_get_project',{projectId})).structuredContent;
      const result = await call('openmotion_edit_project',{projectId,requestId,expectedRevision:current.revision,expectedVersionId:current.currentVersionId,edit:command});
      assert.equal(result.isError,undefined,JSON.stringify(result));
    };
    await edit('animated-position',{kind:'moveCanvasElement',compositionPath:'agent.html',target:{id:'title'},time:2,x:44,y:28});
    const read = async(path:string) => (await (await app.request(base+'/files/'+path)).json()).content;
    assert.equal(await read('studio.html'),await read('agent.html'));
    const tween = (await (await app.request(base+'/gsap-animations/agent.html')).json()).animations.find((a:{keyframes?:unknown})=>a.keyframes);
    assert.deepEqual(tween.keyframes.keyframes.find((k:{percentage:number})=>k.percentage===50).properties,values);
    await edit('add-another-stop',{kind:'editAnimation',compositionPath:'agent.html',mutations:[{type:'add-keyframe',animationId:tween.id,percentage:75,properties:{x:82,y:61}}]});
    assert.match(await read('agent.html'),/75%/);
  });

  it('replays caption commands with the original track and guards both project versions', async () => {
    const { app, config } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const post = (path: string, data: unknown) => app.request('/motion-api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.DEV_PAT }, body: JSON.stringify(data),
    });
    const { projectId } = await (await post('projects', { title: 'Caption retries' })).json();
    const call = (name: string, args: unknown) => post('phase1/call', { name, arguments: args });
    const project = async () => (await call('openmotion_get_project', { projectId })).json();
    const caption = (command: string, params: Record<string, unknown> = {}) => call('openmotion_assets_use', {
      action: 'transcript', transcript: { projectId, compositionPath: 'index.html', command, ...params },
    });
    const { revision, currentVersionId } = await project();
    const original = { expectedRevision: revision, expectedVersionId: currentVersionId,
      requestId: 'add-cue', segments: [{ id: 'c1', text: 'Hello', start: 0, end: 1 }] };
    const invalid = await caption('caption_add', { ...original, expectedVersionId: randomUUID() });
    assert.equal(invalid.status, 409);
    const added = await caption('caption_add', original);
    assert.equal(added.status, 200, JSON.stringify(await added.clone().json()));
    const first = await added.json();
    assert.ok(first.trackId);
    assert.equal(first.count, 1);
    const current = await project();
    const hide = { expectedVersionId: current.currentVersionId, expectedRevision: current.revision,
      requestId: 'hide-captions', visible: false };
    const hidden = await caption('caption_toggle', hide);
    assert.equal(hidden.status, 200);
    assert.equal((await hidden.json()).trackId, first.trackId);
    const tracks = await (await caption('caption_tracks')).json();
    assert.equal(tracks.tracks.length, 1);
    assert.equal(tracks.tracks[0].settings.visible, false);

    const hiddenVersion = (await project()).currentVersionId;
    const reordered = { ...original, segments: [{ end: 1, start: 0, text: 'Hello', id: 'c1' }] };
    assert.deepEqual(await (await caption('caption_add', reordered)).json(), first);
    const afterRetry = await project();
    assert.equal(afterRetry.currentVersionId, hiddenVersion);
    const mismatch = await caption('caption_add', { ...original, segments: [{ id: 'c1', text: 'Changed', start: 0, end: 1 }] });
    assert.equal(mismatch.status, 409);
    assert.equal((await mismatch.json()).code, 'REQUEST_ID_CONFLICT');
  });

  it('reports deferred transcript discovery before requiring a composition', async () => {
    const { app } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    for (const transcript of [{ command: 'models' }, { command: 'sources', projectId: randomUUID() }]) {
      const response = await app.request('/motion-api/phase1/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'openmotion_assets_use', arguments: { action: 'transcript', transcript } }),
      });
      assert.equal(response.status, 501);
      assert.equal((await response.json()).code, 'FEATURE_DEFERRED_P2');
    }
  });

  it('switches editor routes without loading messages, export jobs or a second copy of the target', async t => {
    const { app, services, pgClient, config } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const post = (path: string, body?: Record<string, string>) => app.request('/motion-api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
    });
    const source = await (await post('projects', { title: 'Source' })).json();
    const target = await (await post('projects', { title: 'Target' })).json();
    const empty = await (await post('sessions', { title: 'Draft' })).json();
    const detailRead = t.mock.method(services.workspace, 'getSession');
    const projectRead = t.mock.method(services.workspace, 'getProject');
    const exportsRead = t.mock.method(services.exports, 'listProjectExports');
    const editorView = '?view=editor&projectId=' + source.projectId;
    const expected = {
      projectId: target.projectId, sessionId: target.sessionId,
      artifact: { id: target.artifactId, kind: 'motion-project', projectId: target.projectId, title: 'Target' },
    };

    for (const [path, body] of [
      [`projects/${target.projectId}/open`, undefined],
      [`sessions/${target.sessionId}/open`, { projectId: target.projectId }],
      [`sessions/${target.sessionId}/open`, undefined],
    ] as const) {
      const res = await post(path + editorView, body);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), expected);
    }
    const draft = await post(`sessions/${empty.sessionId}/open` + editorView);
    assert.equal(draft.status, 200);
    assert.deepEqual(await draft.json(), { projectId: '', sessionId: empty.sessionId, artifact: null });
    assert.equal(detailRead.mock.callCount(), 0);
    assert.equal(projectRead.mock.callCount(), 0);
    assert.equal(exportsRead.mock.callCount(), 0);

    const activeSession = () => pgClient.rows('workspaces').find(row => row.id === config.DEV_WORKSPACE_ID)?.active_session_id;
    assert.equal(activeSession(), empty.sessionId);
    const crossSession = await post(`sessions/${target.sessionId}/open` + editorView, { projectId: source.projectId });
    assert.equal(crossSession.status, 404);
    for (const path of [`projects/${target.projectId}/open`, `sessions/${target.sessionId}/open`]) {
      assert.equal((await post(path + '?view=editor&projectId=' + randomUUID())).status, 404);
    }
    assert.equal(activeSession(), empty.sessionId);
    await post(`projects/${target.projectId}/trash`);
    assert.equal((await post(`projects/${target.projectId}/open` + editorView)).status, 400);
    assert.equal((await post(`sessions/${target.sessionId}/open` + editorView, { projectId: target.projectId })).status, 404);
    // A project trashed in another tab must still allow leaving for an accessible target.
    for (const path of [`projects/${source.projectId}/open`, `sessions/${source.sessionId}/open`]) {
      assert.equal((await post(path + '?view=editor&projectId=' + target.projectId)).status, 200);
    }
  });

  it('supports Studio project/session/template navigation, /motion-api/preview/open, /motion-api/phase1/call, /generations, and /tracking/preferences', async (t) => {
    const { app, pgClient, storage, services } = createApiFixture({ config: { AUTH_MODE: 'dev' } });

    // Seed one catalog template so POST /motion-api/templates/:id/open can clone with expectedRevision/expectedProjectId.
    const tplHtml = Buffer.from('<div data-composition-id="main">Template</div>', 'utf8');
    const tplSha = createHash('sha256').update(tplHtml).digest('hex');
    await storage.putBlobIfAbsent(`catalog/blobs/${tplSha}`, tplHtml, 'text/html');
    pgClient.seed('catalog_templates', {
      id: 'studio-smoke-tpl',
      kind: 'builtin',
      catalog_version: 'v1',
      sort_order: 1,
      featured_order: 1,
      has_html_project: true,
      metadata: { title: 'Smoke Template', category: 'featured', durationSec: 3, width: 1280, height: 720, fps: 30 },
      instructions_md: null,
      motion_md: null,
      updated_at: new Date().toISOString(),
    });
    pgClient.seed('catalog_template_files', {
      template_id: 'studio-smoke-tpl',
      path: 'index.html',
      sha256: tplSha,
      size_bytes: tplHtml.byteLength,
      mime_type: 'text/html',
      metadata: null,
      is_project_file: true,
      is_available: true,
    });

    // 1. POST /motion-api/projects (accepts instruction + returns WorkspaceStatus fields)
    const createProjRes = await app.request('/motion-api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Studio Parity Film', instruction: 'Opening prompt' }),
    });
    assert.equal(createProjRes.status, 201);
    const createdProj = (await createProjRes.json()) as {
      projectId: string;
      artifactId: string;
      projectTitle: string;
      revision: string;
      sessionId: string;
      exportJob: unknown;
    };
    assert.ok(createdProj.projectId);
    assert.equal(createdProj.projectTitle, 'Studio Parity Film');
    assert.equal(createdProj.revision.length, 64);
    assert.ok(createdProj.sessionId);
    assert.equal(createdProj.exportJob, null);

    // 2. POST /motion-api/preview/open?projectId=<id> (MotionApp.tsx resolveWorkspaceProject)
    const previewOpenRes = await app.request(`/motion-api/preview/open?projectId=${createdProj.projectId}`, {
      method: 'POST',
    });
    assert.equal(previewOpenRes.status, 200);
    const previewOpen = (await previewOpenRes.json()) as {
      ok: boolean;
      activeId: string;
      artifact: { id: string; kind: string; projectId: string; title: string };
      projectId: string;
      projectTitle: string;
      revision: string;
      sessionId: string;
      exportJob: unknown;
    };
    assert.equal(previewOpen.ok, true);
    assert.equal(previewOpen.activeId, createdProj.projectId);
    assert.equal(previewOpen.projectId, createdProj.projectId);
    assert.equal(previewOpen.projectTitle, 'Studio Parity Film');
    assert.equal(previewOpen.revision, createdProj.revision);
    assert.equal(previewOpen.sessionId, createdProj.sessionId);
    assert.equal(previewOpen.exportJob, null);
    assert.notEqual(createdProj.artifactId, createdProj.projectId);
    assert.deepEqual(previewOpen.artifact, { id: createdProj.artifactId, kind: 'motion-project',
      projectId: createdProj.projectId, title: 'Studio Parity Film' });

    // 3. GET /motion-api/project/status & POST /motion-api/projects/:id/open top-level WorkspaceStatus
    const statusRes = await app.request(`/motion-api/project/status?projectId=${createdProj.projectId}`);
    assert.equal(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as {
      projectId: string;
      projectTitle: string;
      revision: string;
      sessionId: string;
      exportJob: unknown;
    };
    assert.equal(statusBody.projectId, createdProj.projectId);
    assert.equal(statusBody.projectTitle, 'Studio Parity Film');
    assert.equal(statusBody.revision, createdProj.revision);
    assert.equal(statusBody.sessionId, createdProj.sessionId);
    assert.equal(statusBody.exportJob, null);

    const load = t.mock.method(services.files, 'loadVirtualProject');
    const list = t.mock.method(services.workspace, 'getCatalog');
    const summary = await app.request(`/motion-api/project/status?view=summary&projectId=${createdProj.projectId}`);
    assert.equal(summary.status, 200);
    assert.deepEqual(await summary.json(), {
      projectId: statusBody.projectId, projectTitle: statusBody.projectTitle,
      sessionId: statusBody.sessionId, revision: statusBody.revision, exportJob: null,
      activeAgentTurn: null,
    });
    assert.equal(load.mock.callCount(), 0);
    assert.equal(list.mock.callCount(), 0);

    const openProjRes = await app.request(`/motion-api/projects/${createdProj.projectId}/open`, { method: 'POST' });
    assert.equal(openProjRes.status, 200);
    const openProjBody = (await openProjRes.json()) as {
      ok: boolean;
      projectId: string;
      projectTitle: string;
      revision: string;
      sessionId: string;
      exportJob: unknown;
    };
    assert.equal(openProjBody.ok, true);
    assert.equal(openProjBody.projectId, createdProj.projectId);
    assert.equal(openProjBody.projectTitle, 'Studio Parity Film');
    assert.equal(openProjBody.revision, createdProj.revision);
    assert.equal(openProjBody.sessionId, createdProj.sessionId);
    assert.equal(openProjBody.exportJob, null);

    // 4. PATCH /motion-api/projects/:id returns full ProjectCatalog alongside mutation fields
    const renameProjRes = await app.request(`/motion-api/projects/${createdProj.projectId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Renamed Studio Film' }),
    });
    assert.equal(renameProjRes.status, 200);
    const renameProjBody = (await renameProjRes.json()) as {
      projectId: string;
      title: string;
      activeId: string;
      projects: Array<{ id: string; title: string }>;
      sessions: Array<{ id: string }>;
    };
    assert.equal(renameProjBody.projectId, createdProj.projectId);
    assert.equal(renameProjBody.title, 'Renamed Studio Film');
    assert.ok(Array.isArray(renameProjBody.projects));
    assert.ok(renameProjBody.projects.some((p) => p.id === createdProj.projectId && p.title === 'Renamed Studio Film'));
    assert.ok(Array.isArray(renameProjBody.sessions));

    // 5. POST /motion-api/sessions (instruction + caller id), /artifacts, /open, /messages, PATCH session
    const callerSessionId = randomUUID();
    const createSessRes = await app.request('/motion-api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: callerSessionId, title: 'Pitch Deck', instruction: 'Make a 10s teaser' }),
    });
    assert.equal(createSessRes.status, 201);
    const createdSess = (await createSessRes.json()) as {
      sessionId: string;
      session: { id: string; messages: Array<{ content: string }> };
    };
    assert.equal(createdSess.sessionId, callerSessionId);
    assert.equal(createdSess.session.id, callerSessionId);
    assert.equal(createdSess.session.messages[0]?.content, 'Make a 10s teaser');

    const artifactRes = await app.request(`/motion-api/sessions/${callerSessionId}/artifacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Teaser Cut 1' }),
    });
    assert.equal(artifactRes.status, 201);
    const artifactBody = (await artifactRes.json()) as {
      projectId: string;
      projectTitle: string;
      revision: string;
      sessionId: string;
      exportJob: unknown;
    };
    assert.ok(artifactBody.projectId);
    assert.equal(artifactBody.projectTitle, 'Teaser Cut 1');
    assert.equal(artifactBody.sessionId, callerSessionId);
    assert.equal(artifactBody.exportJob, null);

    const openSessRes = await app.request(`/motion-api/sessions/${callerSessionId}/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: artifactBody.projectId }),
    });
    assert.equal(openSessRes.status, 200);
    const openSessBody = (await openSessRes.json()) as {
      ok: boolean;
      sessionId: string;
      projectId: string;
      projectTitle: string;
      revision: string;
      exportJob: unknown;
    };
    assert.equal(openSessBody.ok, true);
    assert.equal(openSessBody.sessionId, callerSessionId);
    assert.equal(openSessBody.projectId, artifactBody.projectId);
    assert.equal(openSessBody.projectTitle, 'Teaser Cut 1');
    assert.equal(openSessBody.revision, artifactBody.revision);
    assert.equal(openSessBody.exportJob, null);

    const renameSessRes = await app.request(`/motion-api/sessions/${callerSessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Pitch Deck Final' }),
    });
    assert.equal(renameSessRes.status, 200);
    const renameSessBody = (await renameSessRes.json()) as {
      id: string;
      projects: unknown[];
      sessions: Array<{ id: string; title: string }>;
    };
    assert.equal(renameSessBody.id, callerSessionId);
    assert.ok(Array.isArray(renameSessBody.projects));
    assert.ok(renameSessBody.sessions.some((s) => s.id === callerSessionId && s.title === 'Pitch Deck Final'));

    const msgRes = await app.request(`/motion-api/sessions/${callerSessionId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: randomUUID(), content: 'Tighten pacing' }),
    });
    assert.equal(msgRes.status, 201);
    const msgBody = (await msgRes.json()) as { id: string; artifacts: unknown[]; messages: unknown[] };
    assert.equal(msgBody.id, callerSessionId);
    assert.ok(Array.isArray(msgBody.artifacts));
    assert.equal(msgBody.messages.length, 2);

    // 6. POST /motion-api/templates/:id/open accepts expectedRevision & expectedProjectId without 400
    const tplOpenRes = await app.request('/motion-api/templates/studio-smoke-tpl/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedRevision: createdProj.revision,
        expectedProjectId: createdProj.projectId,
      }),
    });
    assert.equal(tplOpenRes.status, 201);
    const tplOpenBody = (await tplOpenRes.json()) as {
      projectId: string;
      projectTitle: string;
      revision: string;
      sessionId: string;
      exportJob: unknown;
    };
    assert.ok(tplOpenBody.projectId);
    assert.equal(tplOpenBody.projectTitle, 'Smoke Template');
    assert.equal(tplOpenBody.revision.length, 64);
    assert.ok(tplOpenBody.sessionId);
    assert.equal(tplOpenBody.exportJob, null);

    // 6b. Studio startSession + /sessions/:id/artifacts clones editable templates zero-copy
    //     (both via inherited session.templateId and explicit body.templateId) and falls back
    //     to a blank project for reference-only templates without index.html.
    pgClient.seed('catalog_templates', {
      id: 'studio-ref-only-tpl',
      kind: 'prism',
      catalog_version: 'v1',
      sort_order: 2,
      featured_order: null,
      has_html_project: false,
      metadata: { title: 'Reference Only Template', category: 'featured', durationSec: 5 },
      instructions_md: null,
      motion_md: null,
      updated_at: new Date().toISOString(),
    });

    const tplSessionId = randomUUID();
    const tplSessRes = await app.request('/motion-api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: tplSessionId, mode: 'motion', templateId: 'studio-smoke-tpl' }),
    });
    assert.equal(tplSessRes.status, 201);
    const tplSessBody = (await tplSessRes.json()) as { sessionId: string; title: string };
    assert.equal(tplSessBody.sessionId, tplSessionId);
    assert.equal(tplSessBody.title, 'Smoke Template');

    // First artifact without repeating templateId inherits session.templateId and clones zero-copy.
    const inheritedArtifactRes = await app.request(`/motion-api/sessions/${tplSessionId}/artifacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: createdProj.revision, expectedProjectId: createdProj.projectId }),
    });
    assert.equal(inheritedArtifactRes.status, 201);
    const inheritedArtifact = (await inheritedArtifactRes.json()) as {
      projectId: string;
      projectTitle: string;
      templateId: string;
      fileCount: number;
    };
    assert.equal(inheritedArtifact.templateId, 'studio-smoke-tpl');
    assert.equal(inheritedArtifact.projectTitle, 'Smoke Template');
    assert.equal(inheritedArtifact.fileCount, 1);
    const inheritedIndexRes = await app.request(`/api/projects/${inheritedArtifact.projectId}/files/index.html`);
    assert.equal(inheritedIndexRes.status, 200);
    assert.equal(
      ((await inheritedIndexRes.json()) as { content: string }).content,
      '<div data-composition-id="main">Template</div>',
    );

    // Subsequent artifact with explicit templateId (Studio createArtifact / templateHandoff flow).
    const cloneRequestId = randomUUID();
    const createExplicitArtifact = () => app.request(`/motion-api/sessions/${tplSessionId}/artifacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: 'studio-smoke-tpl', projectType: 'template', requestId: cloneRequestId, title: 'Custom Template Copy' }),
    });
    const explicitArtifactRes = await createExplicitArtifact();
    assert.equal(explicitArtifactRes.status, 201);
    const explicitArtifact = (await explicitArtifactRes.json()) as {
      projectId: string;
      projectTitle: string;
      templateId: string;
    };
    assert.equal(explicitArtifact.templateId, 'studio-smoke-tpl');
    assert.equal(explicitArtifact.projectTitle, 'Custom Template Copy');
    const repeated = await createExplicitArtifact();
    assert.equal(repeated.status, 200);
    const replay = await repeated.json();
    assert.equal(replay.projectId, explicitArtifact.projectId);
    assert.equal(replay.replayed, true);
    const explicitIndexRes = await app.request(`/api/projects/${explicitArtifact.projectId}/files/index.html`);
    assert.equal(explicitIndexRes.status, 200);
    assert.equal(
      ((await explicitIndexRes.json()) as { content: string }).content,
      '<div data-composition-id="main">Template</div>',
    );

    // An editor asking to open an editable project must never receive a blank copy.
    const projectsBeforeRefusal = pgClient.tables.get('projects')!.length;
    const refused = await app.request(`/motion-api/sessions/${tplSessionId}/artifacts`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: 'studio-ref-only-tpl', projectType: 'template', requestId: randomUUID() }),
    });
    assert.equal(refused.status, 400);
    assert.equal((await refused.json()).code, 'TEMPLATE_NOT_COPYABLE');
    assert.equal(pgClient.tables.get('projects')!.length, projectsBeforeRefusal);

    // Reference-only template falls back cleanly to a blank project inside the session.
    const refArtifactRes = await app.request(`/motion-api/sessions/${tplSessionId}/artifacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: 'studio-ref-only-tpl', title: 'Ref Recreation' }),
    });
    assert.equal(refArtifactRes.status, 201);
    const refArtifact = (await refArtifactRes.json()) as { projectId: string; projectTitle: string };
    assert.ok(refArtifact.projectId);
    assert.equal(refArtifact.projectTitle, 'Ref Recreation');

    // POST /motion-api/projects with editable templateId also clones zero-copy.
    const projFromTplRes = await app.request('/motion-api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: 'studio-smoke-tpl', title: 'Direct Project Clone' }),
    });
    assert.equal(projFromTplRes.status, 201);
    const projFromTpl = (await projFromTplRes.json()) as {
      projectId: string;
      projectTitle: string;
      templateId: string;
    };
    assert.equal(projFromTpl.templateId, 'studio-smoke-tpl');
    assert.equal(projFromTpl.projectTitle, 'Direct Project Clone');
    const projFromTplIndex = await app.request(`/api/projects/${projFromTpl.projectId}/files/index.html`);
    assert.equal(projFromTplIndex.status, 200);
    assert.equal(
      ((await projFromTplIndex.json()) as { content: string }).content,
      '<div data-composition-id="main">Template</div>',
    );

    // Zero-artifact session with a removed/missing inherited templateId falls back cleanly to a blank project,
    // while an explicit missing templateId on the request still fails with 404.
    const goneSessionId = randomUUID();
    const goneSessRes = await app.request('/motion-api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: goneSessionId, mode: 'motion', templateId: 'removed-catalog-tpl' }),
    });
    assert.equal(goneSessRes.status, 201);
    const goneInheritedRes = await app.request(`/motion-api/sessions/${goneSessionId}/artifacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(goneInheritedRes.status, 201);
    const goneInherited = (await goneInheritedRes.json()) as { projectId: string };
    assert.ok(goneInherited.projectId);

    const explicitMissingRes = await app.request(`/motion-api/sessions/${goneSessionId}/artifacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: 'removed-catalog-tpl' }),
    });
    assert.equal(explicitMissingRes.status, 404);

    // Shared capability parity: MCP openmotion_create_project with { templateId } (even with projectType=natural_language)
    // also clones zero-copy via the same createOrCloneProject service, and falls back for reference-only templates.
    const mcpCloneCall = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_create_project',
        arguments: {
          projectType: 'natural_language',
          title: 'MCP Shared Clone',
          requirements: 'Use the smoke template as a starting point',
          templateId: 'studio-smoke-tpl',
          requestId: 'req-mcp-shared-clone',
        },
      }),
    });
    assert.equal(mcpCloneCall.status, 200);
    const mcpCloneBody = (await mcpCloneCall.json()) as { projectId: string; templateId: string };
    assert.equal(mcpCloneBody.templateId, 'studio-smoke-tpl');
    const mcpCloneIndex = await app.request(`/api/projects/${mcpCloneBody.projectId}/files/index.html`);
    assert.equal(mcpCloneIndex.status, 200);
    assert.equal(
      ((await mcpCloneIndex.json()) as { content: string }).content,
      '<div data-composition-id="main">Template</div>',
    );

    const mcpRefFallbackCall = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_create_project',
        arguments: {
          projectType: 'natural_language',
          title: 'MCP Ref Fallback',
          requirements: 'Recreate from reference template',
          templateId: 'studio-ref-only-tpl',
          requestId: 'req-mcp-ref-fallback',
        },
      }),
    });
    assert.equal(mcpRefFallbackCall.status, 200);
    const mcpRefFallbackBody = (await mcpRefFallbackCall.json()) as { projectId: string };
    assert.ok(mcpRefFallbackBody.projectId);

    // 7. POST /motion-api/phase1/call (openmotion_get_project currentVersionId, openmotion_assets_use, P2 501)
    const getProjCall = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_get_project',
        arguments: { projectId: createdProj.projectId },
      }),
    });
    assert.equal(getProjCall.status, 200);
    const getProjBody = (await getProjCall.json()) as {
      projectId: string;
      revision: string;
      currentVersionId: string;
      version: { versionId: string };
    };
    assert.equal(getProjBody.projectId, createdProj.projectId);
    assert.equal(getProjBody.revision, createdProj.revision);
    assert.ok(getProjBody.currentVersionId);
    assert.equal(getProjBody.currentVersionId, getProjBody.version.versionId);

    const assetsListCall = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'list', sort: 'newest', offset: 0, limit: 40 },
      }),
    });
    assert.equal(assetsListCall.status, 200);
    const assetsListBody = (await assetsListCall.json()) as { assets: unknown[]; total: number };
    assert.deepEqual(assetsListBody.assets, []);
    assert.equal(assetsListBody.total, 0);

    const p2Call = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_manage_project',
        arguments: { action: 'comments', projectId: createdProj.projectId },
      }),
    });
    assert.equal(p2Call.status, 501);
    const p2Body = (await p2Call.json()) as { code: string; error: string };
    assert.equal(p2Body.code, 'FEATURE_DEFERRED_P2');
    assert.equal(typeof p2Body.error, 'string');

    // 8. GET /motion-api/generations + POST /motion-api/generations/:id/cancel (GenerationJob shape)
    const submitGenRes = await app.request('/motion-api/models/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modality: 'image',
        model: 'opendesign:mock-image-1',
        prompt: 'Golden hour mountain silhouette',
        projectId: createdProj.projectId,
        requestId: 'req-gen-studio-1',
      }),
    });
    assert.equal(submitGenRes.status, 202);
    const submittedGen = (await submitGenRes.json()) as {
      job: { id: string; model: { label: string }; createdAt: number; updatedAt: number; assets: unknown[]; saveToLibrary: boolean };
    };
    assert.equal(typeof submittedGen.job.createdAt, 'number');
    assert.equal(typeof submittedGen.job.updatedAt, 'number');
    assert.equal(typeof submittedGen.job.model.label, 'string');
    assert.ok(Array.isArray(submittedGen.job.assets));
    assert.equal(submittedGen.job.saveToLibrary, true);

    const gensRes = await app.request(`/motion-api/generations?projectId=${createdProj.projectId}`);
    assert.equal(gensRes.status, 200);
    const gensBody = (await gensRes.json()) as { jobs: Array<{ id: string }> };
    assert.equal(gensBody.jobs.length, 1);
    assert.equal(gensBody.jobs[0].id, submittedGen.job.id);

    const cancelGenRes = await app.request(`/motion-api/generations/${submittedGen.job.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(cancelGenRes.status, 200);
    const cancelGenBody = (await cancelGenRes.json()) as { job: { id: string; state: string } };
    assert.equal(cancelGenBody.job.id, submittedGen.job.id);
    assert.equal(cancelGenBody.job.state, 'cancelled');

    // 9. GET/PUT/POST /motion-api/tracking/preferences & GET /motion-api/health
    for (const method of ['GET', 'PUT', 'POST'] as const) {
      const prefRes = await app.request('/motion-api/tracking/preferences', {
        method,
        ...(method !== 'GET'
          ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false }) }
          : {}),
      });
      assert.equal(prefRes.status, 200, `expected 200 for ${method} /motion-api/tracking/preferences`);
      const prefBody = (await prefRes.json()) as { enabled: boolean; preference: boolean; locked: boolean };
      assert.equal(prefBody.enabled, false);
      assert.equal(prefBody.preference, false);
      assert.equal(prefBody.locked, true);
    }

    const motionHealthRes = await app.request('/motion-api/health');
    assert.equal(motionHealthRes.status, 200);
    assert.ok(((await motionHealthRes.json()) as { version?: string }).version);
  });
});

describe('Cloud API Entrypoint — Unified Config & Cookie-less Preview Subdomain Isolation (c5)', () => {
  registerMergedPreviewOriginCases(createApiFixture);
  it('validates c1/c2/c3/c4/c5 config defaults, trimming, bounds, and S3 CORS origin inclusion', () => {
    const defaults = makeConfig();
    assert.equal(defaults.BLOB_GC_GRACE_SECONDS, 604_800);
    assert.equal(defaults.S3_PRESIGN_CACHE_WINDOW_SEC, 3600);
    assert.equal(defaults.PREVIEW_PUBLIC_ORIGIN, undefined);
    assert.equal(defaults.PREVIEW_TOKEN_TTL_SEC, 900);
    assert.equal(defaults.HISTORY_COALESCE_WINDOW_MS, 4000);
    assert.deepEqual(resolveApiCorsAllowedOrigins(defaults), ['https://motion.example.test']);

    const configured = makeConfig({
      PREVIEW_PUBLIC_ORIGIN: '  https://preview.openmotion.test  ',
      PREVIEW_TOKEN_TTL_SEC: '600',
      S3_PRESIGN_CACHE_WINDOW_SEC: '1800',
      HISTORY_COALESCE_WINDOW_MS: '0',
    });
    assert.equal(configured.PREVIEW_PUBLIC_ORIGIN, 'https://preview.openmotion.test');
    assert.equal(configured.PREVIEW_TOKEN_TTL_SEC, 600);
    assert.equal(configured.S3_PRESIGN_CACHE_WINDOW_SEC, 1800);
    assert.equal(configured.HISTORY_COALESCE_WINDOW_MS, 0);
    assert.deepEqual(resolveApiCorsAllowedOrigins(configured), [
      'https://motion.example.test',
      'https://preview.openmotion.test',
    ]);

    assert.throws(() => makeConfig({ S3_PRESIGN_CACHE_WINDOW_SEC: '0' }), /INVALID_CONFIG/);
    assert.throws(() => makeConfig({ PREVIEW_TOKEN_TTL_SEC: '0' }), /INVALID_CONFIG/);
    assert.throws(() => makeConfig({ PREVIEW_PUBLIC_ORIGIN: 'not-a-url' }), /INVALID_CONFIG/);
    assert.throws(() => makeConfig({ HISTORY_COALESCE_WINDOW_MS: '-1' }), /INVALID_CONFIG/);
  });

  it('enforces strict preview host isolation (403 PREVIEW_ORIGIN_ISOLATED), ignores cookies, and validates scoped preview tokens', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const fixture = createApiFixture({
      config: {
        AUTH_MODE: 'oidc',
        APP_PUBLIC_ORIGIN: 'https://motion.example.test',
        PREVIEW_PUBLIC_ORIGIN: 'https://preview.openmotion.test',
        PREVIEW_TOKEN_TTL_SEC: '900',
        TRUST_PROXY_HOPS: '1',
      },
    });
    const { app, config, authStore, pgClient } = fixture;

    const userId = randomUUID();
    const workspaceId = randomUUID();
    authStore.seedWorkspace({
      workspaceId,
      userId,
      oidcSub: 'oidc-preview-isolation-1',
      email: 'preview@example.test',
      displayName: 'Preview Creator',
      role: 'owner',
      slug: 'preview-ws',
      name: 'Preview Workspace',
    });
    pgClient.seed('workspaces', {
      id: workspaceId,
      slug: 'preview-ws',
      name: 'Preview Workspace',
      owner_user_id: userId,
      active_project_id: null,
      default_models: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const browserSession = await createBrowserSession(authStore, { userId, workspaceId });
    const cookieHeader = `${SESSION_COOKIE_NAME}=${browserSession.token}`;
    const mainMutateHeaders = {
      Cookie: cookieHeader,
      Origin: 'https://motion.example.test',
      'Content-Type': 'application/json',
    };

    // /__hyperframes_config exposes previewOrigin on main host
    const cfgRes = await app.request('/__hyperframes_config');
    assert.equal(cfgRes.status, 200);
    const cfgBody = (await cfgRes.json()) as { previewOrigin: string | null };
    assert.equal(cfgBody.previewOrigin, 'https://preview.openmotion.test');

    // Create two projects on the main origin
    const createA = await app.request('/motion-api/projects', {
      method: 'POST',
      headers: mainMutateHeaders,
      body: JSON.stringify({ title: 'Project Alpha' }),
    });
    assert.equal(createA.status, 201);
    const projectA = ((await createA.json()) as { projectId: string }).projectId;

    const createB = await app.request('/motion-api/projects', {
      method: 'POST',
      headers: mainMutateHeaders,
      body: JSON.stringify({ title: 'Project Beta' }),
    });
    assert.equal(createB.status, 201);
    const projectB = ((await createB.json()) as { projectId: string }).projectId;

    // Mint a project-scoped preview token on the main origin
    const tokenRes = await app.request(`/api/projects/${projectA}/preview-token`, {
      method: 'POST',
      headers: mainMutateHeaders,
    });
    assert.equal(tokenRes.status, 200);
    assert.equal(tokenRes.headers.get('cache-control'), 'no-store');
    const minted = (await tokenRes.json()) as {
      token: string;
      expiresAt: string;
      previewOrigin: string | null;
      previewUrl: string;
    };
    assert.equal(minted.previewOrigin, 'https://preview.openmotion.test');
    assert.ok(minted.previewUrl.startsWith(`https://preview.openmotion.test/api/projects/${projectA}/preview?pt=`));
    assert.ok(Date.parse(minted.expiresAt) > Date.now());

    // Unit-check token payload verification directly
    const secret = resolvePreviewTokenSecret(config);
    const decoded = verifyPreviewToken(minted.token, secret, { expectedProjectId: projectA });
    assert.ok(decoded);
    assert.equal(decoded.typ, 'om_preview');
    assert.equal(decoded.wid, workspaceId);
    assert.equal(decoded.pid, projectA);
    assert.equal(verifyPreviewToken(minted.token, secret, { expectedProjectId: projectB }), null);

    // 1. Preview host IMMEDIATELY REJECTS /motion-api/*, /auth/*, /oauth/*, /mcp, files, preview-token & mutations with 403 PREVIEW_ORIGIN_ISOLATED
    const blockedRequests: Array<{ method: string; path: string; hostHeader: Record<string, string> }> = [
      { method: 'GET', path: '/motion-api/projects', hostHeader: { Host: 'preview.openmotion.test' } },
      { method: 'GET', path: '/auth/me', hostHeader: { Host: 'preview.openmotion.test' } },
      { method: 'POST', path: '/api/security/csp-report', hostHeader: { Host: 'preview.openmotion.test' } },
      { method: 'POST', path: '/oauth/token', hostHeader: { Host: 'preview.openmotion.test' } },
      { method: 'POST', path: '/mcp', hostHeader: { 'X-Forwarded-Host': 'preview.openmotion.test' } },
      { method: 'GET', path: `/api/projects/${projectA}/files/index.html`, hostHeader: { Host: 'preview.openmotion.test' } },
      { method: 'POST', path: `/api/projects/${projectA}/preview-token`, hostHeader: { Host: 'preview.openmotion.test' } },
      { method: 'DELETE', path: `/api/projects/${projectA}/preview`, hostHeader: { Host: 'preview.openmotion.test' } },
    ];
    for (const entry of blockedRequests) {
      const res = await app.request(entry.path, {
        method: entry.method,
        headers: {
          ...entry.hostHeader,
          Cookie: cookieHeader,
        },
      });
      assert.equal(res.status, 403, `expected 403 on preview host for ${entry.method} ${entry.path}`);
      const body = (await res.json()) as { code: string };
      assert.equal(body.code, 'PREVIEW_ORIGIN_ISOLATED');
      assert.equal(
        res.headers.get('content-security-policy'),
        'frame-ancestors https://motion.example.test;',
      );
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('origin-agent-cluster'), '?1');
      assert.equal(res.headers.get('set-cookie'), null);
    }

    // 2. Preview host IGNORES browser session cookies on /api/projects/:id/preview (requires scoped preview token!)
    const cookieOnlyPreview = await app.request(`/api/projects/${projectA}/preview`, {
      headers: {
        Host: 'preview.openmotion.test',
        Cookie: cookieHeader,
      },
    });
    assert.equal(cookieOnlyPreview.status, 401);

    // 3. Valid scoped preview token via ?pt=... AND X-OpenMotion-Preview-Token succeeds on preview host with security headers
    const viaQuery = await app.request(
      `/api/projects/${projectA}/preview?pt=${encodeURIComponent(minted.token)}`,
      { headers: { Host: 'preview.openmotion.test' } },
    );
    assert.equal(viaQuery.status, 200);
    assert.equal(
      viaQuery.headers.get('content-security-policy'),
      'frame-ancestors https://motion.example.test;',
    );
    assert.equal(viaQuery.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(viaQuery.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(viaQuery.headers.get('origin-agent-cluster'), '?1');
    assert.equal(viaQuery.headers.get('set-cookie'), null);
    const studioDoc = await app.request('/', { headers: { Host: 'motion.example.test' } });
    if (studioDoc.status === 200) {
      assert.equal(studioDoc.headers.get('origin-agent-cluster'), '?1');
    }
    const previewHtml = await viaQuery.text();
    assert.match(previewHtml, /Project Alpha/);
    const base = previewHtml.match(/<base href="([^"]+)"/)?.[1];
    assert.ok(base);
    const assetUrl = new URL('index.html', base);
    assert.equal(assetUrl.origin, minted.previewOrigin);
    const previewHeaders = { Host: assetUrl.host };
    const bridgeSrc = previewHtml.match(/<script src="([^"]+)" data-openmotion-preview=/)?.[1];
    assert.ok(bridgeSrc);
    const bridgeUrl = new URL(bridgeSrc);
    assert.equal(bridgeUrl.origin, minted.previewOrigin);
    assert.equal(bridgeUrl.search, '');
    const expectedSha = /^\/api\/preview-bridge\/([a-f0-9]{64})\.js$/.exec(bridgeUrl.pathname)?.[1];
    assert.ok(expectedSha);
    const bridgeAsset = await app.request(bridgeSrc, { headers: previewHeaders });
    assert.equal(bridgeAsset.status, 200);
    assert.match(bridgeAsset.headers.get('cache-control') ?? '', /immutable/);
    const snapdomAsset = await app.request('/api/vendor/snapdom.js', { headers: previewHeaders });
    assert.equal(snapdomAsset.status, 200);
    assert.match(snapdomAsset.headers.get('content-type') ?? '', /javascript/);
    assert.equal(snapdomAsset.headers.get('set-cookie'), null);
    assert.match(await snapdomAsset.text(), /window\.snapdom/);
    const browserExportAsset = await app.request('/api/vendor/browser-export.js', { headers: previewHeaders });
    assert.equal(browserExportAsset.status, 200);
    assert.match(browserExportAsset.headers.get('content-type') ?? '', /javascript/);
    assert.equal(browserExportAsset.headers.get('cache-control'), 'no-cache');
    assert.equal(browserExportAsset.headers.get('set-cookie'), null);
    assert.match(await browserExportAsset.text(), /__openmotionBrowserExport/);
    const browserExportPost = await app.request('/api/vendor/browser-export.js', {
      method: 'POST',
      headers: previewHeaders,
    });
    assert.equal(browserExportPost.status, 403);
    const script = await bridgeAsset.text();
    assert.equal(createHash('sha256').update(script).digest('hex'), expectedSha);
    assert.ok(previewHtml.includes('integrity="sha256-' + Buffer.from(expectedSha, 'hex').toString('base64') + '"'));
    assert.equal((await fixture.storage.getObjectBuffer('system/preview-bridge/' + expectedSha + '.js')).toString(), script);
    assert.ok(!script.includes(minted.token) && !script.includes(projectA));
    const legacy = await app.request('/api/preview-bridge.js?v=retired', { headers: previewHeaders });
    assert.equal(legacy.headers.get('cache-control'), 'no-store');
    assert.equal(await legacy.text(), script);

    const foreignScript = Buffer.from('// another deployed bridge build');
    const foreignHash = createHash('sha256').update(foreignScript).digest('hex');
    const foreignUrl = '/api/preview-bridge/' + foreignHash + '.js';
    const foreignKey = 'system/preview-bridge/' + foreignHash + '.js';
    const missing = await app.request(foreignUrl, { headers: previewHeaders });
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('cdn-cache-control'), 'no-store');
    await fixture.storage.putObject(foreignKey, 'different bytes', 'application/javascript');
    const corrupt = await app.request(foreignUrl, { headers: previewHeaders });
    assert.equal(corrupt.status, 503);
    assert.equal(corrupt.headers.get('cache-control'), 'no-store');
    await fixture.storage.putObject(foreignKey, foreignScript, 'application/javascript');
    const archived = await app.request(foreignUrl, { headers: previewHeaders });
    assert.equal(archived.status, 200);
    assert.match(archived.headers.get('cache-control') ?? '', /immutable/);
    assert.deepEqual(Buffer.from(await archived.arrayBuffer()), foreignScript);

    const assetResponse = await app.request(assetUrl.href, { headers: previewHeaders });
    assert.equal(assetResponse.status, 200);
    assert.match(await assetResponse.text(), /Project Alpha/);
    const assetHead = await app.request(assetUrl.href, { method: 'HEAD', headers: previewHeaders });
    assert.equal(assetHead.status, 200);
    assert.equal(await assetHead.text(), '');
    const foreignAsset = await app.request(assetUrl.href.replace(projectA, projectB), { headers: previewHeaders });
    assert.equal(foreignAsset.status, 401);
    const sameOriginHtml = await app.request(`/api/projects/${projectA}/preview`, {
      headers: { Cookie: cookieHeader },
    });
    assert.doesNotMatch(await sameOriginHtml.text(), /~assets\/|data-openmotion-preview|openmotion-preview-bridge/);
    assert.match(sameOriginHtml.headers.get('content-security-policy') ?? '', /sandbox/);
    const mainAsset = await app.request(`/api/projects/${projectA}/preview/index.html`, {
      headers: { Cookie: cookieHeader },
    });
    assert.match(mainAsset.headers.get('content-security-policy') ?? '', /script-src 'none'/);
    const nav = (path: string, site: string) => app.request(path, {
      headers: { Cookie: cookieHeader, 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': site },
    });
    const documentPath = `/api/projects/${projectA}/preview/comp/index.html?capture=1`;
    const mainNavigation = await nav(documentPath, 'same-origin');
    assert.equal(mainNavigation.status, 302);
    const isolatedLocation = new URL(mainNavigation.headers.get('location')!);
    assert.equal(isolatedLocation.origin, minted.previewOrigin);
    assert.equal(isolatedLocation.searchParams.get('capture'), '1');
    assert.ok(verifyPreviewToken(isolatedLocation.searchParams.get('pt'), secret, { expectedProjectId: projectA }));
    assert.equal((await nav(documentPath, 'same-site')).status, 403);
    assert.equal((await nav(documentPath, 'cross-site')).status, 403);

    const viaHeader = await app.request(`/api/projects/${projectA}/preview`, {
      headers: {
        'X-Forwarded-Host': 'preview.openmotion.test',
        'X-OpenMotion-Preview-Token': minted.token,
      },
    });
    assert.equal(viaHeader.status, 200);

    // 4. Cross-project preview token is rejected (401)
    const crossProject = await app.request(
      `/api/projects/${projectB}/preview?pt=${encodeURIComponent(minted.token)}`,
      { headers: { Host: 'preview.openmotion.test' } },
    );
    assert.equal(crossProject.status, 401);

    // 5. Expired preview token is rejected (401)
    const expired = signPreviewToken(
      { workspaceId, projectId: projectA, ttlSec: 60, nowMs: Date.now() - 120_000 },
      secret,
    );
    const expiredRes = await app.request(
      `/api/projects/${projectA}/preview?pt=${encodeURIComponent(expired.token)}`,
      { headers: { Host: 'preview.openmotion.test' } },
    );
    assert.equal(expiredRes.status, 401);
    const expiredAsset = await app.request(assetUrl.href.replace(minted.token, expired.token), { headers: previewHeaders });
    assert.equal(expiredAsset.status, 401);

    // A live Studio session renews asset URLs without replacing the loaded document.
    const leaseRequest = async (id: string, assetLease: true | string) => {
      const response = await app.request(`/api/projects/${id}/preview-token`, {
        method: 'POST', headers: mainMutateHeaders, body: JSON.stringify({ assetLease }),
      });
      assert.equal(response.status, 200);
      return response.json() as Promise<{ token: string; assetLease: string; previewUrl: string }>;
    };
    const initial = await leaseRequest(projectA, true);
    const leaseDocument = await app.request(initial.previewUrl, { headers: previewHeaders });
    const leaseBase = (await leaseDocument.text()).match(/<base href="([^"]+)"/)?.[1];
    assert.ok(leaseBase?.includes(initial.assetLease));
    const secondLease = await leaseRequest(projectA, true);
    const otherDocument = await app.request(secondLease.previewUrl, {
      headers: { ...previewHeaders, 'If-None-Match': leaseDocument.headers.get('etag')! },
    });
    assert.equal(otherDocument.status, 200);
    const otherHtml = await otherDocument.text();
    assert.ok(otherHtml.includes(secondLease.assetLease));
    assert.ok(!otherHtml.includes(initial.assetLease));
    assert.notEqual(otherDocument.headers.get('etag'), leaseDocument.headers.get('etag'));
    const leaseAssetUrl = new URL('index.html', leaseBase);
    assert.equal((await app.request(leaseAssetUrl.href, { headers: previewHeaders })).status, 200);
    const foreignLease = await leaseRequest(projectB, initial.assetLease);
    assert.notEqual(foreignLease.assetLease, initial.assetLease);
    assert.equal((await app.request(leaseAssetUrl.href.replace(projectA, projectB), { headers: previewHeaders })).status, 401);
    assert.equal((await app.request(initial.previewUrl.replace(initial.token, initial.assetLease), { headers: previewHeaders })).status, 401);
    t.mock.timers.tick(600_000);
    const renewed = await leaseRequest(projectA, initial.assetLease);
    assert.equal(renewed.assetLease, initial.assetLease);
    t.mock.timers.tick(301_000);
    assert.equal((await app.request(initial.previewUrl, { headers: previewHeaders })).status, 401);
    assert.equal((await app.request(leaseAssetUrl.href, { headers: previewHeaders })).status, 200);
    t.mock.timers.tick(600_000);
    assert.equal((await app.request(leaseAssetUrl.href, { headers: previewHeaders })).status, 401);
    assert.notEqual((await leaseRequest(projectA, initial.assetLease)).assetLease, initial.assetLease);

    // 6. Preview token is NEVER accepted as a Bearer token on main-origin /motion-api/* or /mcp
    const mainApiWithPreviewToken = await app.request('/motion-api/projects', {
      headers: { Authorization: `Bearer ${minted.token}` },
    });
    assert.equal(mainApiWithPreviewToken.status, 401);

    const mcpWithPreviewToken = await app.request('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${minted.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assert.equal(mcpWithPreviewToken.status, 401);

    // 7. Read-only runtime/vendor/fonts/health/OPTIONS routes remain reachable on the preview host
    for (const allowedPath of [
      '/api/runtime.js',
      '/api/vendor/gsap/gsap.min.js',
      '/api/vendor/gsap/gsap@3.15.0/dist/MotionPathPlugin.min.js',
      '/api/fonts',
      '/api/health/live',
    ]) {
      const res = await app.request(allowedPath, {
        headers: { Host: 'preview.openmotion.test' },
      });
      assert.equal(res.status, 200, `expected 200 on preview host for ${allowedPath}`);
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    }

    const optRes = await app.request(`/api/projects/${projectA}/preview`, {
      method: 'OPTIONS',
      headers: {
        Host: 'preview.openmotion.test',
        Origin: 'https://motion.example.test',
      },
    });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers.get('access-control-allow-origin'), 'https://motion.example.test');
    assert.equal(optRes.headers.get('access-control-allow-credentials'), null);

    // 8. Even in AUTH_MODE=dev, preview host never falls back to dev_bypass without a valid preview token
    const devIsolated = createApiFixture({
      config: {
        AUTH_MODE: 'dev',
        APP_PUBLIC_ORIGIN: 'https://motion.example.test',
        PREVIEW_PUBLIC_ORIGIN: 'https://preview.openmotion.test',
      },
    });
    const devProjRes = await devIsolated.app.request('/motion-api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Dev Isolated' }),
    });
    const devProjId = ((await devProjRes.json()) as { projectId: string }).projectId;
    const devUnauthPreview = await devIsolated.app.request(`/api/projects/${devProjId}/preview`, {
      headers: { Host: 'preview.openmotion.test' },
    });
    assert.equal(devUnauthPreview.status, 401);

    // 9. When PREVIEW_PUBLIC_ORIGIN is unset (local Compose dev), /__hyperframes_config reports previewOrigin: null and single-host preview works seamlessly
    const localDev = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const localCfg = (await (await localDev.app.request('/__hyperframes_config')).json()) as {
      previewOrigin: string | null;
    };
    assert.equal(localCfg.previewOrigin, null);
    const localProjId = (
      (await (
        await localDev.app.request('/motion-api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'Single Host Local' }),
        })
      ).json()) as { projectId: string }
    ).projectId;
    const localPreview = await localDev.app.request(`/api/projects/${localProjId}/preview`);
    assert.equal(localPreview.status, 200);
  });
});

// ---------------------------------------------------------------------------
// 7b. Cloud game play on the isolated preview origin (SC-2)
// ---------------------------------------------------------------------------

const CLOUD_PREVIEW_GAME_ID = 'cloud-preview-template';

/** Self-contained template source so the play gate is exercised without touching the repository templates. */
function cloudPreviewTemplateSource(): GamePlayContentSource {
  const revision = 'tpl-rev-7';
  return {
    kind: 'template',
    async resolveEntry(gameId) {
      if (gameId !== CLOUD_PREVIEW_GAME_ID) return null;
      return { id: gameId, kind: 'template', revision, title: 'Cloud Preview Template' };
    },
    async readFile(gameId, relativePath, options) {
      if (gameId !== CLOUD_PREVIEW_GAME_ID) return null;
      const resolvedRevision = options?.revision ?? revision;
      if (relativePath === 'index.html') {
        return {
          path: relativePath,
          data: Buffer.from(
            '<!doctype html><html><head><title>Cloud Preview Template</title></head><body><canvas id="GameCanvas"></canvas></body></html>',
          ),
          mime: 'text/html; charset=utf-8',
          revision: resolvedRevision,
        };
      }
      if (relativePath === 'game.js') {
        return {
          path: relativePath,
          data: Buffer.from('window.__cloudPreviewTemplate = true;'),
          mime: 'text/javascript; charset=utf-8',
          revision: resolvedRevision,
        };
      }
      return null;
    },
  };
}

describe('Cloud API Entrypoint — Cloud game play isolated preview gate', () => {
  const MAIN_ORIGIN = 'https://motion.example.test';
  const PREVIEW_ORIGIN = 'https://preview.example.test';

  it('requires a scoped token for play, blocks other game routes, and never sets cookies on the preview origin', async () => {
    const { app } = createApiFixture({
      config: {
        AUTH_MODE: 'dev',
        APP_PUBLIC_ORIGIN: MAIN_ORIGIN,
        PREVIEW_PUBLIC_ORIGIN: PREVIEW_ORIGIN,
      },
      deps: { gameContentSources: [cloudPreviewTemplateSource()] },
    });

    // 1. Without a token the isolated preview origin rejects play (401) and every other game route (403).
    const anonymousPlay = await app.request(
      `${PREVIEW_ORIGIN}/motion-api/games/${CLOUD_PREVIEW_GAME_ID}/play/index.html`,
    );
    assert.equal(anonymousPlay.status, 401);
    assert.equal(((await anonymousPlay.json()) as { code: string }).code, 'UNAUTHORIZED');
    assert.equal(anonymousPlay.headers.get('set-cookie'), null);

    const blockedGameRoutes: ReadonlyArray<readonly [string, string]> = [
      ['GET', `/motion-api/games/${CLOUD_PREVIEW_GAME_ID}/preview-url`],
      ['GET', `/motion-api/games/${CLOUD_PREVIEW_GAME_ID}/load-status`],
      ['POST', `/motion-api/games/${CLOUD_PREVIEW_GAME_ID}/load-reset`],
      ['GET', `/cloud-api/games/${CLOUD_PREVIEW_GAME_ID}/preview-url`],
      ['GET', `/cloud-api/games/${CLOUD_PREVIEW_GAME_ID}/load-status`],
      ['POST', `/cloud-api/games/${CLOUD_PREVIEW_GAME_ID}/load-reset`],
    ];
    for (const [method, path] of blockedGameRoutes) {
      const res = await app.request(`${PREVIEW_ORIGIN}${path}`, { method });
      assert.equal(res.status, 403, `expected 403 on the preview origin for ${method} ${path}`);
      assert.equal(((await res.json()) as { code: string }).code, 'PREVIEW_ORIGIN_ISOLATED');
      assert.equal(res.headers.get('set-cookie'), null);
    }

    // 2. Mint the scoped token on the main origin, then serve token-scoped play on both prefixes.
    const mintedRes = await app.request(`${MAIN_ORIGIN}/motion-api/games/${CLOUD_PREVIEW_GAME_ID}/preview-url`);
    assert.equal(mintedRes.status, 200);
    const minted = (await mintedRes.json()) as { url: string; isolated: boolean; revision: string };
    assert.equal(minted.isolated, true);
    assert.equal(minted.revision, 'tpl-rev-7');
    assert.ok(minted.url.startsWith(`${PREVIEW_ORIGIN}/motion-api/games/${CLOUD_PREVIEW_GAME_ID}/play/~t/`));
    const token = extractGamePreviewToken(new Request(minted.url));
    assert.ok(token);

    for (const prefix of ['/motion-api/games', '/cloud-api/games']) {
      const playRes = await app.request(
        `${PREVIEW_ORIGIN}${prefix}/${CLOUD_PREVIEW_GAME_ID}/play/~t/${encodeURIComponent(token)}/index.html`,
      );
      assert.equal(playRes.status, 200, `expected 200 for ${prefix} on the preview origin`);
      assert.equal(playRes.headers.get('set-cookie'), null);
      assert.equal(playRes.headers.get('referrer-policy'), 'no-referrer');
      const csp = playRes.headers.get('content-security-policy') ?? '';
      assert.match(csp, /sandbox [^;]*allow-same-origin/);
      assert.match(csp, /frame-ancestors https:\/\/motion\.example\.test(?:;|$)/);
      assert.doesNotMatch(csp, /frame-ancestors [^;]*'self'/);
      assert.match(await playRes.text(), /Cloud Preview Template/);

      // Relative subresources inherit the path-embedded token and stay cookie-less.
      const assetRes = await app.request(
        `${PREVIEW_ORIGIN}${prefix}/${CLOUD_PREVIEW_GAME_ID}/play/~t/${encodeURIComponent(token)}/game.js`,
      );
      assert.equal(assetRes.status, 200);
      assert.equal(assetRes.headers.get('set-cookie'), null);
      assert.equal(await assetRes.text(), 'window.__cloudPreviewTemplate = true;');
    }
  });

  it('requires authentication for the game asset catalog before bridging open, acquire and import', async () => {
    const { app } = createApiFixture({ config: { AUTH_MODE: 'oidc', APP_PUBLIC_ORIGIN: MAIN_ORIGIN } });
    for (const prefix of ['/cloud-api', '/motion-api']) {
      for (const action of ['open', 'acquire', 'import']) {
        const response = await app.request(`${MAIN_ORIGIN}${prefix}/model-catalog/${action}`, {
          method: 'POST',
          headers: { origin: MAIN_ORIGIN },
        });
        assert.equal(response.status, 401, `${prefix}/model-catalog/${action}`);
      }
    }
  });

  it('degrades an expired session cookie to guest on public play in OIDC mode without swallowing a bad workspace header', async () => {
    const fixture = createApiFixture({
      config: {
        AUTH_MODE: 'oidc',
        APP_PUBLIC_ORIGIN: MAIN_ORIGIN,
        PREVIEW_PUBLIC_ORIGIN: PREVIEW_ORIGIN,
      },
      deps: { gameContentSources: [cloudPreviewTemplateSource()] },
    });
    const { app, authStore, pgClient } = fixture;

    const userId = randomUUID();
    const workspaceId = randomUUID();
    authStore.seedWorkspace({
      workspaceId,
      userId,
      oidcSub: 'oidc-cloud-game-play-1',
      email: 'game-play@example.test',
      displayName: 'Game Player',
      role: 'owner',
      slug: 'game-play-ws',
      name: 'Game Play Workspace',
    });
    pgClient.seed('workspaces', {
      id: workspaceId,
      slug: 'game-play-ws',
      name: 'Game Play Workspace',
      owner_user_id: userId,
      active_project_id: null,
      default_models: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    const liveSession = await createBrowserSession(authStore, { userId, workspaceId });

    // Expired/unknown session cookie degrades to guest instead of blocking public template play.
    const guestPlay = await app.request(
      `${MAIN_ORIGIN}/motion-api/games/${CLOUD_PREVIEW_GAME_ID}/play/index.html`,
      { headers: { Cookie: `${SESSION_COOKIE_NAME}=expired-session-token` } },
    );
    assert.equal(guestPlay.status, 200);
    assert.match(await guestPlay.text(), /Cloud Preview Template/);

    // A malformed workspace header is a 400 and must NOT be swallowed by that degradation.
    const badWorkspace = await app.request(
      `${MAIN_ORIGIN}/motion-api/games/${CLOUD_PREVIEW_GAME_ID}/play/index.html`,
      {
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${liveSession.token}`,
          'X-OpenMotion-Workspace-Id': 'not-a-uuid',
        },
      },
    );
    assert.equal(badWorkspace.status, 400);
    assert.equal(((await badWorkspace.json()) as { code: string }).code, 'INVALID_ARGUMENT');
  });

  it('wires SC-1 game interactions across /cloud-api/games and /motion-api/games with OIDC auth, CSRF, guest read, and preview-host isolation', async () => {
    const fixture = createApiFixture({
      config: {
        AUTH_MODE: 'oidc',
        APP_PUBLIC_ORIGIN: MAIN_ORIGIN,
        PREVIEW_PUBLIC_ORIGIN: PREVIEW_ORIGIN,
      },
      deps: {
        gameInteractionStore: new InMemoryGameInteractionStore(),
      },
    });
    const { app, authStore, pgClient } = fixture;

    const userId = randomUUID();
    const workspaceId = randomUUID();
    authStore.seedWorkspace({
      workspaceId,
      userId,
      oidcSub: 'oidc-game-interactions-1',
      email: 'interactions@example.test',
      displayName: 'Interactions Player',
      role: 'owner',
      slug: 'interactions-ws',
      name: 'Interactions Workspace',
    });
    pgClient.seed('workspaces', {
      id: workspaceId,
      slug: 'interactions-ws',
      name: 'Interactions Workspace',
      owner_user_id: userId,
      active_project_id: null,
      default_models: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    const liveSession = await createBrowserSession(authStore, { userId, workspaceId });

    // Anonymous writes are rejected with 401 on both prefixes.
    for (const prefix of ['/cloud-api/games', '/motion-api/games']) {
      const anonReact = await app.request(`${MAIN_ORIGIN}${prefix}/neon-drift/reaction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: MAIN_ORIGIN },
        body: JSON.stringify({ value: 1 }),
      });
      assert.equal(anonReact.status, 401);
    }

    // Cross-origin cookie write is blocked by CSRF Origin check (403).
    const csrfReact = await app.request(`${MAIN_ORIGIN}/cloud-api/games/neon-drift/reaction`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE_NAME}=${liveSession.token}`,
        Origin: 'https://evil.example.test',
      },
      body: JSON.stringify({ value: 1 }),
    });
    assert.equal(csrfReact.status, 403);

    // Same-origin authenticated reaction + favorite succeed and persist across prefixes.
    const reactRes = await app.request(`${MAIN_ORIGIN}/cloud-api/games/neon-drift/reaction`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE_NAME}=${liveSession.token}`,
        Origin: MAIN_ORIGIN,
      },
      body: JSON.stringify({ value: 1, source: 'template' }),
    });
    assert.equal(reactRes.status, 200);
    const reactBody = (await reactRes.json()) as { reaction: number; likes: number };
    assert.equal(reactBody.reaction, 1);
    assert.equal(reactBody.likes, 1);

    const favRes = await app.request(`${MAIN_ORIGIN}/motion-api/games/neon-drift/favorite`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE_NAME}=${liveSession.token}`,
        Origin: MAIN_ORIGIN,
      },
      body: JSON.stringify({ favorite: true, source: 'template' }),
    });
    assert.equal(favRes.status, 200);
    assert.equal(((await favRes.json()) as { favorite: boolean }).favorite, true);

    // Expired session cookie degrades cleanly to guest on GET /interactions (counts visible, personal state cleared).
    const guestBatch = await app.request(`${MAIN_ORIGIN}/cloud-api/games/interactions?ids=neon-drift`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=expired-session-token` },
    });
    assert.equal(guestBatch.status, 200);
    const guestItem = ((await guestBatch.json()) as { items: Record<string, { likes: number; reaction: number; favorite: boolean }> }).items['neon-drift'];
    assert.equal(guestItem.likes, 1);
    assert.equal(guestItem.reaction, 0);
    assert.equal(guestItem.favorite, false);

    // Authenticated GET /interactions returns the user's saved reaction and favorite.
    const authedBatch = await app.request(`${MAIN_ORIGIN}/cloud-api/games/interactions?ids=neon-drift`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${liveSession.token}` },
    });
    assert.equal(authedBatch.status, 200);
    const authedItem = ((await authedBatch.json()) as { items: Record<string, { likes: number; reaction: number; favorite: boolean }> }).items['neon-drift'];
    assert.equal(authedItem.reaction, 1);
    assert.equal(authedItem.favorite, true);

    // Expired session cookie degrades cleanly to guest on POST /:id/play (200),
    // while cross-origin live cookie POST /:id/play is still blocked by CSRF (403).
    const expiredCookiePlay = await app.request(`${MAIN_ORIGIN}/cloud-api/games/neon-drift/play`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE_NAME}=expired-session-token`,
        Origin: MAIN_ORIGIN,
      },
      body: JSON.stringify({ source: 'template' }),
    });
    assert.equal(expiredCookiePlay.status, 200);
    assert.equal(((await expiredCookiePlay.json()) as { plays: number }).plays, 1);

    const csrfPlay = await app.request(`${MAIN_ORIGIN}/cloud-api/games/neon-drift/play`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE_NAME}=${liveSession.token}`,
        Origin: 'https://evil.example.test',
      },
      body: JSON.stringify({ source: 'template' }),
    });
    assert.equal(csrfPlay.status, 403);

    // All interaction routes are blocked on the isolated preview origin (403 PREVIEW_ORIGIN_ISOLATED).
    const isoBatch = await app.request(`${PREVIEW_ORIGIN}/cloud-api/games/interactions?ids=neon-drift`);
    assert.equal(isoBatch.status, 403);
    assert.equal(((await isoBatch.json()) as { code: string }).code, 'PREVIEW_ORIGIN_ISOLATED');

    const isoPlay = await app.request(`${PREVIEW_ORIGIN}/motion-api/games/neon-drift/play`, { method: 'POST' });
    assert.equal(isoPlay.status, 403);
    assert.equal(((await isoPlay.json()) as { code: string }).code, 'PREVIEW_ORIGIN_ISOLATED');
  });

  it('wires SC-3 game search across /cloud-api/games and /motion-api/games with OIDC guest degradation, per-user isolation, community games, and preview-host isolation', async () => {
    const ownerUserId = randomUUID();
    const teammateUserId = randomUUID();
    const workspaceId = randomUUID();
    const fixture = createApiFixture({
      config: {
        AUTH_MODE: 'oidc',
        APP_PUBLIC_ORIGIN: MAIN_ORIGIN,
        PREVIEW_PUBLIC_ORIGIN: PREVIEW_ORIGIN,
      },
      deps: {
        gameProjectReadPort: new InMemoryGameProjectReadPort(
          [
            {
              id: 'owner-orbit',
              workspaceId,
              ownerUserId,
              title: 'Owner Orbit Runner',
              description: 'Private draft for owner',
              genre: 'platformer',
              style: 'pixel',
              status: 'ready',
              cover: null,
              revision: 'r1',
              updatedAt: '2026-12-02T10:00:00.000Z',
            },
            {
              id: 'teammate-orbit',
              workspaceId,
              ownerUserId: teammateUserId,
              title: 'Teammate Orbit Runner',
              description: 'Private draft for teammate in same workspace',
              genre: 'platformer',
              style: 'pixel',
              status: 'ready',
              cover: null,
              revision: 'r1',
              updatedAt: '2026-12-02T11:00:00.000Z',
            },
          ],
          'workspace-member',
        ),
      },
    });
    const { app, authStore, pgClient } = fixture;

    authStore.seedWorkspace({
      workspaceId,
      userId: ownerUserId,
      oidcSub: 'oidc-game-search-owner',
      email: 'search-owner@example.test',
      displayName: 'Search Owner',
      role: 'owner',
      slug: 'search-ws',
      name: 'Search Workspace',
    });
    authStore.seedWorkspace({
      workspaceId,
      userId: teammateUserId,
      oidcSub: 'oidc-game-search-teammate',
      email: 'search-teammate@example.test',
      displayName: 'Search Teammate',
      role: 'editor',
      slug: 'search-ws',
      name: 'Search Workspace',
    });
    pgClient.seed('workspaces', {
      id: workspaceId,
      slug: 'search-ws',
      name: 'Search Workspace',
      owner_user_id: ownerUserId,
      active_project_id: null,
      default_models: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    const ownerSession = await createBrowserSession(authStore, { userId: ownerUserId, workspaceId });

    // 1. Guest & expired cookie degrade cleanly on both prefixes: returns community games, zero private projects.
    for (const prefix of ['/motion-api/games', '/cloud-api/games']) {
      const guestRes = await app.request(`${MAIN_ORIGIN}${prefix}/search?q=${encodeURIComponent('小王子')}`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=expired-session-token` },
      });
      assert.equal(guestRes.status, 200);
      assert.equal(guestRes.headers.get('cache-control'), 'private, no-store');
      const guestBody = (await guestRes.json()) as {
        templates: Array<{ id: string; source: string; external?: { url: string } }>;
        projects: unknown[];
      };
      assert.equal(guestBody.projects.length, 0);
      assert.equal(
        guestBody.templates.some(
          (item) => item.id === 'community-little-prince' && item.source === 'community' && item.external?.url === 'https://littleprince.dev/',
        ),
        true,
      );
    }

    // 2. Authenticated owner sees ONLY own project (teammate in same workspace filtered out by owner-only defense-in-depth).
    const authedRes = await app.request(`${MAIN_ORIGIN}/cloud-api/games/search?q=orbit&scope=projects`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${ownerSession.token}` },
    });
    assert.equal(authedRes.status, 200);
    assert.equal(authedRes.headers.get('cache-control'), 'private, no-store');
    const authedBody = (await authedRes.json()) as { projects: Array<{ id: string }>; templates: unknown[] };
    assert.deepEqual(authedBody.projects.map((p) => p.id), ['owner-orbit']);
    assert.deepEqual(authedBody.templates, []);

    // 3. Isolated preview origin blocks /games/search on both prefixes with 403 PREVIEW_ORIGIN_ISOLATED.
    for (const prefix of ['/motion-api/games', '/cloud-api/games']) {
      const isoSearch = await app.request(`${PREVIEW_ORIGIN}${prefix}/search?q=orbit`);
      assert.equal(isoSearch.status, 403);
      assert.equal(((await isoSearch.json()) as { code: string }).code, 'PREVIEW_ORIGIN_ISOLATED');
    }
  });
});

// ---------------------------------------------------------------------------
// 8. OAuth Agent Workspace-Level Project Access & Cross-User Owner Isolation
// ---------------------------------------------------------------------------

describe('Cloud API Entrypoint — OAuth Agent Workspace Access & Cross-User Isolation', () => {
  it('grants an OAuth agent full access to its own user projects without per-project grants while isolating other users', async () => {
    const fixture = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const { app, config, pgClient, authStore } = fixture;

    const userId = config.DEV_USER_ID;
    const otherUserId = randomUUID();
    const workspaceId = config.DEV_WORKSPACE_ID;
    const clientId = 'oauth-client-codex';
    authStore.seedWorkspace({
      userId: otherUserId,
      workspaceId,
      email: 'colleague@example.test',
      displayName: 'Colleague',
      role: 'editor',
    });
    authStore.seedWorkspace({
      userId,
      workspaceId,
      email: 'owner@example.test',
      displayName: 'Owner',
    });
    const rawAccessToken = `om_oat_${'a'.repeat(40)}`;
    const tokenHash = createHash('sha256').update(rawAccessToken).digest('hex');
    await authStore.createOAuthToken({
      clientId,
      userId,
      workspaceId,
      accessTokenHash: tokenHash,
      refreshTokenHash: null,
      scope: DEFAULT_PAT_SCOPES.join(' '),
      resource: `${config.APP_PUBLIC_ORIGIN}/mcp`,
      accessExpiresAt: new Date(Date.now() + 3600_000),
      refreshExpiresAt: null,
    });

    // Create two web projects owned by the user (no project_grants rows!) and one owned by another user in the same workspace
    const createProj = async (title: string): Promise<string> => {
      const res = await app.request('/motion-api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      assert.equal(res.status, 201);
      return ((await res.json()) as { projectId: string }).projectId;
    };
    const projectA = await createProj('Web Project A');
    const projectB = await createProj('Web Project B');
    const otherUserProject = await createProj('Other User Private Project');
    const otherRow = pgClient.rows('projects').find(row => row.id === otherUserProject)!;
    otherRow.owner_user_id = otherUserId;

    const agent: AuthContext = {
      authMode: 'oidc', authMethod: 'oauth_bearer', role: 'editor', scopes: DEFAULT_PAT_SCOPES,
      clientId, userId, workspaceId,
    };
    const sessionA = pgClient.rows('projects').find(row => row.id === projectA)!.session_id as string;
    const sessionB = pgClient.rows('projects').find(row => row.id === projectB)!.session_id as string;
    const otherSession = otherRow.session_id as string;
    const workspace = fixture.services.workspace;

    // Same-user web projects are immediately accessible without manual per-project grants
    assert.equal((await workspace.openSessionForEditor(agent, sessionA, projectA, projectA)).projectId, projectA);
    assert.equal((await workspace.openSessionForEditor(agent, sessionB, projectB, projectB)).projectId, projectB);

    // Another user's project/session remains strictly isolated as NOT_FOUND
    await assert.rejects(workspace.selectProject(agent, projectA, otherUserProject), { code: 'PROJECT_NOT_FOUND' });
    await assert.rejects(workspace.openSessionForEditor(agent, otherSession, otherUserProject), { code: 'PROJECT_NOT_FOUND' });
    await assert.rejects(workspace.openSessionForEditor(agent, otherSession), { code: 'SESSION_NOT_FOUND' });

    // Initialize an MCP session authenticated as `oauth_bearer`
    const mcpHeaders = {
      Authorization: `Bearer ${rawAccessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    const initRes = await app.request('/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'codex-workspace-test', version: '1.0.0' },
        },
      }),
    });
    assert.equal(initRes.status, 200);
    const initJson = (await initRes.json()) as { result?: { instructions?: string } };
    assert.match(initJson.result?.instructions ?? '', /https:\/\/motion\.example\.test/);
    assert.match(initJson.result?.instructions ?? '', /After authorization, keep \/install\.md internal/);
    assert.match(initJson.result?.instructions ?? '', /a new chat in this client.*creative request/);
    assert.doesNotMatch(initJson.result?.instructions ?? '', /open a new Codex chat/);
    assert.ok(initJson.result?.instructions?.includes(`${config.APP_PUBLIC_ORIGIN}/mcp-setup`));
    const mcpSessionId = initRes.headers.get('mcp-session-id');
    assert.ok(mcpSessionId);

    const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
      const res = await app.request('/mcp', {
        method: 'POST',
        headers: { ...mcpHeaders, 'Mcp-Session-Id': mcpSessionId },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
      assert.equal(res.status, 200);
      return (await res.json()) as {
        result?: {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
          content?: Array<{ type: string; text?: string }>;
        };
      };
    };

    // 1. OAuth agent can immediately read & prepare_upload on web-created projectB without per-project grants
    const readProjectB = await callTool(2, 'openmotion_get_project', { projectId: projectB });
    assert.equal(readProjectB.result?.isError, undefined, JSON.stringify(readProjectB.result));
    const prepProjectB = await callTool(3, 'openmotion_import_assets', {
      action: 'prepare_upload',
      projectId: projectB,
      requestId: 'req_prep_b_1',
      files: [{ itemId: 'file-1', filename: 'hero.png', bytes: 1024, mimeType: 'image/png' }],
    });
    assert.equal(prepProjectB.result?.isError, undefined, JSON.stringify(prepProjectB.result));

    // A cloud archive has an absolute, authenticated download URL and can be uploaded through HTTP.
    const exportArgs = { action: 'export', projectIds: [projectB], requestId: 'archive-export-e2e' };
    const exported = await callTool(20, 'openmotion_project_archive', exportArgs);
    assert.equal(exported.result?.isError, undefined, JSON.stringify(exported.result));
    const archive = exported.result?.structuredContent as {
      archiveId: string; downloadUrl: string; downloadInstructions: string; bytes: number; sha256: string;
    };
    const archiveFile = `/motion-api/project-archives/${archive.archiveId}/file`;
    assert.equal(archive.downloadUrl, `${config.APP_PUBLIC_ORIGIN}${archiveFile}`);
    assert.match(archive.downloadInstructions, /OAuth.*PAT.*projects:read/);

    const receipt = pgClient.rows('idempotency_receipts').find(row => row.request_id === exportArgs.requestId)!;
    receipt.response_payload = { ...(receipt.response_payload as object), downloadUrl: archiveFile };
    const retried = await callTool(21, 'openmotion_project_archive', exportArgs);
    assert.deepEqual(retried.result?.structuredContent, { ...archive, replayed: true });

    const archiveHeadResponse = await app.request(archive.downloadUrl, {
      method: 'HEAD',
      headers: { Authorization: mcpHeaders.Authorization },
    });
    assert.equal(archiveHeadResponse.status, 200);
    assert.equal(archiveHeadResponse.headers.get('content-length'), String(archive.bytes));

    const archiveResponse = await app.request(archive.downloadUrl, {
      headers: { Authorization: mcpHeaders.Authorization },
    });
    assert.equal(archiveResponse.status, 302);
    const storageUrl = new URL(archiveResponse.headers.get('location')!);
    const zip = await fixture.storage.getObjectBuffer(decodeURIComponent(storageUrl.pathname.slice(1)));
    assert.equal(zip.byteLength, archive.bytes);
    assert.equal(createHash('sha256').update(zip).digest('hex'), archive.sha256);

    // Another OAuth user in the SAME workspace cannot download (GET/HEAD) or replay User A's archive.
    const sameWorkspaceOtherToken = `om_oat_${'b'.repeat(40)}`;
    await authStore.createOAuthToken({
      clientId: 'oauth-client-other-user',
      userId: otherUserId,
      workspaceId,
      accessTokenHash: createHash('sha256').update(sameWorkspaceOtherToken).digest('hex'),
      refreshTokenHash: null,
      scope: DEFAULT_PAT_SCOPES.join(' '),
      resource: `${config.APP_PUBLIC_ORIGIN}/mcp`,
      accessExpiresAt: new Date(Date.now() + 3600_000),
      refreshExpiresAt: null,
    });
    const otherOAuthHeaders = {
      Authorization: `Bearer ${sameWorkspaceOtherToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    assert.equal(
      (await app.request(archive.downloadUrl, { headers: { Authorization: otherOAuthHeaders.Authorization } })).status,
      404,
    );
    assert.equal(
      (
        await app.request(archive.downloadUrl, {
          method: 'HEAD',
          headers: { Authorization: otherOAuthHeaders.Authorization },
        })
      ).status,
      404,
    );
    const otherInitRes = await app.request('/mcp', {
      method: 'POST',
      headers: otherOAuthHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'codex-other-user-test', version: '1.0.0' },
        },
      }),
    });
    assert.equal(otherInitRes.status, 200);
    const otherMcpSessionId = otherInitRes.headers.get('mcp-session-id');
    assert.ok(otherMcpSessionId);
    const otherReplayRes = await app.request('/mcp', {
      method: 'POST',
      headers: { ...otherOAuthHeaders, 'Mcp-Session-Id': otherMcpSessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'openmotion_project_archive', arguments: exportArgs },
      }),
    });
    assert.equal(otherReplayRes.status, 200);
    const otherReplayJson = (await otherReplayRes.json()) as {
      result?: { isError?: boolean; structuredContent?: { error?: { code?: string } } };
    };
    assert.equal(otherReplayJson.result?.isError, true);
    assert.equal(otherReplayJson.result?.structuredContent?.error?.code, 'PROJECT_NOT_FOUND');

    // Confirm the same-workspace colleague OAuth token can export and download its own project archive.
    const otherExportRes = await app.request('/mcp', {
      method: 'POST',
      headers: { ...otherOAuthHeaders, 'Mcp-Session-Id': otherMcpSessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'openmotion_project_archive',
          arguments: { action: 'export', projectIds: [otherUserProject], requestId: 'archive-export-other-user' },
        },
      }),
    });
    assert.equal(otherExportRes.status, 200);
    const otherExportJson = (await otherExportRes.json()) as {
      result?: { isError?: boolean; structuredContent?: { downloadUrl?: string } };
    };
    assert.equal(otherExportJson.result?.isError, undefined, JSON.stringify(otherExportJson.result));
    const otherDownloadUrl = otherExportJson.result?.structuredContent?.downloadUrl!;
    assert.equal(
      (await app.request(otherDownloadUrl, { headers: { Authorization: otherOAuthHeaders.Authorization } })).status,
      302,
    );
    assert.equal(
      (await app.request(otherDownloadUrl, { headers: { Authorization: mcpHeaders.Authorization } })).status,
      404,
    );

    // Permanently deleting an exported project must keep the archive readable and replayable by its exporter,
    // while keeping it inaccessible to other OAuth users in the same workspace.
    const disposableProj = await createProj('Disposable Export Project');
    const disposableExportArgs = {
      action: 'export',
      projectIds: [disposableProj],
      requestId: 'archive-export-survives-delete',
    };
    const disposableExportRes = await callTool(22, 'openmotion_project_archive', disposableExportArgs);
    assert.equal(disposableExportRes.result?.isError, undefined, JSON.stringify(disposableExportRes.result));
    const disposableArchive = disposableExportRes.result?.structuredContent as {
      archiveId: string; downloadUrl: string;
    };
    const disposableRowIdx = pgClient.rows('projects').findIndex((row) => row.id === disposableProj);
    assert.ok(disposableRowIdx >= 0);
    pgClient.rows('projects').splice(disposableRowIdx, 1);

    assert.equal(
      (await app.request(disposableArchive.downloadUrl, { method: 'HEAD', headers: { Authorization: mcpHeaders.Authorization } })).status,
      200,
    );
    assert.equal(
      (await app.request(disposableArchive.downloadUrl, { headers: { Authorization: mcpHeaders.Authorization } })).status,
      302,
    );
    const disposableReplay = await callTool(23, 'openmotion_project_archive', disposableExportArgs);
    assert.equal(disposableReplay.result?.isError, undefined, JSON.stringify(disposableReplay.result));
    assert.equal((disposableReplay.result?.structuredContent as { replayed?: boolean })?.replayed, true);
    assert.equal(
      'ownerUserId' in ((disposableReplay.result?.structuredContent as Record<string, unknown>) ?? {}),
      false,
    );
    assert.equal(
      (await app.request(disposableArchive.downloadUrl, { headers: { Authorization: otherOAuthHeaders.Authorization } })).status,
      404,
    );

    // Sweeping expired archive:export receipts after 30 days must not revoke OAuth download access
    // for the exporter (nor widen access to other OAuth users in the same workspace).
    const receiptIdx = pgClient
      .rows('idempotency_receipts')
      .findIndex((row) => row.scope === 'archive:export' && row.resource_id === disposableArchive.archiveId);
    assert.ok(receiptIdx >= 0);
    pgClient.rows('idempotency_receipts').splice(receiptIdx, 1);
    assert.equal(
      (await app.request(disposableArchive.downloadUrl, { method: 'HEAD', headers: { Authorization: mcpHeaders.Authorization } })).status,
      200,
    );
    assert.equal(
      (await app.request(disposableArchive.downloadUrl, { headers: { Authorization: mcpHeaders.Authorization } })).status,
      302,
    );
    assert.equal(
      (await app.request(disposableArchive.downloadUrl, { method: 'HEAD', headers: { Authorization: otherOAuthHeaders.Authorization } })).status,
      404,
    );
    assert.equal(
      (await app.request(disposableArchive.downloadUrl, { headers: { Authorization: otherOAuthHeaders.Authorization } })).status,
      404,
    );

    const owner = { ...agent, role: 'owner' as const, authMethod: 'session_cookie' as const };
    const pat = await createPat(authStore, owner, { name: 'Archive download', scopes: ['projects:read'] });
    const patHeaders = { Authorization: `Bearer ${pat.token}` };
    assert.equal((await app.request(archive.downloadUrl, { headers: patHeaders })).status, 302);

    const otherWorkspaceId = randomUUID();
    authStore.seedWorkspace({ userId: otherUserId, workspaceId: otherWorkspaceId, email: 'other@example.test' });
    const otherPat = await createPat(authStore, { ...owner, userId: otherUserId, workspaceId: otherWorkspaceId }, {
      name: 'Another workspace download', scopes: ['projects:read'],
    });
    assert.equal((await app.request(archive.downloadUrl, {
      headers: { Authorization: `Bearer ${otherPat.token}` },
    })).status, 404);

    const uploadUrl = `${config.APP_PUBLIC_ORIGIN}/motion-api/project-archives/import?requestId=archive-upload-e2e`;
    const uploadOptions = {
      method: 'POST', body: new Uint8Array(zip),
      headers: { Authorization: mcpHeaders.Authorization, 'Content-Type': 'application/zip' },
    };
    assert.equal((await app.request(uploadUrl, { ...uploadOptions, headers: patHeaders })).status, 403);
    const uploaded = await app.request(uploadUrl, uploadOptions);
    assert.equal(uploaded.status, 201);
    const imported = (await uploaded.json()) as { imported: Array<{ projectId: string }> };
    assert.equal(imported.imported.length, 1);
    assert.notEqual(imported.imported[0].projectId, projectB);
    const uploadRetry = await app.request(uploadUrl, uploadOptions);
    assert.equal(uploadRetry.status, 200);
    assert.deepEqual((await uploadRetry.json() as typeof imported).imported, imported.imported);
    const otherImportReplay = await app.request(uploadUrl, {
      ...uploadOptions,
      headers: { Authorization: otherOAuthHeaders.Authorization, 'Content-Type': 'application/zip' },
    });
    assert.equal(otherImportReplay.status, 404);

    // Overlapping ZIP upload retries with the same requestId must claim the receipt atomically and never create duplicate projects.
    const projectsBeforeRace = pgClient.rows('projects').length;
    const raceUploadUrl = `${config.APP_PUBLIC_ORIGIN}/motion-api/project-archives/import?requestId=archive-upload-race`;
    const originalCreateProject = workspace.createProject.bind(workspace);
    let releaseCreateProject!: () => void;
    let markCreateProjectEntered!: () => void;
    const createProjectEntered = new Promise<void>((resolve) => {
      markCreateProjectEntered = resolve;
    });
    const createProjectGate = new Promise<void>((resolve) => {
      releaseCreateProject = resolve;
    });
    let intercepted = false;
    workspace.createProject = (async (...args: Parameters<typeof workspace.createProject>) => {
      if (!intercepted) {
        intercepted = true;
        markCreateProjectEntered();
        await createProjectGate;
      }
      return originalCreateProject(...args);
    }) as typeof workspace.createProject;
    try {
      const firstUploadPromise = app.request(raceUploadUrl, uploadOptions);
      await createProjectEntered;
      const overlappingRetry = await app.request(raceUploadUrl, uploadOptions);
      assert.equal(overlappingRetry.status, 409);
      const conflictBody = (await overlappingRetry.json()) as { code?: string };
      assert.equal(conflictBody.code, 'REQUEST_ID_CONFLICT');
      releaseCreateProject();
      const firstUploadRes = await firstUploadPromise;
      assert.equal(firstUploadRes.status, 201);
      const firstImported = (await firstUploadRes.json()) as { imported: Array<{ projectId: string }>; replayed: boolean };
      assert.equal(firstImported.replayed, false);
      assert.equal(firstImported.imported.length, 1);
      assert.equal(pgClient.rows('projects').length, projectsBeforeRace + 1);
      const settledRetry = await app.request(raceUploadUrl, uploadOptions);
      assert.equal(settledRetry.status, 200);
      const settledBody = (await settledRetry.json()) as { imported: Array<{ projectId: string }>; replayed: boolean };
      assert.equal(settledBody.replayed, true);
      assert.deepEqual(settledBody.imported, firstImported.imported);
    } finally {
      workspace.createProject = originalCreateProject;
    }

    // A stale pending import receipt (e.g. left behind after a worker crash/OOM) can be reclaimed on retry with the same requestId.
    const completedRaceReceipt = pgClient
      .rows('idempotency_receipts')
      .find((row) => row.scope === 'archive:import' && row.request_id === 'archive-upload-race')!;
    const staleTimestamp = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    pgClient.seed('idempotency_receipts', {
      workspace_id: workspaceId,
      scope: 'archive:import',
      request_id: 'archive-upload-stale',
      input_hash: completedRaceReceipt.input_hash,
      state: 'pending',
      resource_id: null,
      response_payload: null,
      created_at: staleTimestamp,
      updated_at: staleTimestamp,
      expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    });
    const projectsBeforeStale = pgClient.rows('projects').length;
    const staleUploadUrl = `${config.APP_PUBLIC_ORIGIN}/motion-api/project-archives/import?requestId=archive-upload-stale`;
    const reclaimedRes = await app.request(staleUploadUrl, uploadOptions);
    assert.equal(reclaimedRes.status, 201);
    const reclaimedBody = (await reclaimedRes.json()) as { imported: Array<{ projectId: string }>; replayed: boolean };
    assert.equal(reclaimedBody.replayed, false);
    assert.equal(reclaimedBody.imported.length, 1);
    assert.equal(pgClient.rows('projects').length, projectsBeforeStale + 1);
    const reclaimedRetry = await app.request(staleUploadUrl, uploadOptions);
    assert.equal(reclaimedRetry.status, 200);
    const reclaimedRetryBody = (await reclaimedRetry.json()) as { imported: Array<{ projectId: string }>; replayed: boolean };
    assert.equal(reclaimedRetryBody.replayed, true);
    assert.deepEqual(reclaimedRetryBody.imported, reclaimedBody.imported);

    // An active slow import exceeding the lease duration refreshes its lease via heartbeat so
    // an overlapping retry with the same requestId still gets 409 REQUEST_ID_CONFLICT instead of duplicating projects.
    const shortLeaseArchive = new ProjectArchiveService({
      db: drizzle({ client: pgClient as never, schema }) as unknown as Database,
      storage: fixture.storage,
      workspace,
      files: fixture.services.files,
      publicOrigin: config.APP_PUBLIC_ORIGIN,
      pendingImportLeaseMs: 80,
      pendingImportHeartbeatMs: 20,
    });
    const projectsBeforeSlow = pgClient.rows('projects').length;
    const origCreateForSlow = workspace.createProject.bind(workspace);
    let releaseSlowCreate!: () => void;
    let markSlowEntered!: () => void;
    const slowEntered = new Promise<void>((resolve) => {
      markSlowEntered = resolve;
    });
    const slowGate = new Promise<void>((resolve) => {
      releaseSlowCreate = resolve;
    });
    let slowIntercepted = false;
    workspace.createProject = (async (...args: Parameters<typeof workspace.createProject>) => {
      if (!slowIntercepted) {
        slowIntercepted = true;
        markSlowEntered();
        await slowGate;
      }
      return origCreateForSlow(...args);
    }) as typeof workspace.createProject;
    try {
      const slowRequestId = 'archive-upload-lease-refresh';
      const slowImportPromise = shortLeaseArchive.importProjects(agent, {
        requestId: slowRequestId,
        zipBytes: zip,
      });
      await slowEntered;
      const initialReceipt = pgClient
        .rows('idempotency_receipts')
        .find((row) => row.scope === 'archive:import' && row.request_id === slowRequestId)!;
      const initialUpdatedMs =
        initialReceipt.updated_at instanceof Date
          ? initialReceipt.updated_at.getTime()
          : Date.parse(String(initialReceipt.updated_at));
      // Wait longer than the 80ms lease so the 20ms heartbeat must refresh updated_at to prevent reclaim.
      await new Promise((resolve) => setTimeout(resolve, 140));
      const refreshedReceipt = pgClient
        .rows('idempotency_receipts')
        .find((row) => row.scope === 'archive:import' && row.request_id === slowRequestId)!;
      const refreshedUpdatedMs =
        refreshedReceipt.updated_at instanceof Date
          ? refreshedReceipt.updated_at.getTime()
          : Date.parse(String(refreshedReceipt.updated_at));
      assert.ok(refreshedUpdatedMs > initialUpdatedMs, 'heartbeat must refresh pending receipt updated_at');

      await assert.rejects(
        shortLeaseArchive.importProjects(agent, { requestId: slowRequestId, zipBytes: zip }),
        (err: unknown) => err instanceof CloudError && err.code === 'REQUEST_ID_CONFLICT' && err.status === 409,
      );

      releaseSlowCreate();
      const slowResult = await slowImportPromise;
      assert.equal(slowResult.replayed, false);
      assert.equal(slowResult.imported.length, 1);
      assert.equal(pgClient.rows('projects').length, projectsBeforeSlow + 1);

      const slowReplay = await shortLeaseArchive.importProjects(agent, {
        requestId: slowRequestId,
        zipBytes: zip,
      });
      assert.equal(slowReplay.replayed, true);
      assert.deepEqual(slowReplay.imported, slowResult.imported);
    } finally {
      workspace.createProject = origCreateForSlow;
    }

    // 2. Accessing another user's project returns PROJECT_NOT_FOUND with environment diagnostics
    const readOther = await callTool(4, 'openmotion_get_project', { projectId: otherUserProject });
    assert.equal(readOther.result?.isError, true);
    const errObj = readOther.result?.structuredContent?.error as {
      code?: string;
      details?: { serverOrigin?: string; installGuideUrl?: string; connectPageUrl?: string; hint?: string };
    };
    assert.equal(errObj?.code, 'PROJECT_NOT_FOUND');
    assert.equal(errObj?.details?.serverOrigin, 'https://motion.example.test');
    assert.equal(errObj?.details?.installGuideUrl, 'https://motion.example.test/install.md');
    assert.equal(errObj?.details?.connectPageUrl, 'https://motion.example.test/mcp-setup');
    assert.match(errObj?.details?.hint ?? '', /motion\.example\.test\/mcp-setup/);
    assert.doesNotMatch(errObj?.details?.hint ?? '', /\/install\.md/);

    const prepOther = await callTool(5, 'openmotion_import_assets', {
      action: 'prepare_upload',
      projectId: otherUserProject,
      requestId: 'req_prep_other_1',
      files: [{ itemId: 'file-1', filename: 'hero.png', bytes: 1024, mimeType: 'image/png' }],
    });
    assert.equal(prepOther.result?.isError, true);
    assert.match(JSON.stringify(prepOther.result), /PROJECT_NOT_FOUND/);

    // 3. Media jobs on own projects are visible (with remoteTerminal); another user's jobs remain hidden
    const jobAId = randomUUID();
    const jobASavePendingId = randomUUID();
    const jobOtherId = randomUUID();
    const nowIso = new Date().toISOString();
    pgClient.seed('jobs', {
      id: jobAId,
      workspace_id: workspaceId,
      project_id: projectA,
      kind: 'media_generate',
      state: 'failed',
      stage: 'failed',
      remote_id: 'upstream-remote-a',
      remote_terminal: false,
      save_pending: false,
      request_id: 'req_job_a',
      idempotency_key: 'req_job_a',
      input_payload: { modality: 'image', mode: 'text-to-image', modelId: 'mock', prompt: 'Owner prompt A' },
      created_at: nowIso,
      updated_at: nowIso,
    });
    pgClient.seed('jobs', {
      id: jobASavePendingId,
      workspace_id: workspaceId,
      project_id: projectA,
      kind: 'media_generate',
      state: 'failed',
      stage: 'failed',
      remote_id: 'upstream-remote-a-save',
      remote_terminal: true,
      save_pending: true,
      request_id: 'req_job_a_save',
      idempotency_key: 'req_job_a_save',
      input_payload: { modality: 'image', mode: 'text-to-image', modelId: 'mock', prompt: 'Owner save A' },
      created_at: nowIso,
      updated_at: nowIso,
    });
    pgClient.seed('jobs', {
      id: jobOtherId,
      workspace_id: workspaceId,
      project_id: otherUserProject,
      kind: 'media_generate',
      state: 'failed',
      stage: 'failed',
      remote_id: 'upstream-remote-other',
      remote_terminal: false,
      save_pending: false,
      request_id: 'req_job_other',
      idempotency_key: 'req_job_other',
      input_payload: { modality: 'image', mode: 'text-to-image', modelId: 'mock', prompt: 'Secret prompt Other' },
      created_at: nowIso,
      updated_at: nowIso,
    });

    const listAllRes = await callTool(6, 'openmotion_assets_use', { action: 'jobs' });
    assert.equal(listAllRes.result?.isError, undefined, JSON.stringify(listAllRes.result));
    const listedAll = (listAllRes.result?.structuredContent?.jobs ?? []) as Array<{ id: string; projectId: string; remoteTerminal?: boolean }>;
    assert.equal(listedAll.length, 2);
    assert.ok(listedAll.every((j) => j.projectId === projectA));
    assert.equal(listedAll.find((j) => j.id === jobAId)?.remoteTerminal, false);
    assert.equal(listedAll.find((j) => j.id === jobASavePendingId)?.remoteTerminal, true);
    assert.doesNotMatch(JSON.stringify(listAllRes.result), /Secret prompt Other/);

    const restListAll = await app.request('/motion-api/models/jobs', {
      headers: { Authorization: `Bearer ${rawAccessToken}` },
    });
    assert.equal(restListAll.status, 200);
    const restListAllBody = (await restListAll.json()) as { jobs: Array<{ id: string; projectId: string; remoteTerminal?: boolean }> };
    assert.equal(restListAllBody.jobs.length, 2);
    assert.ok(restListAllBody.jobs.every((j) => j.projectId === projectA));
    assert.equal(restListAllBody.jobs.find((j) => j.id === jobAId)?.remoteTerminal, false);
    assert.equal(restListAllBody.jobs.find((j) => j.id === jobASavePendingId)?.remoteTerminal, true);

    // 3b. listJobs with non-UUID projectId must return empty (never fall back to workspace-wide list)
    const restListBadId = await app.request('/motion-api/models/jobs?projectId=not-a-uuid', {
      headers: { Authorization: `Bearer ${rawAccessToken}` },
    });
    assert.equal(restListBadId.status, 200);
    assert.equal(((await restListBadId.json()) as { jobs: unknown[] }).jobs.length, 0);

    const restListOther = await app.request(`/motion-api/models/jobs?projectId=${otherUserProject}`, {
      headers: { Authorization: `Bearer ${rawAccessToken}` },
    });
    assert.equal(restListOther.status, 404);

    const resumeOwn = await callTool(7, 'openmotion_media_use', {
      action: 'resume',
      jobId: jobAId,
      requestId: 'req_resume_a_1',
    });
    assert.equal(resumeOwn.result?.isError, undefined);

    const resumeOther = await callTool(8, 'openmotion_media_use', {
      action: 'resume',
      jobId: jobOtherId,
      requestId: 'req_resume_other_1',
    });
    assert.equal(resumeOther.result?.isError, true);
    assert.match(JSON.stringify(resumeOther.result), /PROJECT_NOT_FOUND/);
  });
});

describe('Cloud API Entrypoint — OAuth Agent Project Visibility', () => {
  it('shows an OAuth agent all projects owned by its user while hiding other users projects across catalog, REST and MCP', async () => {
    const fixture = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const { app, config, pgClient, authStore } = fixture;
    const userId = config.DEV_USER_ID;
    const otherUserId = randomUUID();
    const workspaceId = config.DEV_WORKSPACE_ID;
    const clientId = 'oauth-client-visibility';
    authStore.seedWorkspace({ userId, workspaceId, email: 'owner@example.test', displayName: 'Owner' });
    const rawAccessToken = `om_oat_${'v'.repeat(40)}`;
    await authStore.createOAuthToken({
      clientId,
      userId,
      workspaceId,
      accessTokenHash: createHash('sha256').update(rawAccessToken).digest('hex'),
      refreshTokenHash: null,
      scope: DEFAULT_PAT_SCOPES.join(' '),
      resource: `${config.APP_PUBLIC_ORIGIN}/mcp`,
      accessExpiresAt: new Date(Date.now() + 3600_000),
      refreshExpiresAt: null,
    });

    const createProj = async (title: string): Promise<string> => {
      const res = await app.request('/motion-api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      assert.equal(res.status, 201);
      return ((await res.json()) as { projectId: string }).projectId;
    };
    const projectA = await createProj('Owner Web Project A');
    const projectB = await createProj('Owner Web Project B');
    const otherUserProject = await createProj('Other User Project C');
    const otherRow = pgClient.rows('projects').find(row => row.id === otherUserProject)!;
    otherRow.owner_user_id = otherUserId;
    const sessionA = pgClient.rows('projects').find(row => row.id === projectA)!.session_id as string;
    const otherSession = otherRow.session_id as string;

    const workspace = fixture.services.workspace;
    const agent: AuthContext = {
      authMode: 'oidc', authMethod: 'oauth_bearer', role: 'editor', scopes: DEFAULT_PAT_SCOPES,
      clientId, userId, workspaceId,
    };

    const agentCatalog = await workspace.getCatalog(agent);
    assert.deepEqual(new Set(agentCatalog.projects.map(p => p.id)), new Set([projectA, projectB]));
    assert.equal((await workspace.getSession(agent, sessionA)).artifacts[0]?.projectId, projectA);
    await assert.rejects(workspace.getSession(agent, otherSession), { code: 'SESSION_NOT_FOUND' });
    await assert.rejects(workspace.renameSession(agent, otherSession, 'Renamed'), { code: 'SESSION_NOT_FOUND' });
    await assert.rejects(workspace.appendMessage(agent, otherSession, { content: 'hello' }), { code: 'SESSION_NOT_FOUND' });
    await assert.rejects(workspace.openSession(agent, otherSession), { code: 'SESSION_NOT_FOUND' });

    const restList = await app.request('/motion-api/projects', {
      headers: { Authorization: `Bearer ${rawAccessToken}` },
    });
    assert.equal(restList.status, 200);
    assert.deepEqual(
      new Set(((await restList.json()) as { projects: Array<{ id: string }> }).projects.map(p => p.id)),
      new Set([projectA, projectB]),
    );

    const mcpHeaders = {
      Authorization: `Bearer ${rawAccessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    const initRes = await app.request('/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'visibility-test', version: '1.0.0' } },
      }),
    });
    assert.equal(initRes.status, 200);
    const mcpSessionId = initRes.headers.get('mcp-session-id');
    assert.ok(mcpSessionId);
    const listRes = await app.request('/mcp', {
      method: 'POST',
      headers: { ...mcpHeaders, 'Mcp-Session-Id': mcpSessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'openmotion_get_project', arguments: {} },
      }),
    });
    assert.equal(listRes.status, 200);
    const listed = ((await listRes.json()) as {
      result?: { structuredContent?: { total?: number; activeId?: string; projects?: Array<{ id: string }> } };
    }).result?.structuredContent;
    assert.equal(listed?.total, 2);
    assert.deepEqual(new Set(listed?.projects?.map(p => p.id)), new Set([projectA, projectB]));

    // A session the agent creates has no project yet and stays usable by ID.
    const agentSession = await workspace.createSession(agent, { title: 'Agent session' });
    assert.equal((await workspace.getSession(agent, agentSession.id)).id, agentSession.id);
    const agentProject = await workspace.createProject(agent, { sessionId: agentSession.id, title: 'Agent project' });
    assert.deepEqual(
      (await workspace.getSession(agent, agentSession.id)).artifacts.map(a => a.projectId),
      [agentProject.projectId],
    );
  });
});

describe('Cloud API Entrypoint — OpenDesign Console URL', () => {
  it('serves the configured OpenDesign console URL from /motion-api/account/summary', async () => {
    const readConsoleUrl = async (overrides: Record<string, string>) => {
      const { app } = createApiFixture({ config: { AUTH_MODE: 'dev', ...overrides } });
      const res = await app.request('/motion-api/account/summary');
      assert.equal(res.status, 200);
      return ((await res.json()) as { consoleUrl: string }).consoleUrl;
    };
    assert.equal(await readConsoleUrl({}), 'https://open-design.ai/cloud');
    assert.equal(
      await readConsoleUrl({ OPENDESIGN_CONSOLE_URL: 'https://console.example.test/cloud' }),
      'https://console.example.test/cloud',
    );
  });

  it('serializes remoteTerminal on media jobs so terminal failures are distinguishable from resumable jobs', async () => {
    const { app, config, pgClient } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const workspaceId = config.DEV_WORKSPACE_ID;
    const nowIso = new Date().toISOString();
    const terminalJobId = randomUUID();
    const resumableJobId = randomUUID();

    pgClient.seed('jobs', {
      id: terminalJobId,
      workspace_id: workspaceId,
      project_id: null,
      kind: 'media_generate',
      state: 'failed',
      stage: 'failed',
      remote_id: 'mit_terminal_balance',
      remote_terminal: true,
      save_pending: false,
      error_code: 'insufficient_balance',
      error_message: 'Your OpenDesign balance is too low for this request. Top up in OpenDesign Console, then try again.',
      result_json: { error: { code: 'insufficient_balance', outcomeUnknown: false } },
      request_id: 'req_terminal_1',
      idempotency_key: 'req_terminal_1',
      input_payload: { modality: 'image', mode: 'text-to-image', modelId: 'seedream-5.5', prompt: 'Amber glass bottle' },
      created_at: nowIso,
      updated_at: nowIso,
    });
    pgClient.seed('jobs', {
      id: resumableJobId,
      workspace_id: workspaceId,
      project_id: null,
      kind: 'media_generate',
      state: 'failed',
      stage: 'failed',
      remote_id: 'mit_unknown_timeout',
      remote_terminal: false,
      save_pending: false,
      failure_stage: 'generate',
      error_code: 'request_state_unknown',
      error_message: 'OpenDesign could not confirm whether this request ran, so it was not resubmitted. Inspect the original task before retrying.',
      result_json: { error: { code: 'request_state_unknown', outcomeUnknown: true } },
      request_id: 'req_resumable_1',
      idempotency_key: 'req_resumable_1',
      input_payload: { modality: 'image', mode: 'text-to-image', modelId: 'seedream-5.5', prompt: 'Amber glass bottle' },
      created_at: nowIso,
      updated_at: nowIso,
    });

    const terminalRes = await app.request(`/motion-api/models/jobs/${terminalJobId}`);
    assert.equal(terminalRes.status, 200);
    const terminalBody = (await terminalRes.json()) as { job: { remoteTerminal?: boolean; errorCode?: string } };
    assert.equal(terminalBody.job.remoteTerminal, true);
    assert.equal(terminalBody.job.errorCode, 'insufficient_balance');

    const resumableRes = await app.request(`/motion-api/models/jobs/${resumableJobId}`);
    assert.equal(resumableRes.status, 200);
    const resumableBody = (await resumableRes.json()) as {
      job: { remoteTerminal?: boolean; errorCode?: string; failureStage?: string };
    };
    assert.equal(resumableBody.job.remoteTerminal, false);
    assert.equal(resumableBody.job.errorCode, 'request_state_unknown');
    assert.equal(resumableBody.job.failureStage, 'generate');

    const phase1ListRes = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'openmotion_assets_use', arguments: { action: 'jobs' } }),
    });
    assert.equal(phase1ListRes.status, 200);
    const phase1Jobs = ((await phase1ListRes.json()) as { jobs: Array<{ id: string; remoteTerminal?: boolean }> }).jobs;
    assert.equal(phase1Jobs.find((j) => j.id === terminalJobId)?.remoteTerminal, true);
    assert.equal(phase1Jobs.find((j) => j.id === resumableJobId)?.remoteTerminal, false);

    const resumeTerminalRes = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'resume', jobId: terminalJobId, requestId: `resume-${terminalJobId}` },
      }),
    });
    assert.equal(resumeTerminalRes.status, 409);

    const resumeActiveRes = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'resume', jobId: resumableJobId, requestId: `resume-${resumableJobId}` },
      }),
    });
    assert.equal(resumeActiveRes.status, 200);
    const resumed = (await resumeActiveRes.json()) as { job: { state: string; failureStage?: string } };
    assert.equal(resumed.job.state, 'queued');
    assert.equal(resumed.job.failureStage, undefined);

    const statusAfterResume = await app.request(`/motion-api/models/jobs/${resumableJobId}`);
    assert.equal(statusAfterResume.status, 200);
    const resumedStatus = (await statusAfterResume.json()) as { job: { state: string; failureStage?: string } };
    assert.equal(resumedStatus.job.state, 'queued');
    assert.equal(resumedStatus.job.failureStage, undefined);
  });

  it('imports a library PNG via openmotion_assets_use(action=import_to_project) after Undo without version collision', async () => {
    const { app, config, pgClient, storage } = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const workspaceId = config.DEV_WORKSPACE_ID;
    const nowIso = new Date().toISOString();

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    const pngSha = createHash('sha256').update(pngBytes).digest('hex');
    const s3Key = `workspaces/${workspaceId}/blobs/${pngSha}`;
    await storage.putObject(s3Key, pngBytes, 'image/png');

    const assetId = randomUUID();
    const versionId = randomUUID();
    pgClient.seed('workspace_blobs', {
      workspace_id: workspaceId,
      sha256: pngSha,
      size_bytes: pngBytes.length,
      mime_type: 'image/png',
      s3_key: s3Key,
      metadata: { modality: 'image', width: 1, height: 1, mimeType: 'image/png' },
      ref_count: 1,
      zero_ref_since: null,
      gc_state: 'active',
      created_at: nowIso,
    });
    pgClient.seed('assets', {
      id: assetId,
      workspace_id: workspaceId,
      name: 'openmotion-s06-qa.png',
      modality: 'image',
      current_version_id: versionId,
      trashed: false,
      trashed_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });
    pgClient.seed('asset_versions', {
      id: versionId,
      workspace_id: workspaceId,
      asset_id: assetId,
      source: 'upload',
      filename: 'openmotion-s06-qa.png',
      display_name: null,
      sha256: pngSha,
      size_bytes: pngBytes.length,
      mime_type: 'image/png',
      width: 1,
      height: 1,
      duration_sec: null,
      prompt: null,
      model: null,
      parameters: null,
      references: [],
      parent_version_id: null,
      job_id: null,
      request_id: null,
      request_hash: null,
      provider_result: null,
      created_at: nowIso,
    });

    // 1. Create a project, make an edit, then Undo (rewinding current_version_number from 2 -> 1).
    const createRes = await app.request('/motion-api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'QA Rerun 90', requestId: randomUUID() }),
    });
    assert.equal(createRes.status, 201);
    const projectId = ((await createRes.json()) as { projectId: string }).projectId;

    const readRes = await app.request(`/api/projects/${projectId}/files/index.html`);
    assert.equal(readRes.status, 200);
    const html = await readRes.text();
    const etag = readRes.headers.get('etag');

    const editRes = await app.request(`/api/projects/${projectId}/files/index.html`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...(etag ? { 'If-Match': etag } : {}) },
      body: JSON.stringify({ content: `${html}\n<!-- right-trim edit -->\n`, requestId: randomUUID() }),
    });
    assert.equal(editRes.status, 200);

    const undoRes = await app.request(`/api/projects/${projectId}/history/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(undoRes.status, 200);
    const undoBody = (await undoRes.json()) as { versionNumber: number; seq: number; canRedo: boolean };
    assert.equal(undoBody.versionNumber, 1);
    assert.equal(undoBody.canRedo, true);

    // 2. Import the library PNG version via POST /motion-api/phase1/call (exact Studio path).
    const importRes = await app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: {
          action: 'import_to_project',
          projectId,
          requestId: randomUUID(),
          assetId,
          versionId,
        },
      }),
    });
    assert.equal(importRes.status, 200);
    const imported = (await importRes.json()) as {
      projectId: string;
      status: string;
      items: Array<{ itemId: string; status: string; path?: string; assetId?: string; versionId?: string; zeroCopy?: boolean }>;
    };
    const expectedPath = `assets/imported/${assetId}.png`;
    assert.equal(imported.projectId, projectId);
    assert.equal(imported.status, 'completed');
    assert.equal(imported.items.length, 1);
    assert.equal(imported.items[0].itemId, `library-${assetId}-${versionId}`);
    assert.equal(imported.items[0].status, 'imported');
    assert.equal(imported.items[0].path, expectedPath);
    assert.equal(imported.items[0].zeroCopy, true);

    // 3. Verify the editor project listing includes the imported PNG and advanced past the undone version.
    const listingRes = await app.request(`/api/projects/${projectId}?view=editor`);
    assert.equal(listingRes.status, 200);
    const listing = (await listingRes.json()) as { files: string[]; versionNumber: number; historySeq: number };
    assert.ok(listing.files.includes(expectedPath), `expected ${expectedPath} in ${JSON.stringify(listing.files)}`);
    assert.equal(listing.versionNumber, 3);
    assert.equal(listing.historySeq, 3);

    // 4. Verify Undo removes the imported asset cleanly and Redo brings it back.
    const undoImportRes = await app.request(`/api/projects/${projectId}/history/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(undoImportRes.status, 200);
    const afterUndoListing = (await (await app.request(`/api/projects/${projectId}?view=editor`)).json()) as {
      files: string[];
    };
    assert.ok(!afterUndoListing.files.includes(expectedPath));

    const redoImportRes = await app.request(`/api/projects/${projectId}/history/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ direction: 'redo' }),
    });
    assert.equal(redoImportRes.status, 200);
    const afterRedoListing = (await (await app.request(`/api/projects/${projectId}?view=editor`)).json()) as {
      files: string[];
    };
    assert.ok(afterRedoListing.files.includes(expectedPath));
  });
});

describe('Cloud game publication', () => {
  const sharedHtml = (source: string) => injectWebFallbackSdkHtml(source, { gameId: 'arcade' }).toString();
  async function setup(t: import('node:test').TestContext, preview?: string, shelf = false, wechatCiRunner?: CreateApiAppDeps['wechatCiRunner']) {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'game-publication-test-'));
    t.after(() => rm(dataDir, { recursive: true, force: true }));
    if (!shelf) setGameShelfForTesting(null);
    t.after(() => setGameShelfForTesting(undefined));
    const origin = 'http://127.0.0.1:4173';
    // The cloud bridge in these tests is loaded without the database, so it keeps games in the data directory.
    const fixture = createApiFixture({ deps: { wechatCiRunner, gameRecords: diskGameRecords(dataDir) }, config: {
      WECHAT_CREDENTIAL_ENCRYPTION_KEY: 'test-wechat-credentials'.repeat(2), WECHAT_EGRESS_IP: '192.0.2.20',
      APP_DATA_DIR: dataDir, AUTH_MODE: 'oidc', APP_PUBLIC_ORIGIN: origin, APP_GAME_PREVIEW_ORIGIN: preview,
    } });
    const actor = { workspaceId: randomUUID(), userId: randomUUID() };
    const session = async (user: typeof actor) => {
      fixture.authStore.seedWorkspace({ ...user, email: user.userId + '@example.test' });
      const row = await createBrowserSession(fixture.authStore, user);
      return { Cookie: 'om_session=' + row.token, Origin: origin, 'Content-Type': 'application/json' };
    };
    const headers = await session(actor);
    const root = path.join(cloudDataDir(dataDir, actor), 'games', 'arcade');
    await mkdir(root, { recursive: true });
    const key = createHash('sha256').update('create-arcade').digest('hex');
    const game = { id: 'arcade', title: 'Arcade', source: 'mine',
      ...(shelf ? { shelfProjectId: 'project-1', shelfRevision: '1', shelfRemixReceiptKey: key } : {}) };
    await writeFile(path.join(root, 'game.json'), JSON.stringify(game));
    if (shelf) await writeFile(path.join(root, '..', `.remix-${key}.json`), JSON.stringify({
      fingerprint: key, gameId: game.id, shelfRequestId: 'create-arcade', result: { game },
    }));
    const request = (url: string, init?: RequestInit) => fixture.app.request(new URL(url, origin).href, init);
    const publication = '/motion-api/web-publish/game/arcade';
    const publish = (deployMode = 'publish') => request(publication, { headers, method: 'POST', body: JSON.stringify({ deployMode }) });
    return { ...fixture, request, actor, root, headers, publish, publication, session, origin };
  }

  it('keeps local dev Studio publication usable while requiring approval for MCP and explicit bearer calls', async t => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'dev-game-publication-test-'));
    t.after(() => rm(dataDir, { recursive: true, force: true }));
    setGameShelfForTesting(null);
    t.after(() => setGameShelfForTesting(undefined));
    const origin = 'http://127.0.0.1:4173';
    const f = createApiFixture({ config: { APP_DATA_DIR: dataDir, AUTH_MODE: 'dev', APP_PUBLIC_ORIGIN: origin } });
    const actor = { workspaceId: f.config.DEV_WORKSPACE_ID, userId: f.config.DEV_USER_ID };
    const root = path.join(cloudDataDir(dataDir, actor), 'games', 'arcade');
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, 'game.json'), JSON.stringify({ id: 'arcade', title: 'Arcade', source: 'mine' }));
    await writeFile(path.join(root, 'index.html'), '<html><body>Local development fixture</body></html>');
    const publication = origin + '/motion-api/web-publish/game/arcade';
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    const manual = await f.app.request(publication, { method: 'POST', headers, body: '{}' });
    assert.equal(manual.status, 200, await manual.clone().text());
    assert.equal((await manual.json()).publication.status, 'published');
    assert.equal((await f.app.request(publication, { method: 'DELETE', headers })).status, 200);
    const explicit = await f.app.request(publication, {
      method: 'POST', headers: { ...headers, Authorization: 'Bearer ' + f.config.DEV_PAT },
      body: JSON.stringify({ deployMode: 'resume' }),
    });
    assert.equal(explicit.status, 409);
    const mcp = (approvalId?: string) => f.app.request(origin + '/motion-api/phase1/call', {
      method: 'POST', headers, body: JSON.stringify({
        name: 'openmotion_assets_use', arguments: { action: 'web_publish',
          webPublish: { targetKind: 'game', targetId: 'arcade', command: 'publish', deployMode: 'resume', approvalId },
        },
      }),
    });
    const requested = await mcp();
    assert.equal(requested.status, 409);
    const pending = await requested.json();
    assert.equal(pending.code, 'PUBLISH_APPROVAL_REQUIRED');
    assert.equal((await f.app.request(pending.approvalUrl, { headers: { Authorization: 'Bearer ' + f.config.DEV_PAT } })).status, 401);
    const approved = await f.app.request(pending.approvalUrl, {
      method: 'POST', headers: { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'document', 'Sec-Fetch-User': '?1' },
      body: new URLSearchParams({ decision: 'approve' }),
    });
    assert.equal(approved.status, 200);
    const retried = await mcp(pending.approvalId);
    assert.equal(retried.status, 200);
    assert.equal((await retried.json()).publication.status, 'published');
  });

  it('requires owner approval for agent publication and binds stopping to the selected public link', async t => {
    const f = await setup(t);
    await writeFile(path.join(f.root, 'index.html'), '<html><body>Approval fixture</body></html>');
    const actor = { ...f.actor, role: 'owner' as const, authMode: 'oidc' as const, authMethod: 'session_cookie' as const, scopes: DEFAULT_PAT_SCOPES };
    const pat = await createPat(f.authStore, actor, { name: 'Publication approval test', scopes: ['mcp:tools', 'projects:read', 'projects:write'] });
    const agentHeaders = { Authorization: 'Bearer ' + pat.token, 'Content-Type': 'application/json' };
    const call = (command: string, approvalId?: string, requestHeaders = agentHeaders) => f.request('/motion-api/phase1/call', {
      method: 'POST', headers: requestHeaders, body: JSON.stringify({
        name: 'openmotion_assets_use', arguments: { action: 'web_publish', webPublish: {
          targetKind: 'game', targetId: 'arcade', command, approvalId,
        } },
      }),
    });
    const status = async () => (await f.request(f.publication, { headers: f.headers })).json();
    const confirm = (url: string, headers: Record<string, string> = f.headers) => f.request(url, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded',
        'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-User': '?1' },
      body: new URLSearchParams({ decision: 'approve' }),
    });
    const readWriteOnly = await createPat(f.authStore, actor, { name: 'No MCP access', scopes: ['projects:read', 'projects:write'] });
    assert.equal((await call('publish', undefined, { ...agentHeaders, Authorization: 'Bearer ' + readWriteOnly.token })).status, 403);
    const initial = await call('publish');
    assert.equal(initial.status, 409);
    const pending = await initial.json();
    assert.equal(pending.code, 'PUBLISH_APPROVAL_REQUIRED');
    assert.equal((await status()).active, null);
    const page = await f.request(pending.approvalUrl, { headers: f.headers });
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('referrer-policy'), 'strict-origin');
    const signedOut = await f.request(pending.approvalUrl);
    assert.equal(signedOut.status, 401);
    assert.match(await signedOut.text(), /Sign in to approve/);
    assert.match(signedOut.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    const oversized = await f.request(pending.approvalUrl, { method: 'POST', headers: f.headers, body: 'x'.repeat(2048) });
    assert.equal(oversized.status, 413);
    const peer = await f.session({ ...f.actor, userId: randomUUID() });
    assert.equal((await confirm(pending.approvalUrl, peer)).status, 404);
    assert.equal((await f.request(pending.approvalUrl, { headers: agentHeaders })).status, 401);
    for (const origin of ['https://other.example.test', 'null']) {
      assert.equal((await confirm(pending.approvalUrl, { ...f.headers, Origin: origin })).status, 403);
    }
    const missingOrigin = await confirm(pending.approvalUrl, { Cookie: f.headers.Cookie });
    assert.equal(missingOrigin.status, 403);
    assert.match(await missingOrigin.text(), /Approval unavailable/);
    const missingMetadata = await f.request(pending.approvalUrl, {
      method: 'POST', headers: { ...f.headers, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ decision: 'approve' }),
    });
    assert.equal(missingMetadata.status, 403);
    assert.match(await missingMetadata.text(), /Approval unavailable/);
    assert.equal((await call('publish', pending.approvalId)).status, 409);
    assert.equal((await confirm(pending.approvalUrl)).status, 200);
    await writeFile(path.join(f.root, 'index.html'), '<html><body>Updated fixture</body></html>');
    const staleContent = await call('publish', pending.approvalId);
    assert.equal(staleContent.status, 409);
    const currentContent = await staleContent.json();
    assert.equal(currentContent.code, 'PUBLISH_APPROVAL_REQUIRED');
    assert.notEqual(currentContent.approvalId, pending.approvalId);
    assert.equal((await status()).active, null);
    assert.equal((await confirm(currentContent.approvalUrl)).status, 200);
    assert.equal((await call('publish', currentContent.approvalId)).status, 200);
    assert.equal((await status()).active.status, 'published');
    assert.equal((await call('publish', currentContent.approvalId)).status, 409);

    const stop = await call('unpublish');
    assert.equal(stop.status, 409);
    const selected = await stop.json();
    assert.equal((await confirm(selected.approvalUrl)).status, 200);
    const rotated = await f.publish('new_link');
    assert.equal(rotated.status, 200);
    const current = (await rotated.json()).url;
    const stale = await call('unpublish', selected.approvalId);
    assert.equal(stale.status, 409);
    const replacement = await stale.json();
    assert.equal(replacement.code, 'PUBLISH_APPROVAL_REQUIRED');
    assert.notEqual(replacement.approvalId, selected.approvalId);
    assert.equal((await status()).active.url, current);
    assert.equal((await confirm(replacement.approvalUrl)).status, 200);
    assert.equal((await call('unpublish', replacement.approvalId)).status, 200);
    assert.equal((await status()).active.status, 'stopped');

    const rest = (deployMode: string, approvalId?: string) => f.request(f.publication, {
      method: 'POST', headers: agentHeaders, body: JSON.stringify({ deployMode, approvalId }),
    });
    const resume = await rest('resume');
    assert.equal(resume.status, 409);
    const reopen = await resume.json();
    assert.equal((await confirm(reopen.approvalUrl)).status, 200);
    assert.equal((await rest('resume', reopen.approvalId)).status, 200);
    assert.equal((await status()).active.url, current);
    const rotation = await (await rest('new_link')).json();
    assert.equal(rotation.code, 'PUBLISH_APPROVAL_REQUIRED');
    assert.equal((await confirm(rotation.approvalUrl)).status, 200);
    await writeFile(path.join(f.root, 'index.html'), '<html><body>Another revision</body></html>');
    const staleRotation = await rest('new_link', rotation.approvalId);
    assert.equal(staleRotation.status, 409);
    const replacementRotation = await staleRotation.json();
    assert.equal(replacementRotation.code, 'PUBLISH_APPROVAL_REQUIRED');
    assert.equal((await status()).active.url, current);
    assert.equal((await confirm(replacementRotation.approvalUrl)).status, 200);
    const rotatedAgain = await rest('new_link', replacementRotation.approvalId);
    assert.equal(rotatedAgain.status, 200);
    assert.notEqual((await rotatedAgain.json()).url, current);
    const restStop = (id?: string) => f.request(f.publication, {
      method: 'DELETE', headers: { ...agentHeaders, ...(id ? { 'X-Publish-Approval-Id': id } : {}) },
    });
    const restPending = await restStop();
    assert.equal(restPending.status, 409);
    const restApproval = await restPending.json();
    assert.equal((await confirm(restApproval.approvalUrl)).status, 200);
    assert.equal((await restStop(restApproval.approvalId)).status, 200);
    assert.equal((await status()).active.status, 'stopped');

    const staleResume = await (await rest('resume')).json();
    assert.equal(staleResume.code, 'PUBLISH_APPROVAL_REQUIRED');
    assert.equal((await confirm(staleResume.approvalUrl)).status, 200);
    const newer = await f.publish('new_link');
    assert.equal(newer.status, 200);
    const newerUrl = (await newer.json()).url;
    const staleResumeRetry = await rest('resume', staleResume.approvalId);
    assert.equal(staleResumeRetry.status, 409);
    assert.equal((await staleResumeRetry.json()).code, 'PUBLISH_APPROVAL_REQUIRED');
    assert.equal((await status()).active.url, newerUrl);
    assert.equal((await f.request(f.publication, { method: 'DELETE', headers: f.headers })).status, 200);

    const modern = async (extra: Record<string, unknown> = {}) => {
      const version = '2026-07-28', name = 'motion_assets_use';
      const response = await f.request('/mcp', {
        method: 'POST', headers: { ...agentHeaders, Accept: 'application/json, text/event-stream',
          'Mcp-Protocol-Version': version, 'Mcp-Method': 'tools/call', 'Mcp-Name': name },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
          name, arguments: { action: 'web_publish', webPublish: {
            targetKind: 'game', targetId: 'arcade', command: 'publish', deployMode: 'resume',
          } }, ...extra, _meta: {
            [PROTOCOL_VERSION_META_KEY]: version, [CLIENT_INFO_META_KEY]: { name: 'legacy-alias-test', version: '1' },
            [CLIENT_CAPABILITIES_META_KEY]: { elicitation: { url: {} } },
          },
        } }),
      });
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.ok(payload.result, JSON.stringify(payload));
      return payload.result;
    };
    const modernPending = await modern();
    assert.equal(modernPending.resultType, 'input_required', JSON.stringify(modernPending));
    const modernRetry = (action: string) => ({ requestState: modernPending.requestState,
      inputResponses: { publish_approval: { action } } });
    assert.equal((await modern(modernRetry('cancel'))).isError, true);
    assert.equal((await status()).active.status, 'stopped');
    assert.equal((await confirm(modernPending.inputRequests.publish_approval.params.url)).status, 200);
    const approvedAlias = await modern(modernRetry('accept'));
    assert.equal(approvedAlias.structuredContent.publication.status, 'published');

  });

  it('shares authenticated WeChat state between HTTP and MCP, isolates keys, and reconciles uncertain uploads', async t => {
    const appid = 'wx1234567890abcdef';
    const privateKey = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    let failure = '';
    let calls = 0;
    let started: (() => void) | undefined;
    let resume: (() => void) | undefined;
    const png = Buffer.from('89504e470d0a1a0a', 'hex');
    const f = await setup(t, 'https://game-preview.test', false, {
      async run(job) {
        calls++;
        assert.equal(job.openKey().toString(), privateKey);
        if (started) { started(); await new Promise<void>(resolve => { resume = resolve; }); }
        if (failure) throw new Error(failure);
        return job.kind === 'preview' ? { png } : {};
      },
    });
    const prefix = '/motion-api/publish/wechat';
    const query = (url: string, method = 'GET', fields?: object, headers: HeadersInit = f.headers) =>
      f.request(prefix + url, { method, headers, body: fields && JSON.stringify(fields) });
    const json = async (url: string, method = 'GET', fields?: object, status = 200) => {
      const response = await query(url, method, fields);
      const data = await response.text();
      assert.ok(!data.includes('PRIVATE KEY') && !data.includes(privateKey.split('\n')[1]), 'A response exposed key material');
      assert.equal(response.status, status, data);
      return JSON.parse(data);
    };
    const action = (name: string, fields: object = {}, status = 200) => json('/state/arcade/' + name, 'POST', fields, status);
    const state = () => json('/state/arcade');
    const save = () => json('/credentials', 'PUT', { appid, privateKey });
    assert.equal((await query('/credentials', 'GET', undefined, {})).status, 401);
    assert.equal((await query('/credentials', 'PUT', { appid, privateKey }, { ...f.headers, Origin: 'https://other.test' })).status, 403);
    await json('/credentials', 'PUT', { appid: 'invalid', privateKey }, 400);
    await json('/credentials', 'PUT', { appid, privateKey: 'invalid' }, 400);
    await json('/credentials', 'PUT', { appid, privateKey, workspaceId: randomUUID() }, 403);
    assert.equal((await state()).steps.length, 12);
    assert.equal((await state()).current, 'account');
    const key = await save();
    assert.deepEqual((await json('/credentials')).saved, [key]);
    const row = f.pgClient.rows('wechat_credentials')[0];
    assert.ok(row.encrypted_private_key && !JSON.stringify(row).includes('PRIVATE KEY'));
    const other = await f.session({ workspaceId: randomUUID(), userId: f.actor.userId });
    const peer = await f.session({ workspaceId: f.actor.workspaceId, userId: randomUUID() });
    for (const headers of [other, peer]) {
      assert.deepEqual(await (await query('/credentials', 'GET', undefined, headers)).json(), { saved: [] });
      assert.deepEqual(await (await query('/credentials/' + appid, 'GET', undefined, headers)).json(), { appid, hasKey: false, savedAt: null });
      assert.equal((await query('/state/arcade', 'GET', undefined, headers)).status, 404);
      assert.equal((await query('/credentials/' + appid, 'DELETE', undefined, headers)).status, 200);
    }
    assert.equal((await action('confirm', { step: 'account' })).current, 'appid');
    assert.equal((await action('appid', { appid })).current, 'ip');
    await action('confirm', { step: 'wrong' }, 400);
    await action('confirm', { step: 'review' }, 409);
    failure = 'signature mismatch ' + privateKey;
    await action('ip-check', {}, 502);
    assert.ok((await state()).keyRejected);
    assert.ok(f.pgClient.rows('wechat_publish_states')[0].key_rejected);
    await save();
    assert.equal((await state()).keyRejected, false);
    assert.equal(f.pgClient.rows('wechat_publish_states')[0].key_rejected, null);
    failure = '-10008 IP whitelist';
    assert.deepEqual((await action('ip-check')).result, { allowed: false, ip: '192.0.2.20' });
    failure = '';
    assert.equal((await action('ip-check')).current, 'port');
    const dir = path.join(f.root, 'wechat-minigame');
    await mkdir(dir);
    await writeFile(path.join(dir, 'game.js'), '// game');
    await writeFile(path.join(dir, 'game.json'), '{}');
    await writeFile(path.join(dir, 'port-report.json'), '{"smokeTest":"passed"}');
    assert.equal((await state()).current, 'preview');
    const preview = await action('preview');
    assert.equal(preview.current, 'upload');
    assert.deepEqual(Object.keys(preview.preview).sort(), ['createdAt', 'qrcodeUrl']);
    const qr = await f.request(preview.preview.qrcodeUrl, { headers: f.headers });
    assert.equal(qr.headers.get('Content-Type'), 'image/png');
    assert.equal(qr.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(Buffer.from(await qr.arrayBuffer()), png);
    for (const headers of [other, peer]) {
      assert.equal((await f.request(preview.preview.qrcodeUrl, { headers })).status, 404);
    }
    for (const apiPrefix of ['/motion-api', '/cloud-api']) {
      const pathname = `${apiPrefix}/publish/wechat/preview-image/arcade`;
      const positive = await f.request(pathname, { headers: f.headers });
      assert.equal(positive.status, 200, pathname);
      assert.deepEqual(Buffer.from(await positive.arrayBuffer()), png);
      for (const headers of [other, peer]) {
        assert.equal((await f.request(pathname, { headers })).status, 404, pathname);
      }
    }
    failure = 'ECONNRESET ' + privateKey;
    const pending = new Promise<void>(resolve => { started = resolve; });
    const first = action('upload', { version: '1.2.3', desc: 'First upload' });
    await pending;
    const before = calls;
    assert.equal((await state()).upload.state, 'unknown');
    assert.equal((await action('upload', {}, 409)).error.code, 'BUSY');
    started = undefined;
    resume!();
    assert.equal((await first).result.outcome, 'unknown');
    assert.equal((await action('upload', { version: '1.2.3' }, 409)).error.code, 'UPLOAD_UNCONFIRMED');
    assert.equal(calls, before);
    assert.equal((await action('confirm-upload', { present: true })).nextVersion, '1.2.4');
    for (const step of ['testers', 'category', 'review', 'filing', 'release']) await action('confirm', { step });
    failure = '';
    assert.equal((await action('upload')).current, 'testers');
    const actor: AuthContext = { ...f.actor, role: 'owner', authMode: 'oidc', authMethod: 'pat', scopes: DEFAULT_PAT_SCOPES };
    const pat = await createPat(f.authStore, actor, { name: 'WeChat status', scopes: ['mcp:tools', 'projects:read'] });
    const mcpHeaders: Record<string, string> = { Authorization: 'Bearer ' + pat.token, 'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream' };
    const rpc = (method: string, params: object) => f.request('/mcp', { method: 'POST', headers: mcpHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'WeChat test', version: '1' } });
    assert.equal(init.status, 200);
    mcpHeaders['Mcp-Session-Id'] = init.headers.get('mcp-session-id')!;
    const tools = (await (await rpc('tools/list', {})).json()).result.tools;
    assert.ok(tools.some((tool: { name: string }) => tool.name === 'openmotion_game_wechat'));
    const tool = async (action: string) => (await (await rpc('tools/call', {
      name: 'openmotion_game_wechat', arguments: { id: 'arcade', action },
    })).json()).result;
    assert.deepEqual((await tool('status')).structuredContent, await state());
    assert.equal((await tool('upload')).structuredContent.error.status, 403);
    const alias = await f.request('/cloud-api/publish/wechat/state/arcade', { headers: f.headers });
    assert.deepEqual(await alias.json(), await state());
    for (const headers of [other, peer]) {
      const state = await f.request('/cloud-api/publish/wechat/state/arcade', { headers });
      assert.equal(state.status, 404);
    }
    for (const suffix of ['/credentials', '/credentials/' + appid]) {
      const pathname = '/cloud-api/publish/wechat' + suffix;
      assert.deepEqual(await (await f.request(pathname, { headers: f.headers })).json(), await json(suffix));
      for (const headers of [other, peer]) {
        assert.deepEqual(await (await f.request(pathname, { headers })).json(),
          suffix === '/credentials' ? { saved: [] } : { appid, hasKey: false, savedAt: null });
      }
    }
    assert.equal((await json('/credentials/' + appid)).hasKey, true);
    assert.equal((await json('/ip-check', 'POST', { appid })).ip, '192.0.2.20');
    assert.equal((await json('/preview', 'POST', { appid, gameId: 'arcade' })).qrcode, 'data:image/png;base64,' + png.toString('base64'));
    assert.equal((await json('/upload', 'POST', { appid, gameId: 'arcade', version: '2.0.0', desc: 'Release' })).version, '2.0.0');
    assert.deepEqual(await json('/credentials/' + appid, 'DELETE'), { appid, hasKey: false });
    assert.equal((await state()).hasKey, false);
  });

  it('authorizes reports, channel downloads and private playtest images against the same game', async t => {
    const f = await setup(t);
    const base = '/motion-api/games/arcade';
    const diagnosticDir = path.resolve(f.root, '../../.diagnostics/playtests/arcade');
    await mkdir(diagnosticDir, { recursive: true });
    await writeFile(path.join(diagnosticDir, 'run-1.png'), 'private report');
    await writeFile(path.join(f.root, 'index.html'), '<html><body>Frozen game</body></html>');
    const channel = await f.request(base + '/export?format=taptap&report=1', { headers: f.headers });
    assert.equal(channel.status, 200);
    const report = await channel.json();
    assert.equal(report.format, 'taptap');
    assert.ok(report.passed && report.downloadUrl.includes(report.revision));
    await writeFile(path.join(f.root, 'index.html'), 'new content');
    const zip = await f.request(report.downloadUrl, { headers: f.headers });
    const entries = readProjectZip(Buffer.from(await zip.arrayBuffer()));
    assert.match([...entries.values()][0].toString(), /Frozen game/);
    const audit = await f.request(base + '/compliance-audit?revision=' + report.revision, { headers: f.headers });
    assert.equal(audit.status, 200);
    assert.equal((await audit.json()).revision, report.revision);
    const foreign = await f.session({ workspaceId: randomUUID(), userId: randomUUID() });
    const peer = await f.session({ workspaceId: f.actor.workspaceId, userId: randomUUID() });
    const diagnostics = ['/motion-api', '/cloud-api'].map(prefix => `${prefix}/games/arcade/playtests/run-1.png`);
    for (const diagnostic of diagnostics) {
      const owned = await f.request(diagnostic, { headers: f.headers });
      assert.equal(owned.status, 200, diagnostic);
      assert.equal(await owned.text(), 'private report');
    }
    for (const url of [...diagnostics, report.downloadUrl, base + '/compliance-audit']) {
      assert.equal((await f.request(url, { headers: foreign })).status, 404);
      assert.equal((await f.request(url, { headers: peer })).status, 404);
      assert.equal((await f.request(url)).status, 401);
    }
  });

  it('keeps port and playtest files available to the owner and outside ordinary exports and shares', async t => {
    const f = await setup(t);
    const base = '/motion-api/games/arcade';
    const owner = { headers: f.headers };
    const html = '<!doctype html><html><head></head><body>Arcade</body></html>';
    await writeFile(path.join(f.root, 'index.html'), html);
    const auxiliary = ['openpaas-minigame/main.js', 'wechat-minigame/game.js', 'assets/playtests/frame.png', 'exports/draft.zip'];
    for (const name of auxiliary) {
      await mkdir(path.dirname(path.join(f.root, name)), { recursive: true });
      await writeFile(path.join(f.root, name), 'port input');
    }
    await truncate(path.join(f.root, 'assets/playtests/frame.png'), 65 * 1024 * 1024);
    const listed = await (await f.request(base + '/files', owner)).json();
    assert.ok(auxiliary.every(name => listed.files.some((file: { path: string }) => file.path === name)));
    assert.equal(await (await f.request(base + '/play/openpaas-minigame/main.js', owner)).text(), 'port input');
    for (const query of ['', '?format=taptap']) {
      const response = await f.request(base + '/export' + query, owner);
      assert.equal(response.status, 200);
      const files = readProjectZip(Buffer.from(await response.arrayBuffer()));
      assert.deepEqual([...files.keys()], [query ? 'arcade/index.html' : 'index.html']);
      assert.equal([...files.values()][0].toString(), html);
    }
    const { publication, url } = await (await f.publish()).json();
    assert.equal(publication.fileCount, 1);
    assert.equal(publication.totalBytes, Buffer.byteLength(html));
    assert.equal(await (await f.request(url + '?adsMock=1')).text(), sharedHtml(html));
    const play = `/motion-api/games/${publication.slug}/play/index.html`;
    const playHtml = async () => {
      const redirect = await f.request(play);
      assert.equal(redirect.status, 302);
      assert.equal(redirect.headers.get('Location'), url);
      return (await f.request(url)).text();
    };
    assert.equal(await playHtml(), sharedHtml(html));
    const stored = f.pgClient.rows('game_web_publications')[0];
    stored.web_sdk_fallback = null;
    assert.equal(await (await f.request(url)).text(), html);
    assert.equal(await playHtml(), html);
    stored.web_sdk_fallback = true;
    for (const name of auxiliary) assert.equal((await f.request(new URL(name, url).href)).status, 404);
    const metaPath = path.join(f.root, 'game.json');
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    await writeFile(metaPath, JSON.stringify({ ...meta, playableAd: true }));
    assert.equal(await (await f.request(url)).text(), sharedHtml(html));
    assert.equal((await (await f.request(f.publication, owner)).json()).freshness, 'outdated');
    await f.publish();
    assert.equal(await (await f.request(url)).text(), html);
    assert.equal(await playHtml(), html);
    await f.request(f.publication, { method: 'DELETE', headers: f.headers });
    assert.equal((await f.request(play + '?revision=' + publication.sourceRevision)).status, 410);
  });

  it('bundles pinned library bytes in plain, ES2017 and channel exports with workspace authorization', async t => {
    const f = await setup(t);
    const endpoint = '/motion-api/games/arcade/export';
    const owner = { headers: f.headers };
    const assetId = randomUUID(), versionId = randomUUID();
    const url = `/motion-api/assets/${assetId}/versions/${versionId}/media`;
    const target = `_shared-assets/${assetId}-${versionId}.png`;
    const image = Buffer.from('89504e470d0a1a0a', 'hex');
    const sha256 = createHash('sha256').update(image).digest('hex');
    await f.storage.putObject(`workspaces/${f.actor.workspaceId}/blobs/${sha256}`, image, 'image/png');
    f.pgClient.seed('assets', { id: assetId, workspace_id: f.actor.workspaceId, trashed: false });
    f.pgClient.seed('asset_versions', { id: versionId, asset_id: assetId, workspace_id: f.actor.workspaceId,
      sha256, size_bytes: image.length, filename: 'sprite.png', mime_type: 'image/png' });
    const html = `<html><head></head><body><img src="${url}"></body></html>`;
    const index = path.join(f.root, 'index.html');
    await writeFile(index, html);
    const archive = async (href: string) => {
      const response = await f.request(href, owner);
      assert.equal(response.status, 200, await response.clone().text());
      return readProjectZip(Buffer.from(await response.arrayBuffer()));
    };
    const mcpReport = () => f.request('/motion-api/phase1/call', { ...owner, method: 'POST', body: JSON.stringify({
      name: 'openmotion_assets_use', arguments: { action: 'web_publish', webPublish: {
        command: 'export', targetKind: 'game', targetId: 'arcade', format: 'playgama',
      } },
    }) });
    const response = await mcpReport();
    assert.equal(response.status, 200, await response.clone().text());
    const report = await response.json();
    assert.equal(report.passed, true);
    for (const href of [endpoint, endpoint + '?bundle=es2017', report.downloadUrl]) {
      const files = await archive(href);
      assert.deepEqual(files.get(target), image);
      const src = parseHTMLContent(files.get('index.html')!.toString()).querySelector('img')!.getAttribute('src');
      assert.equal(src, './' + target);
    }
    assert.equal(readFileSync(index, 'utf8'), html);
    const version = f.pgClient.rows('asset_versions')[0];
    const stored = f.library.seed('game-shelf-project', 'assets/sprite.png', image, 'image/png');
    Object.assign(version, { shelf_project_id: stored.projectId, shelf_path: stored.path, shelf_revision: stored.revision, shelf_etag: stored.etag });
    const styles = path.join(f.root, 'styles');
    await mkdir(styles);
    await writeFile(path.join(styles, 'main.css'), `.sprite{background-image:url(${f.origin}${url}?v=1)}`);
    const jsMedia = url.replace('motion-api', 'cloud-api');
    await writeFile(path.join(styles, 'sprite.js'), `window.sprite = "${jsMedia}"; window.moduleSprite = new URL("${jsMedia}", import.meta.url);`);
    for (const query of ['', '?format=playgama']) {
      const files = await archive(endpoint + query);
      assert.equal(files.get('styles/main.css')!.toString(), `.sprite{background-image:url(../${target})}`);
      assert.equal(files.get('styles/sprite.js')!.toString(), `window.sprite = "./${target}"; window.moduleSprite = new URL("../${target}", import.meta.url);`);
      assert.deepEqual([...files.keys()].filter(name => name.startsWith('_shared-assets/')), [target]);
    }
    await writeFile(index, html.replace('</head>', '<link rel="stylesheet" href="./styles/main.css"></head>'));
    const playable = await f.request(endpoint + '?format=playable&network=applovin', owner);
    assert.equal(playable.status, 200);
    const page = parseHTMLContent(await playable.text());
    const dataUrl = `data:image/png;base64,${image.toString('base64')}`;
    assert.equal(page.querySelector('img')!.getAttribute('src'), dataUrl);
    assert.ok(page.querySelector('style')!.textContent.includes(`url(${dataUrl})`));
    await writeFile(index, html + '<!--' + 'x'.repeat(2 * 1024 * 1024) + '-->');
    const split = await archive(endpoint + '?format=playable&network=meta');
    assert.deepEqual(split.get(target), image);
    assert.equal(parseHTMLContent(split.get('index.html')!.toString()).querySelector('img')!.getAttribute('src'), './' + target);
    await writeFile(index, html);

    const port = path.join(f.root, 'openpaas-minigame');
    await mkdir(port);
    await writeFile(path.join(port, 'main.js'), `require("./openpaas-ads-bridge.js"); sud.createCanvas(); const sprite="${url}";`);
    const portFiles = await archive(endpoint + '?format=openpaas');
    assert.ok(portFiles.get('main.js')!.toString().includes(`"./${target}"`));
    assert.deepEqual(portFiles.get(target), image);
    assert.deepEqual(f.library.trace, Array(5).fill('read:assets/sprite.png'));

    const restricted = await createPat(f.authStore, { ...f.actor, role: 'owner', authMode: 'oidc', authMethod: 'session_cookie', scopes: DEFAULT_PAT_SCOPES }, {
      name: 'Project files only', scopes: ['projects:read'],
    });
    for (const query of ['', '?bundle=es2017', '?format=playgama&report=1']) {
      assert.equal((await f.request(endpoint + query, { headers: { Authorization: 'Bearer ' + restricted.token } })).status, 403);
    }
    version.size_bytes = 64 * 1024 * 1024;
    f.library.trace.length = 0;
    for (const query of ['', '?bundle=es2017', '?format=playgama&report=1']) {
      assert.equal((await f.request(endpoint + query, owner)).status, 413);
    }
    assert.deepEqual(f.library.trace, []);
    version.size_bytes = image.length;
    version.workspace_id = randomUUID();
    for (const query of ['', '?bundle=es2017', '?format=playgama&report=1']) {
      assert.equal((await f.request(endpoint + query, owner)).status, 404);
    }
    assert.equal((await mcpReport()).status, 404);
    assert.deepEqual(f.library.trace, []);
    version.workspace_id = f.actor.workspaceId;
    f.library.files.clear();
    assert.equal((await f.request(endpoint + '?format=playgama&report=1', owner)).status, 404);
    assert.deepEqual(f.library.trace.splice(0), ['read:assets/sprite.png']);
    await writeFile(index, html.replace(url, '/motion-api/assets/unpinned/media'));
    assert.equal((await f.request(endpoint + '?format=playgama&report=1', owner)).status, 400);
    await rm(styles, { recursive: true });
    await writeFile(index, html.replace(url, `//other.example.test${url}`));
    assert.equal((await f.request(endpoint, owner)).status, 400);
    const external = 'https://cdn.example.test/props/star.png';
    await writeFile(index, html.replace(url, external));
    const fetches = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected export fetch'); });
    assert.equal((await archive(endpoint)).get('index.html')!.toString(), html.replace(url, external));
    assert.equal(fetches.mock.callCount(), 0);
    assert.deepEqual(f.library.trace, []);
  });

  it('builds owner-only Playgama and OpenPaaS downloads from the same revision as their HTTP and workspace reports', async t => {
    const f = await setup(t);
    const endpoint = '/motion-api/games/arcade/export';
    const owner = { headers: f.headers };
    const foreign = { headers: await f.session({ workspaceId: f.actor.workspaceId, userId: randomUUID() }) };
    const html = '<html><head></head><body>First edition</body></html>';
    const port = path.join(f.root, 'openpaas-minigame');
    await mkdir(port);
    const main = 'require("./openpaas-ads-bridge.js"); sud.createCanvas();';
    await writeFile(path.join(port, 'main.js'), main);
    await writeFile(path.join(port, 'port-report.json'), JSON.stringify({ smokeTest: 'passed', files: [{ path: 'main.js', bytes: Buffer.byteLength(main) }] }));
    await writeFile(path.join(port, 'mock-sud-test.js'), '');
    await truncate(path.join(port, 'mock-sud-test.js'), 65 * 1024 * 1024);
    await writeFile(path.join(f.root, 'index.html'), html);
    for (const format of ['playgama', 'openpaas']) {
      const query = new URLSearchParams({ format, report: '1', rewardedUnitId: 'reward-1' });
      const response = await f.request(`${endpoint}?${query}`, owner);
      assert.equal(response.status, 200, await response.clone().text());
      const report = await response.json();
      assert.equal(report.format, format);
      assert.equal(report.passed, true, JSON.stringify(report.checks));
      assert.equal(report.checks.find((check: {id: string}) => check.id === 'project_ad_placements').tone, 'warn');
      assert.equal(new URL(report.downloadUrl, f.origin).searchParams.get('revision'), report.revision);
      const rpc = await f.request('/motion-api/phase1/call', { method: 'POST', ...owner, body: JSON.stringify({
        name: 'openmotion_assets_use', arguments: { action: 'web_publish', webPublish: {
          command: 'export', targetKind: 'game', targetId: 'arcade', format, rewardedUnitId: 'reward-1', revision: report.revision,
        } },
      }) });
      assert.equal(rpc.status, 200, await rpc.clone().text());
      assert.deepEqual((await rpc.json()).checks, report.checks);
      await writeFile(path.join(f.root, 'index.html'), html.replace('First', 'Second'));
      if (format === 'openpaas') {
        await writeFile(path.join(port, 'main.js'), 'sud.createCanvas();');
        const metaFile = path.join(f.root, 'game.json');
        const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
        await writeFile(metaFile, JSON.stringify({ ...meta, ads: { placements: [{ id: 'draft_only', kind: 'rewarded' }] } }));
      }
      for (const url of [report.downloadUrl, `${endpoint}?${query}`]) {
        assert.equal((await f.request(url)).status, 401);
        assert.equal((await f.request(url, foreign)).status, 404);
      }
      const archive = await f.request(report.downloadUrl, owner);
      assert.equal(archive.headers.get('X-OpenMotion-Export-Passed'), 'true');
      const bytes = Buffer.from(await archive.arrayBuffer());
      assert.equal(bytes.length, report.bytes);
      const entries = readProjectZip(bytes);
      if (format === 'playgama') {
        assert.match(entries.get('index.html')!.toString(), /First edition/);
        assert.ok(entries.has('playgama-bridge-config.json'));
        assert.ok(![...entries.keys()].some(name => name.startsWith('openpaas-minigame/')));
      } else {
        assert.deepEqual([...entries.keys()].sort(), ['main.js', 'openpaas-ads-bridge.js', 'publish/ads-config.json']);
        assert.equal(entries.get('main.js')!.toString(), main);
        const config = JSON.parse(entries.get('publish/ads-config.json')!.toString());
        assert.deepEqual(config.placements, []);
        assert.equal(config.defaultRewardedUnitId, 'reward-1');
      }
    }
    for (const value of ['has spaces', 'x'.repeat(201)]) {
      assert.equal((await f.request(`${endpoint}?format=openpaas&bannerUnitId=${encodeURIComponent(value)}`, owner)).status, 400);
    }
  });

  for (const preview of [undefined, 'https://preview.games.test']) {
    it('serves only the frozen local game and enforces the link lifecycle on ' + (preview ?? 'localhost'), async t => {
      const f = await setup(t, preview);
      const base = '/motion-api/games/arcade';
      for (const endpoint of [base + '/files', base + '/export', f.publication]) {
        assert.equal((await f.request(endpoint)).status, 401);
      }
      assert.equal((await f.publish()).status, 400, 'index.html is required');
      for (const dir of ['assets', 'publish', 'trailer']) await mkdir(path.join(f.root, dir));
      for (const file of ['index.html', 'assets/a.js', '.hidden', 'publish/private', 'trailer/job.json']) {
        await writeFile(path.join(f.root, file), file === 'index.html' ? 'old' : 'asset');
      }
      await symlink(path.join(f.root, 'game.json'), path.join(f.root, 'symlink'));
      const foreign = await f.session({ workspaceId: randomUUID(), userId: randomUUID() });
      for (const endpoint of [base + '/files', base + '/export', f.publication]) {
        assert.equal((await f.request(endpoint, { headers: foreign })).status, 404);
      }
      for (const method of ['POST', 'DELETE']) {
        assert.equal((await f.request(f.publication, { method, headers: foreign, body: '{}' })).status, 403);
      }
      const restricted = await createPat(f.authStore, { ...f.actor, authMode: 'oidc', role: 'owner', authMethod: 'session_cookie',
        scopes: DEFAULT_PAT_SCOPES }, { name: 'No game access', scopes: ['assets:read'] });
      for (const endpoint of [base + '/files', base + '/export']) {
        assert.equal((await f.request(endpoint, { headers: { Authorization: 'Bearer ' + restricted.token } })).status, 403);
      }
      const listed = await f.request('/cloud-api/games/arcade/files', { headers: f.headers });
      assert.deepEqual((await listed.json()).files, [{ path: 'assets/a.js', bytes: 5 }, { path: 'index.html', bytes: 3 }]);
      const first = await f.publish();
      assert.equal(first.status, 200, await first.clone().text());
      const { url, publication } = await first.json();
      assert.equal(new URL(url).origin, preview ?? f.origin);
      assert.equal(publication.totalBytes, 8);
      assert.equal(publication.fileCount, 2);
      const status = async () => (await f.request(f.publication, { headers: f.headers })).json();
      assert.equal((await status()).freshness, 'current');
      const mcpStatus = await f.request('/motion-api/phase1/call', { headers: f.headers, method: 'POST', body: JSON.stringify({
        name: 'openmotion_assets_use', arguments: { action: 'web_publish',
          webPublish: { command: 'status', targetKind: 'game', targetId: 'arcade' } },
      }) });
      assert.equal(mcpStatus.status, 200, await mcpStatus.clone().text());
      assert.equal((await mcpStatus.json()).active.url, url);
      await writeFile(path.join(f.root, 'index.html'), 'updated');
      await writeFile(path.join(f.root, 'late.txt'), 'draft only');
      const shared = await f.request(url + '?revision=latest', { headers: { Cookie: 'om_session=expired' } });
      assert.equal(await shared.text(), sharedHtml('old'));
      assert.equal(shared.headers.get('set-cookie'), null);
      assert.match(shared.headers.get('content-security-policy') ?? '', /sandbox allow-scripts/);
      assert.doesNotMatch(shared.headers.get('content-security-policy') ?? '', /allow-same-origin/);
      assert.equal((await f.request(new URL('late.txt', url).href)).status, 404);
      if (preview) assert.equal((await f.request(new URL(url).pathname)).status, 404);
      assert.equal((await status()).freshness, 'outdated');
      const stale = await f.request(f.publication, { headers: f.headers, method: 'POST', body: JSON.stringify({ revision: publication.sourceRevision }) });
      assert.equal(stale.status, 409);
      assert.equal(await (await f.request(url)).text(), sharedHtml('old'));
      const query = '?revision=' + publication.sourceRevision;
      assert.deepEqual((await (await f.request(base + '/files' + query, { headers: f.headers })).json()).files.length, 2);
      const playRev = await f.request(base + '/play/index.html' + query, { headers: f.headers });
      assert.equal(playRev.status, 302);
      const playRevLocation = playRev.headers.get('Location')!;
      assert.equal(playRevLocation, `${base}/play/.revision/${encodeURIComponent(publication.sourceRevision)}/index.html`);
      assert.equal(await (await f.request(playRevLocation, { headers: f.headers })).text(), 'old');
      const archive = await f.request(base + '/export' + query, { headers: f.headers });
      assert.equal(archive.headers.get('content-type'), 'application/zip');
      const bytes = Buffer.from(await archive.arrayBuffer());
      const entries = readProjectZip(bytes);
      assert.deepEqual([...entries.keys()].sort(), ['assets/a.js', 'index.html']);
      assert.equal(entries.get('index.html')?.toString(), 'old');
      assert.equal((await (await f.request(f.publication, { method: 'DELETE', headers: f.headers })).json()).publication.status, 'stopped');
      assert.equal((await f.request(url)).status, 404);
      assert.equal((await (await f.publish('resume')).json()).url, url);
      assert.equal(await (await f.request(url)).text(), sharedHtml('old'));
      assert.equal((await (await f.publish()).json()).url, url);
      assert.equal(await (await f.request(url)).text(), sharedHtml('updated'));
      assert.equal((await status()).freshness, 'current');
      const rotated = await (await f.publish('new_link')).json();
      assert.notEqual(url, rotated.url);
      assert.equal((await f.request(url)).status, 404);
      await truncate(path.join(f.root, 'late.txt'), 64 * 1024 * 1024);
      const oversized = await f.request(base + '/export', { headers: f.headers });
      assert.equal(oversized.status, 413);
      assert.match((await oversized.json()).error, /64 MiB/);
    });
  }

  it('pins Shelf pages and reads, forwards trace headers and retries a lock through Fleet', async t => {
    const client = createGameShelfClient({ SHELF_BASE_URL: 'https://shelf.test', SHELF_SERVICE_TOKEN: 'shelf-test' });
    setGameShelfForTesting(client);
    const oldFleet = process.env.FLEET_BASE_URL;
    process.env.FLEET_BASE_URL = 'https://fleet.test';
    t.after(() => { if (oldFleet === undefined) delete process.env.FLEET_BASE_URL; else process.env.FLEET_BASE_URL = oldFleet; });
    const f = await setup(t, 'https://preview.games.test', true);
    const trace = { 'X-Request-Id': 'req-a', 'X-Open-Design-Run-Id': 'run-a', traceparent: '00-' + '1'.repeat(32) + '-' + '2'.repeat(16) + '-01' };
    let held = true, retireReleases = false, retireCount = 0, latest = '2';
    let rejectListOnce = false;
    const revisions: string[] = [];
    const calls: Headers[] = [];
    t.mock.method(globalThis, 'fetch', async (input: URL, init: RequestInit) => {
      const url = new URL(input);
      calls.push(new Headers(init.headers));
      if (url.pathname === '/v1/workspaces/retire') {
        assert.equal(init.method, 'POST');
        assert.deepEqual(JSON.parse(String(init.body)), { projectId: 'project-1' });
        retireCount++;
        if (retireReleases) held = false;
        return new Response(null, { status: 204 });
      }
      if (url.pathname.endsWith('/lock')) return Response.json({ locked: held });
      if (url.pathname.endsWith('/revision')) return Response.json({ revision: latest });
      const revision = url.searchParams.get('revision') ?? latest;
      revisions.push(revision);
      if (url.pathname.endsWith('/files')) {
        if (rejectListOnce) {
          rejectListOnce = false;
          return new Response(null, { status: 423 });
        }
        const second = url.searchParams.has('cursor');
        return Response.json({ revision, entries: [{ kind: 'file', path: second ? 'a.txt' : 'index.html', size: 1, etag: '"e"' }],
          ...(!second ? { nextCursor: 'second' } : {}) });
      }
      return new Response(revision, { headers: { ETag: '"e"', 'X-Shelf-Revision': revision } });
    });
    const publish = async () => f.request(f.publication, { method: 'POST', headers: { ...f.headers, ...trace }, body: '{}' });
    const denied = await publish();
    assert.equal(denied.status, 423, await denied.clone().text());
    assert.ok((await denied.json()).details.retryAfterSeconds > 0);
    assert.equal(retireCount, 1);
    retireReleases = true;
    const published = await publish();
    assert.equal(published.status, 200, await published.clone().text());
    const { url } = await published.json();
    assert.equal(retireCount, 2);
    for (const headers of calls) {
      assert.equal(headers.get('X-Request-Id'), trace['X-Request-Id']);
      assert.equal(headers.get('X-Open-Design-Run-Id'), trace['X-Open-Design-Run-Id']);
      assert.match(headers.get('traceparent') ?? '', new RegExp(`^00-${'1'.repeat(32)}-[0-9a-f]{16}-01$`));
      assert.equal(headers.get('Cookie'), null);
    }
    latest = '3';
    assert.equal(await (await f.request(url)).text(), sharedHtml('2'));
    const shelfCalls = calls.length;
    for (const file of ['openpaas-minigame/main.js', 'assets/playtests/frame.png']) {
      assert.equal((await f.request(new URL(file, url).href)).status, 404);
    }
    assert.equal(calls.length, shelfCalls);
    assert.equal((await (await f.request(f.publication, { headers: f.headers })).json()).freshness, 'outdated');
    revisions.length = 0;
    const base = '/motion-api/games/arcade';
    for (const endpoint of ['/files?revision=1', '/export?revision=1', '/play/a.txt?rev=1', '/play/a.txt?revision=1']) {
      const res = await f.request(base + endpoint, { headers: f.headers });
      assert.equal(res.status, 200, await res.clone().text());
      if (endpoint.startsWith('/play/')) assert.equal(await res.text(), '1');
    }
    assert.deepEqual(new Set(revisions), new Set(['1']));
    rejectListOnce = true;
    const retried = await publish();
    assert.equal(retried.status, 200);
    assert.equal(retireCount, 3);
    assert.equal(await (await f.request(url)).text(), sharedHtml('3'));

    await t.test('lowers a pinned Shelf game to ES2017 and applies the selected ZIP budget before reading files', async t => {
      const base = '/motion-api/games/arcade/export';
      const owner = { headers: f.headers };
      const html = '<html><head><script type="module" src="./entry.js"></script></head></html>';
      const files = new Map([['index.html', html], ['entry.js', 'window.score = window.player?.score ?? 42;']]);
      let extraBytes = 0;
      let reads = 0;
      t.mock.method(globalThis, 'fetch', async (input: URL) => {
        const url = new URL(input);
        assert.equal(url.searchParams.get('revision'), 'pinned');
        if (url.pathname.endsWith('/files')) {
          const entries = [...files].map(([path, body]) => ({ kind: 'file', path, size: Buffer.byteLength(body), etag: '"e"' }));
          entries.push({ kind: 'file', path: 'assets/playtests/large.png', size: 400 * 1024 * 1024, etag: '"e"' });
          if (extraBytes) entries.push({ kind: 'file', path: 'large.bin', size: extraBytes, etag: '"e"' });
          return Response.json({ revision: 'pinned', entries });
        }
        const name = url.searchParams.get('path')!;
        assert.ok(files.has(name), `Unexpected Shelf read ${name}`);
        reads++;
        return new Response(files.get(name), { headers: { ETag: '"e"', 'X-Shelf-Revision': 'pinned' } });
      });
      const request = (query: string) => f.request(base + '?revision=pinned&' + query, owner);
      assert.equal((await request('bundle=unknown')).status, 400);
      const response = await request('bundle=es2017');
      assert.equal(response.status, 200, await response.clone().text());
      const zip = readProjectZip(Buffer.from(await response.arrayBuffer()));
      assert.equal(reads, 2);
      assert.match(zip.get('index.html')!.toString(), /_om_es2017_polyfill/);
      assert.doesNotMatch(zip.get('index.html')!.toString(), /type="module"/);
      const code = zip.get('entry.js')!.toString();
      assert.match(code, /window\.score/);
      assert.doesNotMatch(code, /\?\.|\?\?/);
      reads = 0;
      extraBytes = 65 * 1024 * 1024;
      for (const query of ['', 'bundle=es2017', 'target=playgama', 'format=playgama', 'format=openpaas']) {
        const oversized = await request(query);
        assert.equal(oversized.status, 413);
        assert.match((await oversized.json()).error, /64 MiB/);
      }
      assert.equal(reads, 0);
    });

    await t.test('reads only the canonical Shelf port and smoke evidence at the requested revision', async t => {
      const main = 'require("./openpaas-ads-bridge.js"); sud.createCanvas();';
      const portFiles = new Map([
        ['openpaas-minigame/main.js', main],
        ['openpaas-minigame/port-report.json', JSON.stringify({ smokeTest: 'passed', files: [{ path: 'main.js', bytes: main.length }] })],
      ]);
      const reads: string[] = [];
      t.mock.method(globalThis, 'fetch', async (input: URL) => {
        const url = new URL(input);
        assert.equal(url.searchParams.get('revision'), 'historical');
        if (url.pathname.endsWith('/files')) {
          const entries = [...portFiles].map(([path, data]) => ({ path, size: data.length, kind: 'file', etag: '"file"' }));
          for (const path of ['index.html', 'OpenPaaS-minigame/main.js', 'openpaas-minigame/mock-sud-test.js',
            'openpaas-minigame/index.html', 'openpaas-minigame/openpaas-ads-bridge.js', 'openpaas-minigame/publish/ads-config.json']) {
            entries.push({ path, kind: 'file', size: 70 * 1024 * 1024, etag: '"file"' });
          }
          return Response.json({ revision: 'historical', entries });
        }
        const name = url.searchParams.get('path')!;
        assert.ok(portFiles.has(name), name);
        reads.push(name);
        return new Response(portFiles.get(name), { headers: { ETag: '"file"', 'X-Shelf-Revision': 'historical' } });
      });
      const endpoint = '/motion-api/games/arcade/export?format=openpaas&report=1&revision=historical&bannerUnitId=sud-banner';
      const response = await f.request(endpoint, { headers: f.headers });
      assert.equal(response.status, 200, await response.clone().text());
      const report = await response.json();
      assert.equal(report.checks.find((check: { id: string }) => check.id === 'runtime3_entry').tone, 'ok');
      const download = await f.request(report.downloadUrl, { headers: f.headers });
      assert.equal(download.status, 200);
      const zip = readProjectZip(Buffer.from(await download.arrayBuffer()));
      assert.equal(zip.get('main.js')!.toString(), main);
      assert.deepEqual(reads, [...portFiles.keys(), ...portFiles.keys()]);
    });
  });
});

describe('Cloud Motion preview publication', () => {
  for (const disk of [false, true]) {
    it('freezes only playback files and manages the same link using ' + (disk ? 'local disk' : 'PostgreSQL and object storage'), async t => {
      const dataDir = await mkdtemp(path.join(tmpdir(), 'motion-share-test-'));
      t.after(() => rm(dataDir, { recursive: true, force: true }));
      const origin = 'http://127.0.0.1:4173';
      const preview = disk ? origin : 'https://preview.example.test';
      const f = createApiFixture({ config: {
        APP_PUBLIC_ORIGIN: origin, WEB_PUBLISH_PUBLIC_ORIGIN: preview, APP_DATA_DIR: dataDir,
        AUTH_MODE: 'oidc', S3_BUCKET: disk ? undefined : 'test-bucket',
      } });
      const owner = { workspaceId: randomUUID(), userId: randomUUID() };
      async function session(actor: typeof owner) {
        f.authStore.seedWorkspace({ ...actor, email: actor.userId + '@example.test' });
        const row = await createBrowserSession(f.authStore, actor);
        return { Cookie: 'om_session=' + row.token, Origin: origin, 'Content-Type': 'application/json' };
      }
      const headers = await session(owner);
      const id = disk ? 'project' : randomUUID(), assetId = randomUUID(), versionId = randomUUID();
      const ownerDir = cloudDataDir(dataDir, owner);
      const projectDir = disk ? path.join(ownerDir, 'project') : path.join(ownerDir, 'projects', id);
      const sha = (data: string) => createHash('sha256').update(data).digest('hex');
      const storeBlob = async (data: string) => {
        const hash = sha(data);
        await f.storage.putObject('workspaces/' + owner.workspaceId + '/blobs/' + hash, data, 'application/octet-stream');
        return hash;
      };
      const putFile = async (name: string, content: string) => {
        if (disk) {
          const file = path.join(projectDir, name);
          await mkdir(path.dirname(file), { recursive: true });
          await writeFile(file, content);
        } else {
          const file = { workspace_id: owner.workspaceId, project_id: id, path: name, blob_scope: 'workspace',
            size_bytes: Buffer.byteLength(content), sha256: await storeBlob(content), is_text: true, updated_at: new Date().toISOString() };
          const existing = f.pgClient.rows('project_files').find(row => row.path === name);
          if (existing) Object.assign(existing, file);
          else f.pgClient.seed('project_files', file);
        }
      };
      const assetBody = 'frozen image';
      if (disk) {
        await mkdir(ownerDir, { recursive: true });
        await writeFile(path.join(ownerDir, 'projects.json'), JSON.stringify({ activeId: id, projects: [{ id, title: 'Motion' }] }));
        const lib = path.join(ownerDir, 'asset-library');
        await mkdir(path.join(lib, 'records'), { recursive: true });
        await mkdir(path.join(lib, 'files', assetId, versionId), { recursive: true });
        await writeFile(path.join(lib, 'records', assetId + '.json'), JSON.stringify({
          id: assetId, versions: [{ id: versionId, filename: 'sample.png', mimeType: 'image/png' }],
        }));
        await writeFile(path.join(lib, 'files', assetId, versionId, 'sample.png'), assetBody);
      } else {
        f.pgClient.seed('projects', { id, workspace_id: owner.workspaceId, owner_user_id: owner.userId, title: 'Motion', trashed: false });
        f.pgClient.seed('assets', { id: assetId, workspace_id: owner.workspaceId, trashed: false });
        f.pgClient.seed('asset_versions', { id: versionId, asset_id: assetId, workspace_id: owner.workspaceId,
          sha256: await storeBlob(assetBody), filename: 'sample.png', mime_type: 'image/png', size_bytes: assetBody.length });
      }
      const scene = (label: string) => '<section data-composition-id="shot" data-duration="3">' + label
        + '<img src="' + (disk ? '' : origin) + '/motion-api/assets/' + assetId + '/versions/' + versionId + '/file"></section>';
      await putFile('index.html', '<main data-composition-id="main" data-duration="3"><div data-composition-id="shot" data-composition-src="scenes/shot.html" data-start="0"></div></main>');
      await putFile('scenes/shot.html', scene('first-cut'));
      await putFile('private.html', 'unpublished production notes');
      const route = origin + '/motion-api/web-publish/motion/' + id;
      const status = async () => (await f.app.request(route, { headers })).json();
      const change = async (mode: string) => {
        const res = await f.app.request(route, { headers, method: mode === 'stop' ? 'DELETE' : 'POST', body: JSON.stringify({ deployMode: mode }) });
        const data = await res.json();
        assert.equal(res.status, 200, JSON.stringify(data));
        return data;
      };
      assert.equal((await f.app.request(route)).status, 401);
      assert.equal((await f.app.request(route + 'missing', { headers })).status, 404);
      for (const peer of [{ ...owner, userId: randomUUID() }, { ...owner, workspaceId: randomUUID() }]) {
        const peerHeaders = await session(peer);
        for (const method of ['GET', 'POST', 'DELETE']) {
          assert.equal((await f.app.request(route, { method, headers: peerHeaders })).status, 403);
        }
      }
      assert.equal((await status()).active, null);
      assert.equal((await f.app.request(preview + '/share/motion/' + randomUUID() + '/index.html')).status, 404);
      const mcpStatus = await f.app.request(origin + '/motion-api/phase1/call', {
        headers, method: 'POST', body: JSON.stringify({
          name: 'openmotion_assets_use', arguments: { action: 'web_publish', webPublish: {
            targetKind: 'motion', targetId: id, command: 'status',
          } },
        }),
      });
      assert.equal(mcpStatus.status, 200);
      assert.equal((await mcpStatus.json()).active, null);
      assert.equal((await f.app.request(route, { method: 'POST', headers: { ...headers, Origin: 'https://other.test' } })).status, 403);
      const actor = { ...owner, role: 'owner' as const, authMode: 'oidc' as const, authMethod: 'session_cookie' as const, scopes: DEFAULT_PAT_SCOPES };
      const pat = await createPat(f.authStore, actor, { name: 'Motion approval fixture', scopes: ['mcp:tools', 'projects:read', 'projects:write', 'assets:read'] });
      const agentHeaders = { Authorization: 'Bearer ' + pat.token, 'Content-Type': 'application/json' };
      const agentPublish = (approvalId?: string) => f.app.request(route, { headers: agentHeaders, method: 'POST', body: JSON.stringify({ approvalId }) });
      const pendingResponse = await agentPublish();
      assert.equal(pendingResponse.status, 409, await pendingResponse.clone().text());
      const pending = await pendingResponse.json();
      assert.equal(pending.code, 'PUBLISH_APPROVAL_REQUIRED');
      const decide = (url: string, decision: string) => f.app.request(url, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded',
          'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-User': '?1' },
        body: new URLSearchParams({ decision }),
      });
      assert.equal((await decide(pending.approvalUrl, 'approve')).status, 200);
      await putFile('scenes/shot.html', scene('edited-before-approval-retry'));
      const staleApproval = await agentPublish(pending.approvalId);
      assert.equal(staleApproval.status, 409);
      const currentApproval = await staleApproval.json();
      assert.equal(currentApproval.code, 'PUBLISH_APPROVAL_REQUIRED');
      assert.equal((await status()).active, null);
      assert.equal((await decide(currentApproval.approvalUrl, 'decline')).status, 200);
      await putFile('scenes/shot.html', scene('first-cut'));
      const first = await change('publish');
      const url = first.url;
      assert.equal(new URL(url).origin, preview);
      assert.equal(first.publication.version, 1);
      assert.equal((await status()).freshness, 'current');
      const page = await f.app.request(url, { headers: { Cookie: 'om_session=ignored' } });
      assert.equal(page.status, 200);
      assert.equal(page.headers.get('set-cookie'), null);
      assert.equal(page.headers.get('cache-control'), 'no-store');
      assert.equal(page.headers.get('origin-agent-cluster'), '?1');
      assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
      assert.match(page.headers.get('content-security-policy')!, /sandbox allow-scripts;/);
      const v1 = await page.text();
      assert.match(v1, /<hyperframes-player controls/);
      assert.match(v1, /first-cut/);
      assert.doesNotMatch(v1, /unpublished production notes|\/motion-api\/assets\//);
      const assetPath = '_shared-assets/' + assetId + '-' + versionId + '.png';
      const srcdoc = parseHTMLContent(v1).querySelector('hyperframes-player')!.getAttribute('srcdoc')!;
      const image = parseHTMLContent(srcdoc).querySelector('img')!.getAttribute('src')!;
      assert.equal(new URL(image, url).href, new URL(assetPath, url).href);
      const assetUrl = new URL(assetPath, url).href;
      assert.equal(await (await f.app.request(assetUrl)).text(), assetBody);
      for (const name of ['private.html', 'scenes/shot.html', 'not-in-bundle.js', '..%2Fprivate.html', '%5Cprivate.html']) {
        assert.ok([400, 404].includes((await f.app.request(new URL(name, url).href)).status));
      }
      assert.equal((await f.app.request(url.replace('/share/motion/', '/share/game/'))).status, 404);
      if (!disk) assert.equal((await f.app.request(url.replace(preview, origin))).status, 404);
      assert.equal((await f.app.request(route.replace('/motion-api/', '/cloud-api/'), { headers })).status, 200);
      const setAsset = async (bytes: string) => {
        if (disk) await writeFile(path.join(ownerDir, 'asset-library/files', assetId, versionId, 'sample.png'), bytes);
        else Object.assign(f.pgClient.rows('asset_versions')[0], { sha256: await storeBlob(bytes), size_bytes: bytes.length });
      };
      await setAsset('updated image');
      assert.equal((await status()).freshness, 'outdated');
      assert.equal(await (await f.app.request(assetUrl)).text(), assetBody);
      await setAsset(assetBody);
      assert.equal((await status()).freshness, 'current');
      await putFile('scenes/shot.html', scene('incomplete').replace(versionId, randomUUID()));
      assert.equal((await status()).freshness, 'outdated');
      assert.equal((await f.app.request(route, { headers, method: 'POST', body: '{}' })).status, 404);
      assert.equal(await (await f.app.request(url)).text(), v1);
      await putFile('scenes/shot.html', scene('second-cut'));
      assert.equal((await status()).freshness, 'outdated');
      assert.equal(await (await f.app.request(url)).text(), v1);
      const second = await change('publish');
      assert.equal(second.url, url);
      assert.equal(second.publication.version, 2);
      assert.notEqual(second.publication.versionId, first.publication.versionId);
      assert.match(await (await f.app.request(url)).text(), /second-cut/);
      assert.equal((await status()).freshness, 'current');
      let pendingUpdate: Promise<Response> | undefined;
      const release = Promise.withResolvers<void>();
      if (!disk) {
        const saving = Promise.withResolvers<void>();
        const original = f.storage.putBlobIfAbsent.bind(f.storage);
        t.mock.method(f.storage, 'putBlobIfAbsent', async (...args: Parameters<typeof original>) => {
          saving.resolve();
          await release.promise;
          return original(...args);
        }, { times: 1 });
        pendingUpdate = Promise.resolve(f.app.request(route, { headers, method: 'POST', body: '{}' }));
        await saving.promise;
      }
      const stopped = await change('stop');
      release.resolve();
      if (pendingUpdate) assert.equal((await pendingUpdate).status, 409);
      assert.equal(stopped.publication.slug, first.publication.slug);
      assert.equal(stopped.publication.versionId, second.publication.versionId);
      for (const stoppedUrl of [url, assetUrl]) assert.equal((await f.app.request(stoppedUrl)).status, 404);
      await putFile('scenes/shot.html', scene('third-cut'));
      assert.equal((await change('resume')).url, url);
      assert.match(await (await f.app.request(url)).text(), /second-cut/);
      const rotated = await change('new_link');
      assert.notEqual(rotated.url, url);
      assert.equal((await f.app.request(url)).status, 404);
      assert.match(await (await f.app.request(rotated.url)).text(), /third-cut/);
      assert.equal([...f.storage.objects.keys()].some(key => key.startsWith('motion-share-snapshots/')), !disk);
      assert.equal(existsSync(path.join(dataDir, 'motion-share-snapshots', first.publication.versionId)), disk);
    });
  }
});

describe('Cloud Design preview publication (OPEND-6932)', () => {
  for (const disk of [false, true]) {
    it('bundles Design project files, library assets, and preview URLs and manages the share link using ' + (disk ? 'local disk' : 'PostgreSQL, Shelf, and object storage'), async t => {
      const dataDir = await mkdtemp(path.join(tmpdir(), 'design-share-test-'));
      t.after(() => rm(dataDir, { recursive: true, force: true }));
      const origin = 'http://127.0.0.1:4173';
      const preview = disk ? origin : 'https://preview.example.test';

      const shelfRevisions: Array<Map<string, Buffer>> = [new Map()];
      const shelfProjectId = 'shelf-design-' + randomUUID();
      const fakeShelf = {
        async getRevision() {
          return { revision: String(shelfRevisions.length) };
        },
        async list(options: { projectId: string; revision?: string; prefix?: string }) {
          assert.equal(options.projectId, shelfProjectId);
          const idx = options.revision ? Number(options.revision) - 1 : shelfRevisions.length - 1;
          const files = shelfRevisions[idx];
          if (!files) throw Object.assign(new Error('not found'), { name: 'ShelfError', code: 'not_found' });
          const entries = [...files.entries()]
            .filter(([filePath]) => !options.prefix || filePath.startsWith(options.prefix))
            .map(([filePath, body]) => ({
              kind: 'file' as const,
              path: filePath,
              size: body.byteLength,
              etag: `etag-${idx + 1}-${filePath}`,
            }));
          return { entries, revision: String(idx + 1), nextCursor: undefined };
        },
        async read(options: { projectId: string; path: string; revision?: string }) {
          assert.equal(options.projectId, shelfProjectId);
          const idx = options.revision ? Number(options.revision) - 1 : shelfRevisions.length - 1;
          const body = shelfRevisions[idx]?.get(options.path);
          if (!body) return { status: 'not_found' as const, revision: String(idx + 1) };
          return {
            status: 'ok' as const,
            revision: String(idx + 1),
            body: new Uint8Array(body),
            etag: `etag-${idx + 1}-${options.path}`,
          };
        },
      } as unknown as import('../../gateway/cloud/shelf/client.ts').ShelfClient;

      const f = createApiFixture({
        config: {
          APP_PUBLIC_ORIGIN: origin,
          WEB_PUBLISH_PUBLIC_ORIGIN: preview,
          APP_DATA_DIR: dataDir,
          AUTH_MODE: 'oidc',
          S3_BUCKET: disk ? undefined : 'test-bucket',
        },
        deps: disk ? {} : { shelf: fakeShelf },
      });
      const owner = { workspaceId: randomUUID(), userId: randomUUID() };
      async function session(actor: typeof owner) {
        f.authStore.seedWorkspace({ ...actor, email: actor.userId + '@example.test' });
        const row = await createBrowserSession(f.authStore, actor);
        return { Cookie: 'om_session=' + row.token, Origin: origin, 'Content-Type': 'application/json' };
      }
      const headers = await session(owner);
      const id = randomUUID();
      const trashedId = randomUUID();
      const assetId = randomUUID();
      const versionId = randomUUID();
      const ownerDir = cloudDataDir(dataDir, owner);
      const projectDir = path.join(ownerDir, 'design', 'projects', id);
      const sha = (data: string) => createHash('sha256').update(data).digest('hex');
      const storeBlob = async (data: string) => {
        const hash = sha(data);
        await f.storage.putObject('workspaces/' + owner.workspaceId + '/blobs/' + hash, data, 'application/octet-stream');
        return hash;
      };
      const putFile = async (name: string, content: string) => {
        if (disk) {
          const file = path.join(projectDir, name);
          await mkdir(path.dirname(file), { recursive: true });
          await writeFile(file, content);
        } else {
          const next = new Map(shelfRevisions[shelfRevisions.length - 1]);
          next.set(name, Buffer.from(content, 'utf8'));
          shelfRevisions.push(next);
        }
      };

      const assetBody = 'frozen-design-hero-png';
      if (disk) {
        await mkdir(path.join(ownerDir, 'design'), { recursive: true });
        await writeFile(
          path.join(ownerDir, 'design', 'projects.json'),
          JSON.stringify({
            schemaVersion: 1,
            projects: [
              { id, title: 'AI SaaS Prototype', scenario: 'prototype', entry: 'index.html', trashedAt: null },
              { id: trashedId, title: 'Trashed Deck', scenario: 'deck', entry: 'index.html', trashedAt: Date.now() },
            ],
          }),
        );
        const lib = path.join(ownerDir, 'asset-library');
        await mkdir(path.join(lib, 'records'), { recursive: true });
        await mkdir(path.join(lib, 'files', assetId, versionId), { recursive: true });
        await writeFile(
          path.join(lib, 'records', assetId + '.json'),
          JSON.stringify({
            id: assetId,
            versions: [{ id: versionId, filename: 'hero.png', mimeType: 'image/png' }],
          }),
        );
        await writeFile(path.join(lib, 'files', assetId, versionId, 'hero.png'), assetBody);
      } else {
        f.pgClient.seed('design_projects', {
          workspace_id: owner.workspaceId,
          user_id: owner.userId,
          project_id: id,
          data: {
            id,
            title: 'AI SaaS Prototype',
            scenario: 'prototype',
            entry: 'index.html',
            trashedAt: null,
            shelfProjectId,
          },
        });
        f.pgClient.seed('design_projects', {
          workspace_id: owner.workspaceId,
          user_id: owner.userId,
          project_id: trashedId,
          data: {
            id: trashedId,
            title: 'Trashed Deck',
            scenario: 'deck',
            entry: 'index.html',
            trashedAt: Date.now(),
            shelfProjectId,
          },
        });
        f.pgClient.seed('assets', { id: assetId, workspace_id: owner.workspaceId, trashed: false });
        f.pgClient.seed('asset_versions', {
          id: versionId,
          asset_id: assetId,
          workspace_id: owner.workspaceId,
          sha256: await storeBlob(assetBody),
          filename: 'hero.png',
          mime_type: 'image/png',
          size_bytes: assetBody.length,
        });
      }

      const renderEntry = (headline: string) =>
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>AI SaaS Prototype</title>`
        + `<link rel="stylesheet" href="${preview}/motion-api/design/raw/${id}/~t/om_dpt_secret_token/styles/theme.css"></head>`
        + `<body><h1>${headline}</h1><a href="about.html">About</a>`
        + `<img src="${disk ? '' : origin}/motion-api/assets/${assetId}/versions/${versionId}/file"></body></html>`;

      await putFile('index.html', renderEntry('v1-launch'));
      await putFile('styles/theme.css', 'body { background: #0b0d14; color: #f8fafc; }');
      await putFile('about.html', '<!doctype html><html><body><p>Multi-page subroute</p></body></html>');
      await putFile('data.json', '{"kpi":42}');
      await putFile('.env.local', 'SECRET_KEY=never_bundle');

      const route = origin + '/motion-api/web-publish/design/' + id;
      const status = async () => (await f.app.request(route, { headers })).json();
      const change = async (mode: string) => {
        const res = await f.app.request(route, {
          headers,
          method: mode === 'stop' ? 'DELETE' : 'POST',
          body: JSON.stringify({ deployMode: mode, filePath: 'index.html' }),
        });
        const data = await res.json();
        assert.equal(res.status, 200, JSON.stringify(data));
        return data;
      };

      assert.equal((await f.app.request(route)).status, 401);
      assert.equal((await f.app.request(origin + '/motion-api/web-publish/design/not-a-uuid', { headers })).status, 404);
      assert.equal((await f.app.request(origin + '/motion-api/web-publish/design/' + randomUUID(), { headers })).status, 404);
      assert.equal((await f.app.request(origin + '/motion-api/web-publish/design/' + trashedId, { headers })).status, 404);
      for (const peer of [{ ...owner, userId: randomUUID() }, { ...owner, workspaceId: randomUUID() }]) {
        const peerHeaders = await session(peer);
        for (const method of ['GET', 'POST', 'DELETE']) {
          assert.equal((await f.app.request(route, { method, headers: peerHeaders })).status, 403);
        }
      }
      assert.equal((await status()).active, null);
      assert.equal((await f.app.request(preview + '/share/design/' + randomUUID() + '/index.html')).status, 404);

      const mcpStatus = await f.app.request(origin + '/motion-api/phase1/call', {
        headers,
        method: 'POST',
        body: JSON.stringify({
          name: 'openmotion_assets_use',
          arguments: { action: 'web_publish', webPublish: { targetKind: 'design', targetId: id, command: 'status' } },
        }),
      });
      assert.equal(mcpStatus.status, 200);
      assert.equal((await mcpStatus.json()).active, null);

      assert.equal((await f.app.request(route, { method: 'POST', headers: { ...headers, Origin: 'https://other.test' } })).status, 403);

      // External PAT / Agent publish requires explicit user approval in Studio and invalidates on edit.
      const actor = { ...owner, role: 'owner' as const, authMode: 'oidc' as const, authMethod: 'session_cookie' as const, scopes: DEFAULT_PAT_SCOPES };
      const pat = await createPat(f.authStore, actor, { name: 'Design approval fixture', scopes: ['mcp:tools', 'projects:read', 'projects:write', 'assets:read'] });
      const agentHeaders = { Authorization: 'Bearer ' + pat.token, 'Content-Type': 'application/json' };
      const agentPublish = (approvalId?: string) => f.app.request(route, { headers: agentHeaders, method: 'POST', body: JSON.stringify({ approvalId }) });
      const pendingResponse = await agentPublish();
      assert.equal(pendingResponse.status, 409, await pendingResponse.clone().text());
      const pending = await pendingResponse.json();
      assert.equal(pending.code, 'PUBLISH_APPROVAL_REQUIRED');
      const decide = (url: string, decision: string) => f.app.request(url, {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Sec-Fetch-Site': 'same-origin',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Dest': 'document',
          'Sec-Fetch-User': '?1',
        },
        body: new URLSearchParams({ decision }),
      });
      assert.equal((await decide(pending.approvalUrl, 'approve')).status, 200);
      await putFile('index.html', renderEntry('edited-before-approval-retry'));
      const staleApproval = await agentPublish(pending.approvalId);
      assert.equal(staleApproval.status, 409);
      const currentApproval = await staleApproval.json();
      assert.equal(currentApproval.code, 'PUBLISH_APPROVAL_REQUIRED');
      assert.equal((await status()).active, null);
      assert.equal((await decide(currentApproval.approvalUrl, 'decline')).status, 200);

      await putFile('index.html', renderEntry('v1-launch'));
      const first = await change('publish');
      const url = first.url as string;
      assert.equal(new URL(url).origin, preview);
      assert.equal(first.publication.targetKind, 'design');
      assert.equal(first.publication.version, 1);
      assert.equal((await status()).freshness, 'current');

      // Bare /:slug redirects to /share/design/:slug/index.html.
      const bareSlugRes = await f.app.request(url.replace(/\/index\.html$/, ''));
      assert.equal(bareSlugRes.status, 302);
      assert.match(bareSlugRes.headers.get('location') ?? '', /\/share\/design\/[0-9a-f-]+\/index\.html$/);

      const page = await f.app.request(url, { headers: { Cookie: 'om_session=ignored' } });
      assert.equal(page.status, 200);
      assert.equal(page.headers.get('set-cookie'), null);
      assert.equal(page.headers.get('cache-control'), 'no-store');
      assert.equal(page.headers.get('origin-agent-cluster'), '?1');
      assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
      const csp = page.headers.get('content-security-policy')!;
      assert.match(csp, /sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads;/);
      assert.doesNotMatch(csp, /allow-same-origin/);
      assert.match(csp, /style-src 'unsafe-inline' blob: data: https:/);

      const v1Html = await page.text();
      assert.match(v1Html, /v1-launch/);
      assert.doesNotMatch(v1Html, /om_dpt_secret_token|\/motion-api\/design\/raw\/|\/motion-api\/assets\/|SECRET_KEY/);

      const doc = parseHTMLContent(v1Html);
      const stylesheetHref = doc.querySelector('link[rel="stylesheet"]')!.getAttribute('href')!;
      assert.equal(new URL(stylesheetHref, url).href, new URL('styles/theme.css', url).href);
      assert.match(await (await f.app.request(new URL('styles/theme.css', url).href)).text(), /#0b0d14/);
      assert.match(await (await f.app.request(new URL('about.html', url).href)).text(), /Multi-page subroute/);
      assert.equal(await (await f.app.request(new URL('data.json', url).href)).text(), '{"kpi":42}');

      const assetPath = '_shared-assets/' + assetId + '-' + versionId + '.png';
      const imgSrc = doc.querySelector('img')!.getAttribute('src')!;
      assert.equal(new URL(imgSrc, url).href, new URL(assetPath, url).href);
      const assetUrl = new URL(assetPath, url).href;
      assert.equal(await (await f.app.request(assetUrl)).text(), assetBody);

      for (const blockedName of ['.env.local', 'not-in-bundle.js', '..%2F.env.local', '%5Cindex.html']) {
        assert.ok([400, 404].includes((await f.app.request(new URL(blockedName, url).href)).status));
      }
      assert.equal((await f.app.request(url.replace('/share/design/', '/share/motion/'))).status, 404);
      assert.equal((await f.app.request(url.replace('/share/design/', '/share/game/'))).status, 404);
      if (!disk) assert.equal((await f.app.request(url.replace(preview, origin))).status, 404);
      assert.equal((await f.app.request(route.replace('/motion-api/', '/cloud-api/'), { headers })).status, 200);

      // Freshness shifts to outdated on Design edit while the frozen share link keeps serving v1.
      await putFile('index.html', renderEntry('v2-iterated'));
      assert.equal((await status()).freshness, 'outdated');
      assert.match(await (await f.app.request(url)).text(), /v1-launch/);

      const second = await change('publish');
      assert.equal(second.url, url);
      assert.equal(second.publication.version, 2);
      assert.notEqual(second.publication.versionId, first.publication.versionId);
      assert.match(await (await f.app.request(url)).text(), /v2-iterated/);
      assert.equal((await status()).freshness, 'current');

      const stopped = await change('stop');
      assert.equal(stopped.publication.slug, first.publication.slug);
      for (const stoppedUrl of [url, assetUrl]) {
        assert.equal((await f.app.request(stoppedUrl, { headers: { Accept: 'application/json' } })).status, 404);
      }
      const htmlStopped = await f.app.request(url, { headers: { Accept: 'text/html' } });
      assert.equal(htmlStopped.status, 404);
      assert.match(await htmlStopped.text(), /unavailable/i);

      await putFile('index.html', renderEntry('v3-draft'));
      assert.equal((await change('resume')).url, url);
      assert.match(await (await f.app.request(url)).text(), /v2-iterated/);

      const rotated = await change('new_link');
      assert.notEqual(rotated.url, url);
      assert.equal((await f.app.request(url, { headers: { Accept: 'application/json' } })).status, 404);
      assert.match(await (await f.app.request(rotated.url)).text(), /v3-draft/);
    });
  }

  it('synthesizes an index.html redirect when a Design project uses a custom nested entry path', async t => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'design-custom-entry-'));
    t.after(() => rm(dataDir, { recursive: true, force: true }));
    const origin = 'http://127.0.0.1:4173';
    const preview = 'https://preview.example.test';
    const shelfProjectId = 'shelf-deck-' + randomUUID();
    const files = new Map<string, Buffer>([
      ['slides/deck.html', Buffer.from('<!doctype html><html><head><link rel="stylesheet" href="deck.css"></head><body><h1>Q4 Deck</h1></body></html>')],
      ['slides/deck.css', Buffer.from('h1 { color: #38bdf8; }')],
    ]);
    const fakeShelf = {
      async getRevision() { return { revision: '1' }; },
      async list() {
        return {
          revision: '1',
          entries: [...files.entries()].map(([filePath, body]) => ({ kind: 'file' as const, path: filePath, size: body.byteLength, etag: `e-${filePath}` })),
        };
      },
      async read(options: { path: string }) {
        const body = files.get(options.path);
        return body ? { status: 'ok' as const, revision: '1', body: new Uint8Array(body), etag: `e-${options.path}` } : { status: 'not_found' as const, revision: '1' };
      },
    } as unknown as import('../../gateway/cloud/shelf/client.ts').ShelfClient;

    const f = createApiFixture({
      config: { APP_PUBLIC_ORIGIN: origin, WEB_PUBLISH_PUBLIC_ORIGIN: preview, APP_DATA_DIR: dataDir, AUTH_MODE: 'oidc', S3_BUCKET: 'test-bucket' },
      deps: { shelf: fakeShelf },
    });
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    f.authStore.seedWorkspace({ ...owner, email: 'deck@example.test' });
    const sessionRow = await createBrowserSession(f.authStore, owner);
    const headers = { Cookie: 'om_session=' + sessionRow.token, Origin: origin, 'Content-Type': 'application/json' };
    const id = randomUUID();
    f.pgClient.seed('design_projects', {
      workspace_id: owner.workspaceId,
      user_id: owner.userId,
      project_id: id,
      data: { id, title: 'Q4 Deck', scenario: 'deck', entry: 'slides/deck.html', trashedAt: null, shelfProjectId },
    });

    const pubRes = await f.app.request(`${origin}/motion-api/web-publish/design/${id}`, {
      headers,
      method: 'POST',
      body: JSON.stringify({ deployMode: 'publish' }),
    });
    assert.equal(pubRes.status, 200);
    const { url } = (await pubRes.json()) as { url: string };
    assert.match(url, /\/share\/design\/[0-9a-f-]+\/slides\/deck\.html$/);
    const deckHtml = await (await f.app.request(url)).text();
    assert.match(deckHtml, /Q4 Deck/);
    const rootHtml = await (await f.app.request(new URL('../index.html', url).href)).text();
    assert.match(rootHtml, /\.\/slides\/deck\.html/);
  });

  it('scrubs previewBase root paths, protocol-relative URLs, cross-project preview tokens, and secondary text files, preserves sibling index.html with custom entry, and allows unpublishing after trashing/deletion (OPEND-6932 review)', async t => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'design-review-regressions-'));
    t.after(() => rm(dataDir, { recursive: true, force: true }));
    const origin = 'http://127.0.0.1:4173';
    const preview = 'https://preview.example.test';
    const shelfProjectId = 'shelf-review-' + randomUUID();
    const otherProjectId = randomUUID();
    const files = new Map<string, Buffer>([
      [
        'slides/deck.html',
        Buffer.from(
          `<!doctype html><html><head>`
          + `<base href="${preview}/motion-api/design/raw/__ID__/~t/om_dpt_root_base_secret/">`
          + `<link rel="stylesheet" href="//preview.example.test/motion-api/design/raw/__ID__/~t/om_dpt_proto_rel_secret/slides/deck.css">`
          + `</head><body><h1>Main Deck Entry</h1>`
          + `<img src="${preview}/motion-api/design/raw/${otherProjectId}/~t/om_dpt_cross_proj_secret/hero.png">`
          + `</body></html>`,
        ),
      ],
      ['slides/deck.css', Buffer.from('h1 { color: #38bdf8; }')],
      ['index.html', Buffer.from('<!doctype html><html><body><h1>Sibling Appendix Index</h1></body></html>')],
      ['notes.md', Buffer.from(`Reference: ${preview}/motion-api/design/raw/__ID__/~t/om_dpt_markdown_secret/slides/deck.html`)],
    ]);
    const id = randomUUID();
    for (const [k, v] of files) {
      files.set(k, Buffer.from(v.toString('utf8').replaceAll('__ID__', id), 'utf8'));
    }

    const fakeShelf = {
      async getRevision() { return { revision: '1' }; },
      async list() {
        return {
          revision: '1',
          entries: [...files.entries()].map(([filePath, body]) => ({
            kind: 'file' as const,
            path: filePath,
            size: body.byteLength,
            etag: `e-${filePath}`,
          })),
        };
      },
      async read(options: { path: string }) {
        const body = files.get(options.path);
        return body
          ? { status: 'ok' as const, revision: '1', body: new Uint8Array(body), etag: `e-${options.path}` }
          : { status: 'not_found' as const, revision: '1' };
      },
    } as unknown as import('../../gateway/cloud/shelf/client.ts').ShelfClient;

    const f = createApiFixture({
      config: { APP_PUBLIC_ORIGIN: origin, WEB_PUBLISH_PUBLIC_ORIGIN: preview, APP_DATA_DIR: dataDir, AUTH_MODE: 'oidc', S3_BUCKET: 'test-bucket' },
      deps: { shelf: fakeShelf },
    });
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    f.authStore.seedWorkspace({ ...owner, email: 'review@example.test' });
    const sessionRow = await createBrowserSession(f.authStore, owner);
    const headers = { Cookie: 'om_session=' + sessionRow.token, Origin: origin, 'Content-Type': 'application/json' };

    f.pgClient.seed('design_projects', {
      workspace_id: owner.workspaceId,
      user_id: owner.userId,
      project_id: id,
      data: { id, title: 'Review Deck', scenario: 'deck', entry: 'slides/deck.html', trashedAt: null, shelfProjectId },
    });

    const route = `${origin}/motion-api/web-publish/design/${id}`;
    const pubRes = await f.app.request(route, {
      headers,
      method: 'POST',
      body: JSON.stringify({ deployMode: 'publish' }),
    });
    assert.equal(pubRes.status, 200, await pubRes.clone().text());
    const published = (await pubRes.json()) as { url: string; publication: { slug: string; entryPath: string; filePath: string } };

    // 1. Custom entry alongside an existing index.html points directly to slides/deck.html and preserves sibling index.html.
    assert.match(published.url, /\/share\/design\/[0-9a-f-]+\/slides\/deck\.html$/);
    assert.equal(published.publication.entryPath, 'slides/deck.html');
    assert.equal(published.publication.filePath, 'slides/deck.html');
    const bareRes = await f.app.request(`${preview}/share/design/${published.publication.slug}`);
    assert.equal(bareRes.status, 302);
    assert.match(bareRes.headers.get('location') ?? '', /\/share\/design\/[0-9a-f-]+\/slides\/deck\.html$/);

    const entryRes = await f.app.request(published.url);
    assert.equal(entryRes.status, 200);
    const entryText = await entryRes.text();
    assert.match(entryText, /Main Deck Entry/);

    const siblingIndexRes = await f.app.request(`${preview}/share/design/${published.publication.slug}/index.html`);
    assert.equal(siblingIndexRes.status, 200);
    assert.match(await siblingIndexRes.text(), /Sibling Appendix Index/);

    // 2. Zero om_dpt_ signed preview tokens survive anywhere in published HTML or secondary text files.
    assert.doesNotMatch(entryText, /om_dpt_/);
    assert.match(entryText, /<base href="\.\.\/">/);
    assert.match(entryText, /<link rel="stylesheet" href="\.\/deck\.css">/);
    assert.doesNotMatch(entryText, new RegExp(`/motion-api/design/raw/${id}`, 'i'));
    const notesRes = await f.app.request(`${preview}/share/design/${published.publication.slug}/notes.md`);
    assert.equal(notesRes.status, 200);
    assert.doesNotMatch(await notesRes.text(), /om_dpt_/);

    // 3. Moving the Design project to trash (or permanently removing its record) still allows the owner to stop the live public link.
    const designRow = f.pgClient.rows('design_projects').find(r => r.project_id === id)!;
    designRow.data = { ...(designRow.data as Record<string, unknown>), trashedAt: Date.now() };

    const stopTrashedRes = await f.app.request(route, { headers, method: 'DELETE' });
    assert.equal(stopTrashedRes.status, 200, await stopTrashedRes.clone().text());
    assert.equal((await f.app.request(published.url, { headers: { Accept: 'application/json' } })).status, 404);
  });
});

describe('Cloud API Entrypoint — Motion active-turn soft lock (OPEND-6424)', () => {
  const createProject = async (app: ReturnType<typeof createApiFixture>['app'], title: string) => {
    const response = await app.request('/motion-api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    assert.equal(response.status, 201);
    return (await response.json()) as { projectId: string };
  };
  const callPhase1 = (app: ReturnType<typeof createApiFixture>['app'], name: string, args: Record<string, unknown>) =>
    app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, arguments: args }),
    });

  it('rejects legacy motion_* write aliases while an agent turn is active', async () => {
    const activeTurns = new Map<string, { chatId: string; state: 'running' | 'waiting' }>();
    const { app } = createApiFixture({
      config: { AUTH_MODE: 'dev' },
      deps: { resolveActiveAgentTurn: async (_auth, projectId) => activeTurns.get(projectId) ?? null },
    });
    const project = await createProject(app, 'Alias Soft Lock');
    activeTurns.set(project.projectId, { chatId: 'chat-alias-1', state: 'running' });

    for (const name of ['motion_edit_project', 'openmotion_edit_project']) {
      const response = await callPhase1(app, name, { projectId: project.projectId, instruction: 'stale window' });
      assert.equal(response.status, 409, name);
      const body = (await response.json()) as { code: string; applied: boolean; details: { activeAgentTurn: unknown } };
      assert.equal(body.code, 'PROJECT_AGENT_ACTIVE', name);
      assert.equal(body.applied, false, name);
      assert.deepEqual(body.details.activeAgentTurn, { chatId: 'chat-alias-1', state: 'running' }, name);
    }

    // Read-only tools keep working under the same alias normalization.
    const read = await callPhase1(app, 'motion_get_project', { projectId: project.projectId });
    assert.equal(read.status, 200);

    activeTurns.clear();
    const unlocked = await callPhase1(app, 'motion_edit_project', { projectId: project.projectId, instruction: 'window B' });
    assert.notEqual(unlocked.status, 409);
  });

  it('fails closed with a retryable 503 when the active-turn lookup is unavailable', async () => {
    const { app } = createApiFixture({
      config: { AUTH_MODE: 'dev' },
      deps: {
        resolveActiveAgentTurn: async () => {
          throw new Error('connection terminated unexpectedly');
        },
      },
    });
    const project = await createProject(app, 'Unavailable Lookup');

    const response = await callPhase1(app, 'motion_edit_project', { projectId: project.projectId, instruction: 'stale window' });
    assert.equal(response.status, 503);
    const body = (await response.json()) as { code: string; retryable: boolean; applied: boolean };
    assert.equal(body.code, 'AGENT_TURN_CHECK_UNAVAILABLE');
    assert.equal(body.retryable, true);
    assert.equal(body.applied, false);

    // Read-only status polling stays fail-open so the Studio keeps rendering.
    const status = await app.request(`/motion-api/project/status?view=summary&projectId=${project.projectId}`);
    assert.equal(status.status, 200);
    assert.equal(((await status.json()) as { activeAgentTurn: unknown }).activeAgentTurn, null);

    // Project-writing asset actions fail closed the same way and never reach the dispatcher.
    for (const action of ['import_to_project', 'install_component']) {
      const assetResponse = await callPhase1(app, 'openmotion_assets_use', {
        action,
        projectId: project.projectId,
        assetId: 'asset-1',
        versionId: 'ver-1',
        name: 'hero-title',
      });
      assert.equal(assetResponse.status, 503, action);
      const assetBody = (await assetResponse.json()) as { code: string; retryable: boolean; applied: boolean };
      assert.equal(assetBody.code, 'AGENT_TURN_CHECK_UNAVAILABLE', action);
      assert.equal(assetBody.retryable, true, action);
      assert.equal(assetBody.applied, false, action);
    }
  });

  it('guards project-writing openmotion_assets_use actions while an agent turn is active', async () => {
    const activeTurns = new Map<string, { chatId: string; state: 'running' | 'waiting' }>();
    const { app } = createApiFixture({
      config: { AUTH_MODE: 'dev' },
      deps: { resolveActiveAgentTurn: async (_auth, projectId) => activeTurns.get(projectId) ?? null },
    });
    const project = await createProject(app, 'Assets Soft Lock');
    const projectRevision = async () =>
      (
        (await (
          await app.request(`/motion-api/project/status?view=summary&projectId=${project.projectId}`)
        ).json()) as { revision: string }
      ).revision;
    const revisionBefore = await projectRevision();
    activeTurns.set(project.projectId, { chatId: 'chat-assets-1', state: 'running' });

    // Studio's asset-library import and component install both commit project files, so both are locked.
    for (const [name, action] of [
      ['openmotion_assets_use', 'import_to_project'],
      ['motion_assets_use', 'import_to_project'],
      ['openmotion_assets_use', 'install_component'],
    ] as const) {
      const response = await callPhase1(app, name, {
        action,
        projectId: project.projectId,
        assetId: 'asset-1',
        versionId: 'ver-1',
        name: 'hero-title',
        requestId: 'req-assets-1',
      });
      assert.equal(response.status, 409, `${name}:${action}`);
      const body = (await response.json()) as { code: string; applied: boolean; details: { activeAgentTurn: unknown } };
      assert.equal(body.code, 'PROJECT_AGENT_ACTIVE', `${name}:${action}`);
      assert.equal(body.applied, false, `${name}:${action}`);
      assert.deepEqual(body.details.activeAgentTurn, { chatId: 'chat-assets-1', state: 'running' }, `${name}:${action}`);
    }
    assert.equal(await projectRevision(), revisionBefore, 'a blocked asset write must not change the project');

    // Asset actions that only read or generate stay available under the lock.
    const list = await callPhase1(app, 'openmotion_assets_use', { action: 'list' });
    assert.equal(list.status, 200);

    activeTurns.clear();
    const unlocked = await callPhase1(app, 'openmotion_assets_use', {
      action: 'import_to_project',
      projectId: project.projectId,
      assetId: 'asset-1',
      versionId: 'ver-1',
    });
    assert.notEqual(unlocked.status, 409);
  });
});

describe('Cloud API Entrypoint — Design Studio (OPEND-6489)', () => {
  const MAIN_ORIGIN = 'https://motion.example.test';
  const PREVIEW_ORIGIN = 'https://preview.example.test';
  const PROJECT_ID = '11111111-2222-4333-8444-555555555555';
  const OTHER_PROJECT_ID = '11111111-2222-4333-8444-666666666666';
  const designConfig = {
    AUTH_MODE: 'dev',
    APP_PUBLIC_ORIGIN: MAIN_ORIGIN,
    PREVIEW_PUBLIC_ORIGIN: PREVIEW_ORIGIN,
    APP_DATA_DIR: '/tmp/workspace-data',
  };

  it('serves project files only on the isolated preview origin with a token for that project', async () => {
    setGameShelfForTesting({} as never);
    try {
      const { app } = createApiFixture({ config: designConfig });
      const secret = resolvePreviewTokenSecret(makeConfig(designConfig));
      const raw = (projectId: string, token: string) =>
        `${PREVIEW_ORIGIN}/motion-api/design/raw/${projectId}/~t/${encodeURIComponent(token)}/index.html`;

      const forged = await app.request(raw(PROJECT_ID, 'om_dpt_forged.sig'));
      assert.equal(forged.status, 401);
      assert.equal(forged.headers.get('set-cookie'), null);
      const otherToken = signDesignPreviewToken({ projectId: OTHER_PROJECT_ID, workspaceId: PROJECT_ID, userId: PROJECT_ID }, secret).token;
      assert.equal((await app.request(raw(PROJECT_ID, otherToken))).status, 401, 'a token reads only its own project');
      const expired = signDesignPreviewToken({ projectId: PROJECT_ID, workspaceId: PROJECT_ID, userId: PROJECT_ID, nowMs: Date.now() - 2 * 3600_000 }, secret).token;
      assert.equal((await app.request(raw(PROJECT_ID, expired))).status, 401, 'an expired token is refused');

      // Thumbnail iframes (`?thumb=1`) get a sandboxed transparent HTML sentinel that posts
      // `om:thumb-auth-expired` to the parent instead of exposing raw 401 JSON in the card (OPEND-8724).
      const expiredThumb = await app.request(`${raw(PROJECT_ID, expired)}?rev=1&thumb=1`);
      assert.equal(expiredThumb.status, 401);
      assert.equal(expiredThumb.headers.get('set-cookie'), null);
      assert.match(expiredThumb.headers.get('content-type') ?? '', /^text\/html\b/i);
      assert.match(expiredThumb.headers.get('content-security-policy') ?? '', /sandbox allow-scripts/);
      assert.match(expiredThumb.headers.get('content-security-policy') ?? '', /default-src 'none'/);
      assert.match(expiredThumb.headers.get('content-security-policy') ?? '', /frame-ancestors https:\/\/motion\.example\.test/);
      const thumbBody = await expiredThumb.text();
      assert.match(thumbBody, /om:thumb-auth-expired/);
      assert.doesNotMatch(thumbBody, /UNAUTHORIZED/);

      const expiredThumbHead = await app.request(`${raw(PROJECT_ID, expired)}?thumb=1`, { method: 'HEAD' });
      assert.equal(expiredThumbHead.status, 401);
      assert.equal(await expiredThumbHead.text(), '');

      // The app origin never serves project pages, and the routes that need a headless browser or the person's own
      // computer stay deferred.
      for (const [method, url] of [
        ['GET', `/motion-api/design/raw/${PROJECT_ID}/index.html`],
        ['GET', `/motion-api/design/projects/${PROJECT_ID}/comments/${OTHER_PROJECT_ID}/preview`],
        ['POST', `/motion-api/design/projects/${PROJECT_ID}/verify`],
        ['POST', '/motion-api/design/import'],
      ] as const) {
        const res = await app.request(`${MAIN_ORIGIN}${url}`, { method });
        assert.equal(res.status, 501, `expected 501 for ${method} ${url}`);
        assert.equal(((await res.json()) as { code: string }).code, 'FEATURE_DEFERRED_P2');
      }
      // Project routes the cloud serves go to the per-person service (the bridge needs the native request here).
      for (const [method, url] of [
        ['GET', '/motion-api/design/projects'],
        ['POST', `/motion-api/design/projects/${PROJECT_ID}/write`],
        ['POST', `/motion-api/design/projects/${PROJECT_ID}/import-asset`],
        ['GET', `/motion-api/design/projects/${PROJECT_ID}/comments`],
        ['PATCH', `/motion-api/design/projects/${PROJECT_ID}/comments/${OTHER_PROJECT_ID}`],
        ['POST', `/motion-api/design/projects/${PROJECT_ID}/export`],
        ['GET', `/motion-api/design/projects/${PROJECT_ID}/exports/${OTHER_PROJECT_ID}`],
      ] as const) {
        const res = await app.request(`${MAIN_ORIGIN}${url}`, { method });
        assert.equal(res.status, 503, `expected the bridge for ${method} ${url}`);
        assert.equal(((await res.json()) as { code: string }).code, 'CLOUD_BRIDGE_UNAVAILABLE');
      }
    } finally {
      setGameShelfForTesting(undefined);
    }
  });

  it('serves bundled Design catalog routes and template thumbnails without auth', async () => {
    const { app } = createApiFixture({ config: designConfig });
    const templatesRes = await app.request(`${MAIN_ORIGIN}/motion-api/design/catalog/templates?limit=1`);
    assert.equal(templatesRes.status, 200);
    const templatesBody = (await templatesRes.json()) as {
      items: Array<{ id: string; entry: string; previewUrl: string }>;
      nextCursor: string | null;
    };
    assert.equal(templatesBody.items.length, 1);
    assert.ok(templatesBody.nextCursor, 'catalog pagination returns nextCursor when more templates exist');
    const first = templatesBody.items[0]!;

    const skillsRes = await app.request(`${MAIN_ORIGIN}/motion-api/design/catalog/skills`);
    assert.equal(skillsRes.status, 200);
    const skillsBody = (await skillsRes.json()) as { skills: unknown[] };
    assert.ok(skillsBody.skills.length > 0);

    const previewRes = await app.request(`${MAIN_ORIGIN}${first.previewUrl}?thumb=1`);
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.headers.get('access-control-allow-origin'), '*');
    assert.match(previewRes.headers.get('content-security-policy') ?? '', /sandbox allow-scripts/);
    assert.match(await previewRes.text(), /data-om-thumb-guard/);

    const brandsRes = await app.request(`${MAIN_ORIGIN}/motion-api/brand-kits/catalog`);
    assert.equal(brandsRes.status, 200);
    const brandsBody = (await brandsRes.json()) as { entries: unknown[] };
    assert.ok(brandsBody.entries.length > 0);
  });

  it('decouples Design/Game projectIds from jobs.project_id FK while preserving attribution and OAuth ownership checks', async (t) => {
    const fixture = createApiFixture({ config: { AUTH_MODE: 'dev' } });
    const { app, config, pgClient, authStore, queues } = fixture;
    t.mock.method(queues, 'enqueueMediaGenerate', async () => undefined);
    const userId = config.DEV_USER_ID;
    const otherUserId = randomUUID();
    const workspaceId = config.DEV_WORKSPACE_ID;

    const designUuid = randomUUID();
    const otherDesignUuid = randomUUID();
    const gameUuid = randomUUID();

    pgClient.seed('design_projects', {
      workspace_id: workspaceId,
      user_id: userId,
      project_id: designUuid,
      data: { id: designUuid, scenario: 'deck', title: 'Q4 Deck' },
    });
    pgClient.seed('design_projects', {
      workspace_id: workspaceId,
      user_id: otherUserId,
      project_id: otherDesignUuid,
      data: { id: otherDesignUuid, scenario: 'prototype', title: 'Other User Proto' },
    });
    pgClient.seed('games', {
      workspace_id: workspaceId,
      user_id: userId,
      game_id: gameUuid,
      version: 1,
      data: { id: gameUuid, title: 'Neon Runner' },
    });

    const createMotionRes = await app.request('/motion-api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Motion Project' }),
    });
    assert.equal(createMotionRes.status, 201);
    const { projectId: motionUuid } = (await createMotionRes.json()) as { projectId: string };

    const callSessionGenerate = (args: Record<string, unknown>) =>
      app.request('/motion-api/phase1/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'openmotion_assets_use', arguments: { action: 'generate', ...args } }),
      });

    // 1. Session caller with Design UUID -> jobs.project_id is null, input_payload carries design/ppt + workId
    const designRes = await callSessionGenerate({
      requestId: 'req-design-media-1',
      model: 'opendesign:mock-image-1',
      modality: 'image',
      prompt: 'Hero slide illustration',
      projectId: designUuid,
    });
    assert.equal(designRes.status, 200, await designRes.clone().text());
    const designJob = pgClient.rows('jobs').find((row) => row.request_id === 'req-design-media-1');
    assert.ok(designJob);
    assert.equal(designJob.project_id, null);
    const designPayload = designJob.input_payload as Record<string, unknown>;
    assert.equal(designPayload.workId, designUuid);
    assert.equal(designPayload.studio, 'design');
    assert.equal(designPayload.workType, 'ppt');

    // 2. Session caller with Cloud Game UUID -> jobs.project_id is null, input_payload carries game + workId
    const gameRes = await callSessionGenerate({
      requestId: 'req-game-media-1',
      model: 'opendesign:mock-image-1',
      modality: 'image',
      prompt: 'Boss sprite sheet',
      projectId: gameUuid,
    });
    assert.equal(gameRes.status, 200, await gameRes.clone().text());
    const gameJob = pgClient.rows('jobs').find((row) => row.request_id === 'req-game-media-1');
    assert.ok(gameJob);
    assert.equal(gameJob.project_id, null);
    const gamePayload = gameJob.input_payload as Record<string, unknown>;
    assert.equal(gamePayload.workId, gameUuid);
    assert.equal(gamePayload.studio, 'game');
    assert.equal(gamePayload.workType, 'game');

    // 3. Session caller with Motion UUID -> jobs.project_id retains motionUuid
    const motionRes = await callSessionGenerate({
      requestId: 'req-motion-media-1',
      model: 'opendesign:mock-image-1',
      modality: 'image',
      prompt: 'Title card background',
      projectId: motionUuid,
    });
    assert.equal(motionRes.status, 200, await motionRes.clone().text());
    const motionJob = pgClient.rows('jobs').find((row) => row.request_id === 'req-motion-media-1');
    assert.ok(motionJob);
    assert.equal(motionJob.project_id, motionUuid);
    const motionPayload = motionJob.input_payload as Record<string, unknown>;
    assert.equal(motionPayload.workId, motionUuid);
    assert.equal(motionPayload.studio, 'motion');
    assert.equal(motionPayload.workType, 'motion');

    // 4. OAuth MCP caller: own Design UUID succeeds; another user's Design UUID is rejected with PROJECT_NOT_FOUND
    authStore.seedWorkspace({ userId, workspaceId, email: 'owner@example.test', displayName: 'Owner' });
    const rawAccessToken = `om_oat_${'d'.repeat(40)}`;
    await authStore.createOAuthToken({
      clientId: 'oauth-design-media',
      userId,
      workspaceId,
      accessTokenHash: createHash('sha256').update(rawAccessToken).digest('hex'),
      refreshTokenHash: null,
      scope: DEFAULT_PAT_SCOPES.join(' '),
      resource: `${config.APP_PUBLIC_ORIGIN}/mcp`,
      accessExpiresAt: new Date(Date.now() + 3600_000),
      refreshExpiresAt: null,
    });
    const mcpHeaders = {
      Authorization: `Bearer ${rawAccessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    const initRes = await app.request('/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'design-media-test', version: '1.0.0' } },
      }),
    });
    assert.equal(initRes.status, 200);
    const mcpSessionId = initRes.headers.get('mcp-session-id');
    assert.ok(mcpSessionId);

    const callOAuthGenerate = async (id: number, args: Record<string, unknown>) => {
      const res = await app.request('/mcp', {
        method: 'POST',
        headers: { ...mcpHeaders, 'Mcp-Session-Id': mcpSessionId },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name: 'openmotion_assets_use', arguments: { action: 'generate', ...args } },
        }),
      });
      return (await res.json()) as { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
    };

    const ownOAuth = await callOAuthGenerate(2, {
      requestId: 'req-oauth-design-own-1',
      model: 'opendesign:mock-image-1',
      modality: 'image',
      prompt: 'Cover illustration',
      projectId: designUuid,
    });
    assert.equal(ownOAuth.result?.isError, undefined, JSON.stringify(ownOAuth));
    const ownOAuthJob = pgClient.rows('jobs').find((row) => row.request_id === 'req-oauth-design-own-1');
    assert.ok(ownOAuthJob);
    assert.equal(ownOAuthJob.project_id, null);
    assert.equal((ownOAuthJob.input_payload as Record<string, unknown>).workId, designUuid);
    assert.equal((ownOAuthJob.input_payload as Record<string, unknown>).studio, 'design');
    assert.equal((ownOAuthJob.input_payload as Record<string, unknown>).workType, 'ppt');

    const otherOAuth = await callOAuthGenerate(3, {
      requestId: 'req-oauth-design-other-1',
      model: 'opendesign:mock-image-1',
      modality: 'image',
      prompt: 'Unauthorized cover',
      projectId: otherDesignUuid,
    });
    assert.equal(otherOAuth.result?.isError, true);
    assert.match(JSON.stringify(otherOAuth.result), /PROJECT_NOT_FOUND/);
    assert.equal(pgClient.rows('jobs').find((row) => row.request_id === 'req-oauth-design-other-1'), undefined);
  });

  it('propagates trusted synthetic markers through media job admission to suppress P0 persistence metrics while ignoring untrusted markers', async (t) => {
    resetMetricsForTests();
    const probeToken = 'prod-synthetic-probe-token-0123456789';
    const { app, db, pgClient, authStore, gateway, config, storage, library, eventBus } = createApiFixture({
      config: {
        APP_DEPLOYMENT_MODE: 'cloud',
        APP_TRACKING_ENV: 'production',
        AUTH_MODE: 'oidc',
        PAT_AUTH_ENABLED: 'false',
        MODEL_GATEWAY_MODE: 'opendesign',
        OPENDESIGN_INTERNAL_API_TOKEN: 'test-internal-token-1234567890123456',
        PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test',
        SYNTHETIC_PROBE_TOKEN: probeToken,
      },
      deps: {
        amrIdentity: {
          isOneTapConfigured: () => false,
          verifyAndEnrichAuthContext: async (_store: unknown, auth: AuthContext) => auth,
          lookupIdentity: async (oidcSub: string) => ({
            kind: 'ok',
            data: { active: true, authUserId: oidcSub, appUserId: oidcSub },
          }),
        } as never,
      },
    });
    authStore.seedWorkspace({
      userId: config.DEV_USER_ID,
      workspaceId: config.DEV_WORKSPACE_ID,
      oidcSub: 'synthetic-probe-user',
      role: 'owner',
      slug: 'dev-workspace',
      name: 'Local Dev Workspace',
    });
    const session = await createBrowserSession(authStore, {
      userId: config.DEV_USER_ID,
      workspaceId: config.DEV_WORKSPACE_ID,
    });
    const authHeaders = {
      'Content-Type': 'application/json',
      Origin: config.APP_PUBLIC_ORIGIN,
      Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
      'x-forwarded-for': '203.0.113.10',
    };
    t.mock.method(library, 'put', async () => {
      throw new Error('Simulated Shelf outage during save');
    });

    const getMetricValue = async (name: string, labels: Record<string, string>) => {
      const families = await metricsRegistry.getMetricsAsJSON();
      const family = families.find((f) => f.name === name);
      return family?.values.find((entry) =>
        Object.entries(labels).every(([k, v]) => entry.labels[k] === v),
      )?.value;
    };

    const worker = {
      db,
      storage,
      library,
      eventBus,
      gateway,
      logger: SILENT_LOGGER,
      workerId: 'media-synthetic-test',
      product: 'opendesign',
      surface: 'cloud',
      generateThumbnailBuffer: async () => null,
    };

    // 1) Trusted synthetic request via /motion-api/models/generate sets inputPayload.isSynthetic=true and suppresses P0 metrics.
    const trustedModelsRes = await app.request(modelsGeneratePath, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'x-od-synthetic': '1',
        'x-od-synthetic-token': probeToken,
      },
      body: JSON.stringify({
        modality: 'image',
        model: 'opendesign:mock-image-1',
        prompt: 'Trusted synthetic probe via REST',
        requestId: 'synthetic-trusted-rest-1',
      }),
    });
    assert.equal(trustedModelsRes.status, 202);
    const { job: { id: trustedRestJobId } } = (await trustedModelsRes.json()) as { job: { id: string } };
    const trustedRestRow = pgClient.rows('jobs').find((row) => row.id === trustedRestJobId);
    assert.equal((trustedRestRow?.input_payload as Record<string, unknown>)?.isSynthetic, true);

    await assert.rejects(
      processMediaGenerateJob(worker, 'generate_media', { jobId: trustedRestJobId, workspaceId: config.DEV_WORKSPACE_ID }),
      /Simulated Shelf outage during save/,
    );
    assert.equal(
      await getMetricValue('opengame_media_asset_persist_total', {
        outcome: 'failed_exhausted',
        failure_code: 'storage_failed',
        product: 'opendesign',
        surface: 'cloud',
        stability_module: 'multimodal',
      }),
      undefined,
    );
    assert.equal(
      await getMetricValue('opengame_media_save_pending_consecutive_failures', {
        product: 'opendesign',
        surface: 'cloud',
      }),
      undefined,
    );

    // 2) Trusted synthetic request via /motion-api/phase1/call (openmotion_assets_use) also propagates isSynthetic=true.
    const trustedPhase1Res = await app.request(phaseOneCallPath, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'x-od-synthetic': '1',
        'x-od-synthetic-token': probeToken,
      },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: {
          action: 'generate',
          modality: 'image',
          model: 'opendesign:mock-image-1',
          prompt: 'Trusted synthetic probe via phase1',
          requestId: 'synthetic-trusted-phase1-1',
        },
      }),
    });
    assert.equal(trustedPhase1Res.status, 200);
    const { job: { id: trustedPhase1JobId } } = (await trustedPhase1Res.json()) as { job: { id: string } };
    const trustedPhase1Row = pgClient.rows('jobs').find((row) => row.id === trustedPhase1JobId);
    assert.equal((trustedPhase1Row?.input_payload as Record<string, unknown>)?.isSynthetic, true);

    // 3) Untrusted proxied request with spoofed header & body markers MUST NOT set isSynthetic and MUST record P0 failure metrics.
    const untrustedRes = await app.request(modelsGeneratePath, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'x-od-synthetic': '1',
        'x-od-synthetic-token': 'wrong-token-value-00000000000000',
      },
      body: JSON.stringify({
        modality: 'image',
        model: 'opendesign:mock-image-1',
        prompt: 'Untrusted spoofed synthetic request',
        requestId: 'synthetic-untrusted-rest-1',
        isSynthetic: true,
        is_synthetic: 1,
      }),
    });
    assert.equal(untrustedRes.status, 202);
    const { job: { id: untrustedJobId } } = (await untrustedRes.json()) as { job: { id: string } };
    const untrustedRow = pgClient.rows('jobs').find((row) => row.id === untrustedJobId);
    assert.equal((untrustedRow?.input_payload as Record<string, unknown>)?.isSynthetic, undefined);

    await assert.rejects(
      processMediaGenerateJob(worker, 'generate_media', { jobId: untrustedJobId, workspaceId: config.DEV_WORKSPACE_ID }),
      /Simulated Shelf outage during save/,
    );
    assert.equal(
      await getMetricValue('opengame_media_asset_persist_total', {
        outcome: 'failed_exhausted',
        failure_code: 'storage_failed',
        product: 'opendesign',
        surface: 'cloud',
        stability_module: 'multimodal',
      }),
      1,
    );
    assert.equal(
      await getMetricValue('opengame_media_save_pending_consecutive_failures', {
        product: 'opendesign',
        surface: 'cloud',
      }),
      1,
    );
  });

  it('stays deferred without the isolated preview origin', async () => {
    setGameShelfForTesting({} as never);
    try {
      const { app } = createApiFixture({ config: { ...designConfig, PREVIEW_PUBLIC_ORIGIN: undefined } });
      const res = await app.request(`${MAIN_ORIGIN}/motion-api/design/projects`);
      assert.equal(res.status, 501);
      assert.equal(((await res.json()) as { code: string }).code, 'FEATURE_DEFERRED_P2');
    } finally {
      setGameShelfForTesting(undefined);
    }
  });
});
