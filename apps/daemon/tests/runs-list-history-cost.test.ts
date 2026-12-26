// `GET /api/runs?projectId` is polled by the Home entry rail, one request per
// recent project. It must stay cheap however long the project's event history
// is, so it answers from each Run's state and leaves the event journal, and the
// diagnostics computed from it, to `GET /api/runs/:id`.

import http from 'node:http';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  closeDatabase,
  ensureWorkspaceProject,
  getWorkspaceProject,
  getWorkspaceProjectByProjectId,
  insertProject,
  openDatabase,
} from '../src/db.js';
import { registerRunRoutes } from '../src/routes/runs.js';
import { createChatRunService } from '../src/runtimes/runs.js';
import { connectorService } from '../src/connectors/service.js';

let server: http.Server | null = null;
let tempDir: string | null = null;

afterEach(async () => {
  vi.restoreAllMocks();
  if (server) {
    const toClose = server;
    server = null;
    await new Promise<void>((resolve) => toClose.close(() => resolve()));
  }
  closeDatabase();
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  tempDir = null;
});

const PROJECT = 'p-run-list-history';

function createRuns(dataDir: string) {
  return createChatRunService({
    createSseResponse: () => ({ send: () => true, end() {}, cleanup() {} }),
    createSseErrorPayload: (code: string, message: string) => ({ error: { code, message } }),
    // The existing JS-inferred service option defaults to null.
    runsLogDir: path.join(dataDir, 'runs') as unknown as null,
  });
}

/** One finished Run on disk, then a daemon that has only its data directory. */
async function startServerAfterRestart() {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'od-runs-history-cost-'));
  const db = openDatabase(tempDir);
  const now = Date.now();
  insertProject(db, { id: PROJECT, name: PROJECT, createdAt: now, updatedAt: now });

  const before = createRuns(tempDir);
  const run = before.create({ projectId: PROJECT, agentId: 'claude' }) as any;
  before.emit(run, 'agent', { type: 'text_delta', delta: 'hello' });
  before.finish(run, 'succeeded', 0, null);
  await run.eventsLogFinalFlush;

  const app = express();
  app.use(express.json());
  registerRunRoutes(app, {
    db,
    design: {
      runs: createRuns(tempDir),
      analytics: { capture: () => {} },
      getAppVersion: () => 'test',
    },
    http: {
      createSseResponse: () => ({ send() {}, end() {}, cleanup() {} }),
      sendApiError: (res: any, status: number, code: string, message: string) =>
        res.status(status).json({ error: { code, message } }),
    },
    paths: { PROJECTS_DIR: tempDir, RUNTIME_DATA_DIR: tempDir },
    agents: { detectAgents: async () => [], getAgentDef: () => null },
    chat: { startChatRun: async () => undefined },
    byokCredentials: { has: async () => false },
    lifecycle: { isDaemonShuttingDown: () => false },
    plugins: {
      connectorService,
      detectSkillPluginCandidateOnRunSuccess: () => {},
      firePipelineForRun: () => {},
      loadPluginRegistryView: async () => ({} as any),
      renderPluginBriefTemplate: (template: string) => template,
    },
    telemetry: {
      reportRunCompletionTelemetryFallback: () => {},
      resolveRunProjectKindForAnalytics: () => null,
      runArtifactBaselines: { take: () => undefined },
      runRetryEventsForAnalytics: () => [],
    },
    messages: {
      pinAssistantMessageOnRunCreate: () => ({ ok: true }),
      reconcileAssistantMessageOnRunEnd: () => {},
    },
    amrWorkspaceScope: { isSignedIn: () => false },
    projectStore: {
      getWorkspaceProject,
      getWorkspaceProjectByProjectId,
      ensureWorkspaceProject: (dbArg: any, input: any) => ensureWorkspaceProject(dbArg, input),
    },
  } as any);
  const created = http.createServer(app);
  server = created;
  await new Promise<void>((resolve) => created.listen(0, '127.0.0.1', resolve));
  const address = created.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { baseUrl: `http://127.0.0.1:${port}`, runId: run.id as string };
}

describe('GET /api/runs after a daemon restart', () => {
  it('lists the project without its event journals and serves diagnostics per run', async () => {
    const { baseUrl, runId } = await startServerAfterRestart();
    const readFileSync = vi.spyOn(fs, 'readFileSync');
    const journalReads = () => readFileSync.mock.calls
      .filter(([file]) => String(file).endsWith('events.jsonl'));

    const list = (await (await fetch(`${baseUrl}/api/runs?projectId=${PROJECT}`)).json()) as any;
    expect(journalReads()).toEqual([]);
    expect(list.runs).toMatchObject([{ id: runId, status: 'succeeded' }]);
    expect(list.runs[0]).not.toHaveProperty('executionDiagnostics');

    const single = (await (await fetch(`${baseUrl}/api/runs/${runId}`)).json()) as any;
    expect(single.executionDiagnostics).toMatchObject({ eventStreamCompleteness: 'complete' });
    expect(journalReads()).toHaveLength(1);
  });
});
