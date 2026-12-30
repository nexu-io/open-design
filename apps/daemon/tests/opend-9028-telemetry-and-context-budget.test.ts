import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  contextBudgetAnalyticsFromDiagnostic,
  summarizeRunDiagnosticsForAnalytics,
} from '../src/run-diagnostics.js';
import { reconcileDurableRunTerminals } from '../src/runtimes/run-terminal-reconciliation.js';
import { createChatRunService } from '../src/runtimes/runs.js';
import { createRunAnalyticsLifecycle } from '../src/services/run-analytics-lifecycle.js';
import { sanitizeTracertProperties } from '../src/tracert.js';
import { startServer } from '../src/server.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_ACP_CLI = path.join(HERE, 'fixtures', 'fake-acp-handshake-cli.mjs');

describe('OPEND-9028 diagnostics & Tracert canonical error_code backfill', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('folds context_budget_v1 alongside prompt_budget_v1 without overwriting either', () => {
    const summary = summarizeRunDiagnosticsForAnalytics({
      events: [
        {
          event: 'diagnostic',
          data: {
            type: 'context_budget_v1',
            contextCompacted: true,
            contextBudgetAction: 'session_reset_and_compacted',
            estimatedTokensBefore: 145_000,
            estimatedTokensAfter: 42_000,
            budgetTokens: 96_000,
          },
        },
        {
          event: 'agent',
          data: {
            type: 'diagnostic',
            name: 'prompt_budget_v1',
            schemaVersion: 1,
            frameBytes: 130_000,
            promptBytes: 126_000,
            promptTokenEstimate: 42_000,
            tokenEstimateMethod: 'utf8_bytes_div_3_ceil_v1',
            sessionMode: 'new',
            modelId: 'claude-sonnet-4-5',
            contextWindowSource: 'model_metadata',
            contextWindowTokens: 200_000,
            priorSessionUsageSource: 'unknown',
          },
        },
      ],
      exitCode: 0,
      signal: null,
    });

    expect(summary.prompt_budget_version).toBe('prompt_budget_v1');
    expect(summary.prompt_token_estimate).toBe(42_000);
    expect(summary.context_compacted).toBe(true);
    expect(summary.context_budget_action).toBe('session_reset_and_compacted');
    expect(summary.context_estimated_tokens_before).toBe(145_000);
    expect(summary.context_estimated_tokens_after).toBe(42_000);
    expect(summary.context_budget_tokens).toBe(96_000);

    const sanitized = sanitizeTracertProperties(summary as unknown as Record<string, unknown>);
    expect(sanitized.context_compacted).toBe(true);
    expect(sanitized.context_budget_action).toBe('session_reset_and_compacted');
    expect(contextBudgetAnalyticsFromDiagnostic({ type: 'other' })).toBeNull();
  });

  it.each([
    {
      name: 'AMR insufficient wallet balance overrides AGENT_EXECUTION_FAILED',
      agentId: 'amr',
      rawErrorCode: 'AGENT_EXECUTION_FAILED',
      errorMessage: 'json-rpc id 4: opencode event stream: insufficient wallet balance',
      expectedErrorCode: 'AMR_INSUFFICIENT_BALANCE',
      expectedCategory: 'insufficient_balance',
    },
    {
      name: 'hard quota overrides RATE_LIMITED to QUOTA_EXCEEDED',
      agentId: 'amr',
      rawErrorCode: 'RATE_LIMITED',
      errorMessage: 'RESOURCE_EXHAUSTED (code 429): Individual quota reached.',
      expectedErrorCode: 'QUOTA_EXCEEDED',
      expectedCategory: 'rate_limit',
    },
    {
      name: 'auth failure overrides TRANSPORT to AMR_AUTH_REQUIRED on amr',
      agentId: 'amr',
      rawErrorCode: 'TRANSPORT',
      errorMessage: 'API request failed with status 401: unauthenticated',
      expectedErrorCode: 'AMR_AUTH_REQUIRED',
      expectedCategory: 'auth',
    },
    {
      name: 'auth failure overrides AGENT_EXECUTION_FAILED to AGENT_AUTH_REQUIRED on local CLI',
      agentId: 'claude',
      rawErrorCode: 'AGENT_EXECUTION_FAILED',
      errorMessage: 'Invalid API key · Please run /login',
      expectedErrorCode: 'AGENT_AUTH_REQUIRED',
      expectedCategory: 'auth',
    },
    {
      name: 'prompt_too_large overrides UPSTREAM_UNAVAILABLE to AGENT_PROMPT_TOO_LARGE',
      agentId: 'byok-opencode',
      rawErrorCode: 'UPSTREAM_UNAVAILABLE',
      errorMessage: '[code=request_too_large] request body exceeds configured limit',
      expectedErrorCode: 'AGENT_PROMPT_TOO_LARGE',
      expectedCategory: 'prompt_too_large',
    },
  ])(
    'live run_finished telemetry backfills canonical error_code: $name',
    async ({ agentId, rawErrorCode, errorMessage, expectedErrorCode, expectedCategory }) => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'od-9028-live-'));
      const db = new Database(':memory:');
      try {
        const runs = createChatRunService({
          createSseResponse: () => ({ send: vi.fn(), end: vi.fn(), cleanup: vi.fn() }),
          createSseErrorPayload: (code: string, message: string) => ({ error: { code, message } }),
          runsLogDir: tmpDir,
        } as never);
        const captured: Array<{ eventName: string; properties: Record<string, unknown> }> = [];
        let resolveFinished: () => void = () => {};
        const finishedPromise = new Promise<void>((resolve) => {
          resolveFinished = resolve;
        });

        const lifecycle = createRunAnalyticsLifecycle({
          db,
          design: {
            runs: runs as never,
            analytics: {
              capture: (args) => {
                captured.push({
                  eventName: args.eventName,
                  properties: sanitizeTracertProperties(args.properties),
                });
                if (args.eventName === 'run_finished') resolveFinished();
                return { status: 'queued', acknowledgement: 'local_buffer', errorType: null };
              },
            },
            getAppVersion: () => '0.27.4',
          },
          paths: { PROJECTS_DIR: tmpDir, RUNTIME_DATA_DIR: tmpDir },
          agents: { detectAgents: async () => [] },
          telemetry: {
            reportRunCompletionTelemetryFallback: () => {},
            resolveRunProjectKindForAnalytics: () => 'prototype',
            runArtifactBaselines: { take: () => undefined } as never,
            runRetryEventsForAnalytics: () => [],
          },
        });

        const run = runs.create({ projectId: null, conversationId: null, agentId });
        lifecycle.install({
          run: run as never,
          body: { agentId, message: 'hello', currentPrompt: 'hello' },
          requestAnalyticsContext: { deviceId: 'dev-9028', sessionId: 'sess-9028', clientType: 'desktop' } as never,
        });
        runs.emit(run, 'diagnostic', {
          type: 'context_budget_v1',
          contextCompacted: true,
          contextBudgetAction: 'compacted',
          estimatedTokensBefore: 140_000,
          estimatedTokensAfter: 50_000,
          budgetTokens: 96_000,
        });
        runs.emit(run, 'error', {
          message: errorMessage,
          error: { code: rawErrorCode, message: errorMessage, retryable: false },
        });
        runs.finish(run, 'failed', 1, null);
        await finishedPromise;

        const finishEvent = captured.find((ev) => ev.eventName === 'run_finished');
        expect(finishEvent).toBeDefined();
        expect(finishEvent!.properties.error_code).toBe(expectedErrorCode);
        expect(finishEvent!.properties.failure_category).toBe(expectedCategory);
        expect(finishEvent!.properties.context_compacted).toBe(true);
        expect(finishEvent!.properties.context_budget_action).toBe('compacted');
      } finally {
        db.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  );

  it('restart reconciliation replay backfills canonical error_code on durable failed runs', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'od-9028-reconcile-'));
    const db = new Database(':memory:');
    try {
      db.exec(`
        CREATE TABLE messages (
          id TEXT PRIMARY KEY,
          run_id TEXT,
          run_status TEXT,
          ended_at INTEGER,
          cancel_origin TEXT,
          events_json TEXT
        )
      `);
      const runId = 'run_reconcile_9028';
      const runDir = path.join(tmpDir, runId);
      fs.mkdirSync(runDir, { recursive: true });
      const now = Date.now();
      fs.writeFileSync(
        path.join(runDir, 'state.json'),
        JSON.stringify({
          schemaVersion: 1,
          id: runId,
          projectId: 'p1',
          conversationId: 'c1',
          assistantMessageId: null,
          agentId: 'amr',
          status: 'failed',
          exitCode: 1,
          signal: null,
          error: 'json-rpc id 4: opencode event stream: insufficient wallet balance',
          errorCode: 'AGENT_EXECUTION_FAILED',
          createdAt: now - 5_000,
          updatedAt: now - 1_000,
          analyticsRecovery: {
            context: { deviceId: 'dev-1', sessionId: 'sess-1', clientType: 'desktop' },
            properties: {
              page_name: 'chat_panel',
              area: 'chat_panel',
              run_id: runId,
            },
            insertId: 'ins-9028',
          },
        }),
      );
      fs.writeFileSync(
        path.join(runDir, 'events.jsonl'),
        `${JSON.stringify({
          id: 1,
          event: 'error',
          data: {
            message: 'json-rpc id 4: opencode event stream: insufficient wallet balance',
            error: {
              code: 'AGENT_EXECUTION_FAILED',
              message: 'json-rpc id 4: opencode event stream: insufficient wallet balance',
              retryable: false,
            },
          },
          timestamp: now - 1_000,
        })}\n`,
      );

      const replayed: Array<{ eventName: string; properties: Record<string, unknown> }> = [];
      const res = await reconcileDurableRunTerminals({
        analytics: {
          capture: (args) => {
            replayed.push({
              eventName: args.eventName,
              properties: sanitizeTracertProperties(args.properties),
            });
            return { status: 'queued', acknowledgement: 'local_buffer', errorType: null };
          },
        },
        appVersion: '0.27.4',
        db,
        reportLangfuse: () => ({
          langfuse_expected: false,
          langfuse_delivery_status: 'not_expected',
          langfuse_attempt_count: 0,
        }),
        runsLogDir: tmpDir,
      });

      expect(res.analyticsReplayed).toBe(1);
      expect(replayed).toHaveLength(1);
      expect(replayed[0]!.properties.error_code).toBe('AMR_INSUFFICIENT_BALANCE');
      expect(replayed[0]!.properties.failure_category).toBe('insufficient_balance');
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('OPEND-9028 daemon server pre-send context budget & canonical ACP error wiring', () => {
  const originalEnv: Record<string, string | undefined> = {
    PATH: process.env.PATH,
    OD_AGENT_HOME: process.env.OD_AGENT_HOME,
    OD_NEXT_STRATEGY_ROLLOUT: process.env.OD_NEXT_STRATEGY_ROLLOUT,
    POSTHOG_KEY: process.env.POSTHOG_KEY,
    POSTHOG_HOST: process.env.POSTHOG_HOST,
    LANGFUSE_PUBLIC_KEY: process.env.LANGFUSE_PUBLIC_KEY,
    LANGFUSE_SECRET_KEY: process.env.LANGFUSE_SECRET_KEY,
    LANGFUSE_BASE_URL: process.env.LANGFUSE_BASE_URL,
    OPEN_DESIGN_TELEMETRY_RELAY_URL: process.env.OPEN_DESIGN_TELEMETRY_RELAY_URL,
  };
  let started: { url: string; server: Server; shutdown?: () => Promise<void> | void } | null = null;
  let binDir: string | null = null;
  let agentHomeDir = '';

  afterEach(async () => {
    await Promise.resolve(started?.shutdown?.());
    if (started?.server) {
      await new Promise<void>((resolve) => started?.server.close(() => resolve()));
    }
    started = null;
    if (binDir) await rm(binDir, { recursive: true, force: true });
    binDir = null;
    if (agentHomeDir) await rm(agentHomeDir, { recursive: true, force: true });
    agentHomeDir = '';
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  async function setupFakeKimiServer(
    opts: { promptErrorMessage?: string; odNextStrategyMode?: 'off' | 'active' } = {},
  ) {
    agentHomeDir = await mkdtemp(path.join(os.tmpdir(), 'od-9028-home-'));
    binDir = await mkdtemp(path.join(os.tmpdir(), 'od-9028-bin-'));
    const logPath = path.join(binDir, 'invocations.jsonl');
    const bin = path.join(binDir, 'kimi');
    const lines = [
      '#!/bin/sh',
      `export FAKE_ACP_INVOCATION_LOG=${JSON.stringify(logPath)}`,
      'export FAKE_ACP_CLI_VERSION="0.38.0"',
      ...(opts.promptErrorMessage
        ? [`export FAKE_ACP_PROMPT_ERROR_MESSAGE=${JSON.stringify(opts.promptErrorMessage)}`]
        : []),
      `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE_ACP_CLI)} "$@"`,
      '',
    ];
    await writeFile(bin, lines.join('\n'), 'utf8');
    await chmod(bin, 0o755);

    process.env.OD_AGENT_HOME = agentHomeDir;
    process.env.OD_NEXT_STRATEGY_ROLLOUT = opts.odNextStrategyMode ?? 'off';
    process.env.PATH = [binDir, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter);
    delete process.env.POSTHOG_KEY;
    delete process.env.POSTHOG_HOST;
    delete process.env.LANGFUSE_PUBLIC_KEY;
    delete process.env.LANGFUSE_SECRET_KEY;
    delete process.env.LANGFUSE_BASE_URL;
    delete process.env.OPEN_DESIGN_TELEMETRY_RELAY_URL;

    started = (await startServer({ port: 0, returnServer: true })) as typeof started;
    await fetch(`${started!.url}/api/app-config`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agentId: 'kimi',
        odNextStrategyMode: opts.odNextStrategyMode ?? 'off',
        telemetry: { metrics: false, content: false, artifactManifest: false },
        privacyDecisionAt: Date.now(),
      }),
    });
    await fetch(`${started!.url}/api/agents`);

    const projectId = `proj_9028_${randomUUID().replace(/-/g, '')}`;
    const headers = {
      'content-type': 'application/json',
      'x-od-workspace-id': `ws_${projectId}`,
      'x-od-workspace-type': 'personal',
      'x-od-workspace-member-id': `mem_${projectId}`,
      'x-od-workspace-role': 'owner',
    };
    const projRes = await fetch(`${started!.url}/api/projects`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: projectId,
        name: 'OPEND-9028 test',
        metadata: { kind: 'prototype' },
        skipDiscoveryBrief: true,
      }),
    });
    const { conversationId } = (await projRes.json()) as { conversationId: string };
    return { url: started!.url, projectId, conversationId, headers, logPath };
  }

  async function waitForRun(url: string, runId: string, headers: Record<string, string>) {
    const start = Date.now();
    while (Date.now() - start < 15_000) {
      const resp = await fetch(`${url}/api/runs/${encodeURIComponent(runId)}`, { headers });
      const data = (await resp.json()) as {
        id: string;
        status: string;
        error: string | null;
        errorCode: string | null;
        eventsLogPath: string;
      };
      if (data.status === 'failed' || data.status === 'succeeded' || data.status === 'canceled') {
        return data;
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    throw new Error(`run ${runId} timed out`);
  }

  it('rejects an oversized single user prompt pre-spawn with AGENT_PROMPT_TOO_LARGE and never spawns child', async () => {
    const { url, projectId, conversationId, headers, logPath } = await setupFakeKimiServer();
    // Clear probe invocations from /api/agents so only spawns triggered by POST /api/runs are counted.
    await writeFile(logPath, '', 'utf8');
    // 320 KB > 96,000 tokens (~288 KB) conservative budget for default 128k window
    const hugePrompt = `## user\n${'X'.repeat(320_000)}`;
    const resp = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'kimi',
        message: hugePrompt,
        currentPrompt: 'X'.repeat(320_000),
      }),
    });
    expect(resp.status).toBe(202);
    const { runId } = (await resp.json()) as { runId: string };
    const run = await waitForRun(url, runId, headers);

    expect(run.status).toBe('failed');
    expect(run.errorCode).toBe('AGENT_PROMPT_TOO_LARGE');

    const rawEvents = await readFile(run.eventsLogPath, 'utf8');
    const events = rawEvents
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string; data: Record<string, unknown> });
    const budgetDiag = events.find(
      (ev) => ev.event === 'diagnostic' && ev.data?.type === 'context_budget_v1',
    );
    expect(budgetDiag?.data.contextBudgetAction).toBe('rejected_prompt_too_large');
    expect(budgetDiag?.data.contextCompacted).toBe(false);

    // Zero child invocations may occur after /api/agents when pre-send budget rejects.
    const invocations = (await readFile(logPath, 'utf8').catch(() => ''))
      .trim()
      .split('\n')
      .filter(Boolean);
    expect(invocations).toHaveLength(0);
  });

  it('compacts an oversized multi-turn transcript pre-spawn and sends the actually compacted prompt', async () => {
    const { url, projectId, conversationId, headers } = await setupFakeKimiServer({
      odNextStrategyMode: 'off',
      promptErrorMessage: 'session limit reached for this workspace',
    });
    // Build 10 large historical turns (> 320 KB total) + small current turn
    const turns: string[] = [];
    for (let i = 1; i <= 10; i += 1) {
      turns.push(`## user\nTurn ${i}: ${'u'.repeat(16_000)}`);
      turns.push(`## assistant\nReply ${i}: ${'a'.repeat(16_000)}`);
    }
    turns.push('## user\nSummarize the latest change');
    const longTranscript = turns.join('\n\n');

    const resp = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'kimi',
        message: longTranscript,
        currentPrompt: 'Summarize the latest change',
      }),
    });
    expect(resp.status).toBe(202);
    const { runId } = (await resp.json()) as { runId: string };
    const run = await waitForRun(url, runId, headers);

    const rawEvents = await readFile(run.eventsLogPath, 'utf8');
    const events = rawEvents
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string; data: Record<string, unknown> });
    const budgetDiag = events.find(
      (ev) => ev.event === 'diagnostic' && ev.data?.type === 'context_budget_v1',
    );
    expect(budgetDiag?.data.contextCompacted).toBe(true);
    expect(budgetDiag?.data.contextBudgetAction).toBe('compacted');
    expect(Number(budgetDiag?.data.estimatedTokensAfter)).toBeLessThan(
      Number(budgetDiag?.data.estimatedTokensBefore),
    );
    // Verify the actual prompt sent over ACP was genuinely compacted (no fake diagnostic).
    const promptBudgetDiag = events.find(
      (ev) => ev.event === 'agent' && ev.data?.type === 'diagnostic' && ev.data?.name === 'prompt_budget_v1',
    );
    expect(promptBudgetDiag).toBeDefined();
    expect(Number(promptBudgetDiag!.data.promptBytes)).toBeLessThan(longTranscript.length);
  });

  it('F1 (C08): OD Next active mode compacts oversized multi-turn history before freezing SHA-256 and spawns child with compacted prompt', async () => {
    const { url, projectId, conversationId, headers } = await setupFakeKimiServer({
      odNextStrategyMode: 'active',
      promptErrorMessage: 'session limit reached for this workspace',
    });
    // Build 12 large historical turns (~384 KB > 96k default kimi budget) + short current turn
    const turns: string[] = [];
    for (let i = 1; i <= 12; i += 1) {
      turns.push(`## user\nTurn ${i}: ${'u'.repeat(16_000)}`);
      turns.push(`## assistant\nReply ${i}: <tool_result>${'t'.repeat(16_000)}</tool_result>`);
    }
    turns.push('## user\nSummarize the latest change');
    const longTranscript = turns.join('\n\n');

    const resp = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'kimi',
        message: longTranscript,
      }),
    });
    expect(resp.status).toBe(202);
    const { runId } = (await resp.json()) as { runId: string };
    const run = await waitForRun(url, runId, headers);

    // Must NOT reject pre-spawn as AGENT_PROMPT_TOO_LARGE — must compact and reach the agent.
    expect(run.errorCode).toBe('QUOTA_EXCEEDED');

    const rawEvents = await readFile(run.eventsLogPath, 'utf8');
    const events = rawEvents
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string; data: Record<string, unknown> });
    const budgetDiag = events.find(
      (ev) => ev.event === 'diagnostic' && ev.data?.type === 'context_budget_v1',
    );
    expect(budgetDiag?.data.contextCompacted).toBe(true);
    expect(budgetDiag?.data.contextBudgetAction).toBe('compacted');
    expect(Number(budgetDiag?.data.estimatedTokensAfter)).toBeLessThan(
      Number(budgetDiag?.data.estimatedTokensBefore),
    );
    expect(
      Number(budgetDiag?.data.foldedTurnCount ?? 0) +
        Number(budgetDiag?.data.truncatedToolBlockCount ?? 0),
    ).toBeGreaterThan(0);

    // Confirm the actual frozen OD Next bundle sent over ACP was genuinely smaller.
    const promptBudgetDiag = events.find(
      (ev) => ev.event === 'agent' && ev.data?.type === 'diagnostic' && ev.data?.name === 'prompt_budget_v1',
    );
    expect(promptBudgetDiag).toBeDefined();
    expect(Number(promptBudgetDiag!.data.promptBytes)).toBeLessThan(longTranscript.length);
  });

  it('F1 (C08 handoff): OD Next active mode compacts oversized strategyHandoffTranscript priorTranscript pre-freeze', async () => {
    const { url, projectId, conversationId, headers } = await setupFakeKimiServer({
      odNextStrategyMode: 'active',
      promptErrorMessage: 'session limit reached for this workspace',
    });
    const handoffLines = [
      'Historical task context from the preceding strategy task:',
      'Original user request:\nBuild an editorial landing page',
      'Previous host state: completed',
    ];
    for (let i = 1; i <= 10; i += 1) {
      handoffLines.push(`user: Round ${i} feedback ${'u'.repeat(18_000)}`);
      handoffLines.push(`assistant: Round ${i} response <tool_result>${'r'.repeat(18_000)}</tool_result>`);
    }
    const priorTranscript = handoffLines.join('\n\n');

    const resp = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'kimi',
        message: 'Tighten the typography hierarchy',
        currentPrompt: 'Tighten the typography hierarchy',
        priorTranscript,
      }),
    });
    expect(resp.status).toBe(202);
    const { runId } = (await resp.json()) as { runId: string };
    const run = await waitForRun(url, runId, headers);

    expect(run.errorCode).toBe('QUOTA_EXCEEDED');

    const rawEvents = await readFile(run.eventsLogPath, 'utf8');
    const events = rawEvents
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string; data: Record<string, unknown> });
    const budgetDiag = events.find(
      (ev) => ev.event === 'diagnostic' && ev.data?.type === 'context_budget_v1',
    );
    expect(budgetDiag?.data.contextCompacted).toBe(true);
    expect(budgetDiag?.data.contextBudgetAction).toBe('compacted');
    expect(Number(budgetDiag?.data.estimatedTokensAfter)).toBeLessThan(
      Number(budgetDiag?.data.estimatedTokensBefore),
    );

    const promptBudgetDiag = events.find(
      (ev) => ev.event === 'agent' && ev.data?.type === 'diagnostic' && ev.data?.name === 'prompt_budget_v1',
    );
    expect(promptBudgetDiag).toBeDefined();
    expect(Number(promptBudgetDiag!.data.promptBytes)).toBeLessThan(priorTranscript.length);
  });

  it('O1 (C10): small Prompt is too long failure does not deadlock the next normal OD Next turn at 16k and clears backoff on success', async () => {
    const { url, projectId, conversationId, headers } = await setupFakeKimiServer({
      odNextStrategyMode: 'active',
    });
    // Fake claude CLI: 1st run fails with "Prompt is too long"; 2nd run succeeds with stream-json output.
    const counterFile = path.join(binDir!, 'claude-counter.txt');
    const fakeClaudeBin = path.join(binDir!, 'claude');
    await writeFile(
      fakeClaudeBin,
      [
        '#!/bin/sh',
        'if [ "$1" = "--version" ]; then echo "2.1.0"; exit 0; fi',
        'if [ "$1" = "auth" ]; then echo \'{"loggedIn":true}\'; exit 0; fi',
        'case " $* " in',
        '  *" --help "*) echo "Usage: claude -p --output-format stream-json"; exit 0 ;;',
        '  *" --output-format "*) ;;',
        '  *) exit 0 ;;',
        'esac',
        `COUNT=$(cat ${JSON.stringify(counterFile)} 2>/dev/null || echo 0)`,
        'NEXT=$((COUNT + 1))',
        `echo "$NEXT" > ${JSON.stringify(counterFile)}`,
        'if [ "$NEXT" -eq 1 ]; then',
        '  echo "Prompt is too long" >&2',
        '  exit 1',
        'fi',
        'printf \'%s\\n\' \'{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Recovered cleanly."}]}}\'',
        'printf \'%s\\n\' \'{"type":"result","subtype":"success","is_error":false,"result":"Recovered cleanly."}\'',
        'exit 0',
        '',
      ].join('\n'),
      'utf8',
    );
    await chmod(fakeClaudeBin, 0o755);
    await fetch(`${url}/api/agents`);
    await writeFile(counterFile, '0', 'utf8');

    // Turn 1: triggers upstream Prompt is too long on a normal OD Next bundle (~26k tokens or smaller)
    const turn1Resp = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'claude',
        message: 'Build a clean homepage',
        currentPrompt: 'Build a clean homepage',
      }),
    });
    expect(turn1Resp.status).toBe(202);
    const { runId: runId1 } = (await turn1Resp.json()) as { runId: string };
    const run1 = await waitForRun(url, runId1, headers);
    expect(run1.status).toBe('failed');
    expect(run1.errorCode).toBe('AGENT_PROMPT_TOO_LARGE');

    // Turn 2: same conversationId, short user turn — must NOT be deadlocked pre-spawn at 16k!
    const turn2Resp = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'claude',
        message: 'Try again with a simpler hero',
        currentPrompt: 'Try again with a simpler hero',
      }),
    });
    expect(turn2Resp.status).toBe(202);
    const { runId: runId2 } = (await turn2Resp.json()) as { runId: string };
    const run2 = await waitForRun(url, runId2, headers);
    expect(run2.status).toBe('succeeded');
    expect(Number((await readFile(counterFile, 'utf8')).trim())).toBe(2);

    // Turn 3: confirm backoff was cleared after Turn 2 succeeded (budgetTokens returns to base budget).
    const turn3Resp = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'claude',
        message: 'Add a footer',
        currentPrompt: 'Add a footer',
      }),
    });
    expect(turn3Resp.status).toBe(202);
    const { runId: runId3 } = (await turn3Resp.json()) as { runId: string };
    const run3 = await waitForRun(url, runId3, headers);
    expect(run3.status).toBe('succeeded');
    const run3Events = (await readFile(run3.eventsLogPath, 'utf8'))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string; data: Record<string, unknown> });
    const run3Budget = run3Events.find(
      (ev) => ev.event === 'diagnostic' && ev.data?.type === 'context_budget_v1',
    );
    expect(Number(run3Budget?.data.budgetTokens)).toBeGreaterThanOrEqual(96_000);
  });

  it('O2 on OD Next: 4+ MiB serialized bundle with inline base64 image emits MiB payload-limit message rather than inflated token count', async () => {
    const { url, projectId, conversationId, headers, logPath } = await setupFakeKimiServer({
      odNextStrategyMode: 'active',
    });
    await writeFile(logPath, '', 'utf8');
    // ~3.96 MiB HTTP body (passes Express 4mb JSON limit) + ~80 KB OD Next bundle => > 4 MiB serialized bundle,
    // while image-aware token estimate stays well under the 96k default context budget.
    const bigImagePrompt = `Review this screenshot:\ndata:image/png;base64,${'A'.repeat(4_150_000)}`;
    const resp = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'kimi',
        message: bigImagePrompt,
      }),
    });
    expect(resp.status).toBe(202);
    const { runId } = (await resp.json()) as { runId: string };
    const run = await waitForRun(url, runId, headers);

    expect(run.status).toBe('failed');
    expect(run.errorCode).toBe('AGENT_PROMPT_TOO_LARGE');
    expect(run.error ?? '').toContain('MiB');
    expect(run.error ?? '').toContain('4 MiB');
    expect(run.error ?? '').not.toContain('tokens)');

    const invocations = (await readFile(logPath, 'utf8').catch(() => ''))
      .trim()
      .split('\n')
      .filter(Boolean);
    expect(invocations).toHaveLength(0);
  });

  it('O1 native resume: unmeasured resume Prompt is too long clears stale session without locking next turn at 16k', async () => {
    const { url, projectId, conversationId, headers } = await setupFakeKimiServer({
      odNextStrategyMode: 'active',
    });
    const counterFile = path.join(binDir!, 'claude-resume-counter.txt');
    const argvLogFile = path.join(binDir!, 'claude-resume-argv.log');
    const fakeClaudeBin = path.join(binDir!, 'claude');
    await writeFile(
      fakeClaudeBin,
      [
        '#!/bin/sh',
        'if [ "$1" = "--version" ]; then echo "2.1.0"; exit 0; fi',
        'if [ "$1" = "auth" ]; then echo \'{"loggedIn":true}\'; exit 0; fi',
        'case " $* " in',
        '  *" --help "*) echo "Usage: claude -p --output-format stream-json"; exit 0 ;;',
        '  *" --output-format "*) ;;',
        '  *) exit 0 ;;',
        'esac',
        `COUNT=$(cat ${JSON.stringify(counterFile)} 2>/dev/null || echo 0)`,
        'NEXT=$((COUNT + 1))',
        `echo "$NEXT" > ${JSON.stringify(counterFile)}`,
        `printf '%s\\n' "$NEXT: $*" >> ${JSON.stringify(argvLogFile)}`,
        'if [ "$NEXT" -eq 1 ]; then',
        '  printf \'%s\\n\' \'{"type":"system","subtype":"init","session_id":"sess_resume_o1"}\'',
        '  printf \'%s\\n\' \'{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"First turn ok."}]}}\'',
        '  printf \'%s\\n\' \'{"type":"result","subtype":"success","session_id":"sess_resume_o1","is_error":false,"result":"First turn ok."}\'',
        '  exit 0',
        'fi',
        'if [ "$NEXT" -eq 2 ]; then',
        '  echo "Prompt is too long" >&2',
        '  exit 1',
        'fi',
        'printf \'%s\\n\' \'{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Recovered after resume clear."}]}}\'',
        'printf \'%s\\n\' \'{"type":"result","subtype":"success","is_error":false,"result":"Recovered after resume clear."}\'',
        'exit 0',
        '',
      ].join('\n'),
      'utf8',
    );
    await chmod(fakeClaudeBin, 0o755);
    await fetch(`${url}/api/agents`);
    await writeFile(counterFile, '0', 'utf8');
    await writeFile(argvLogFile, '', 'utf8');

    // Turn 1: establishes persisted native session_id (without reporting input token usage).
    const r1 = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'claude',
        message: 'Initial prompt',
        currentPrompt: 'Initial prompt',
      }),
    });
    const { runId: id1 } = (await r1.json()) as { runId: string };
    expect((await waitForRun(url, id1, headers)).status).toBe('succeeded');

    // Turn 2: resumes `sess_resume_o1` with a tiny delta, fails `Prompt is too long` (storedInputTokens === 0).
    const r2 = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'claude',
        message: 'Continue',
        currentPrompt: 'Continue',
      }),
    });
    const { runId: id2 } = (await r2.json()) as { runId: string };
    const run2 = await waitForRun(url, id2, headers);
    expect(run2.status).toBe('failed');
    expect(run2.errorCode).toBe('AGENT_PROMPT_TOO_LARGE');

    // Turn 3: fresh cold-start after cleared session must NOT be clamped to 16k backoff.
    const r3 = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'claude',
        message: 'Fresh turn after reset',
        currentPrompt: 'Fresh turn after reset',
      }),
    });
    const { runId: id3 } = (await r3.json()) as { runId: string };
    const run3 = await waitForRun(url, id3, headers);
    expect(run3.status).toBe('succeeded');
    const argvLines = (await readFile(argvLogFile, 'utf8')).trim().split('\n').filter(Boolean);
    expect(argvLines).toHaveLength(3);
    const turn1SessionMatch = argvLines[0]?.match(/--session-id\s+(\S+)/);
    expect(turn1SessionMatch?.[1]).toBeTruthy();
    expect(argvLines[1]).toContain(`--resume ${turn1SessionMatch![1]}`);
    expect(argvLines[2]).not.toContain('--resume');
    const run3Events = (await readFile(run3.eventsLogPath, 'utf8'))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string; data: Record<string, unknown> });
    const run3Budget = run3Events.find(
      (ev) => ev.event === 'diagnostic' && ev.data?.type === 'context_budget_v1',
    );
    expect(Number(run3Budget?.data.budgetTokens)).toBeGreaterThanOrEqual(96_000);
  });

  it('OD Next rejection under active 70% backoff reports the same rejectionBudgetTokens in context_budget_v1 and error message', async () => {
    const { url, projectId, conversationId, headers } = await setupFakeKimiServer({
      odNextStrategyMode: 'active',
    });
    // Fake claude CLI: Turn 1 fails with "Prompt is too long" (recording a 70% backoff < base 150k).
    const fakeClaudeBin = path.join(binDir!, 'claude');
    await writeFile(
      fakeClaudeBin,
      [
        '#!/bin/sh',
        'if [ "$1" = "--version" ]; then echo "2.1.0"; exit 0; fi',
        'if [ "$1" = "auth" ]; then echo \'{"loggedIn":true}\'; exit 0; fi',
        'case " $* " in',
        '  *" --help "*) echo "Usage: claude -p --output-format stream-json"; exit 0 ;;',
        '  *" --output-format "*) ;;',
        '  *) exit 0 ;;',
        'esac',
        'echo "Prompt is too long" >&2',
        'exit 1',
        '',
      ].join('\n'),
      'utf8',
    );
    await chmod(fakeClaudeBin, 0o755);
    await fetch(`${url}/api/agents`);

    // Turn 1: fails upstream with Prompt is too long, recording a tightened process-local backoff (< 150k).
    const r1 = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'claude',
        message: 'Short prompt that triggers backoff',
        currentPrompt: 'Short prompt that triggers backoff',
      }),
    });
    expect(r1.status).toBe(202);
    const { runId: id1 } = (await r1.json()) as { runId: string };
    const run1 = await waitForRun(url, id1, headers);
    expect(run1.errorCode).toBe('AGENT_PROMPT_TOO_LARGE');

    // Turn 2: oversized single user prompt (> 150k base budget = 450 KB) rejected pre-spawn under active backoff.
    const hugePrompt = 'Q'.repeat(480_000);
    const r2 = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'claude',
        message: hugePrompt,
        currentPrompt: hugePrompt,
      }),
    });
    expect(r2.status).toBe(202);
    const { runId: id2 } = (await r2.json()) as { runId: string };
    const run2 = await waitForRun(url, id2, headers);
    expect(run2.status).toBe('failed');
    expect(run2.errorCode).toBe('AGENT_PROMPT_TOO_LARGE');

    const run2Events = (await readFile(run2.eventsLogPath, 'utf8'))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string; data: Record<string, unknown> });
    const run2Budget = run2Events.find(
      (ev) => ev.event === 'diagnostic' && ev.data?.type === 'context_budget_v1',
    );
    expect(run2Budget?.data.contextBudgetAction).toBe('rejected_prompt_too_large');
    expect(Number(run2Budget?.data.budgetTokens)).toBe(150_000);
    expect(run2.error ?? '').toContain('(150000 tokens)');
  });

  it('O3 (C04): claude TRANSPORT + 401 emits SSE AGENT_AUTH_REQUIRED with retryable: false', async () => {
    const { url, projectId, conversationId, headers } = await setupFakeKimiServer({
      odNextStrategyMode: 'active',
    });
    // Place a fake `claude` CLI in the same binDir that exits 1 with TRANSPORT + 401.
    const fakeClaudeBin = path.join(binDir!, 'claude');
    await writeFile(
      fakeClaudeBin,
      [
        '#!/bin/sh',
        'if [ "$1" = "--version" ]; then echo "2.1.0"; exit 0; fi',
        'if [ "$1" = "--help" ]; then echo "Usage: claude --print --output-format stream-json"; exit 0; fi',
        'echo "TRANSPORT error: upstream responded 401 Unauthorized. Please log in again." >&2',
        'exit 1',
        '',
      ].join('\n'),
      'utf8',
    );
    await chmod(fakeClaudeBin, 0o755);
    await fetch(`${url}/api/agents`);

    const resp = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'claude',
        message: 'hello',
        currentPrompt: 'hello',
      }),
    });
    expect(resp.status).toBe(202);
    const { runId } = (await resp.json()) as { runId: string };
    const run = await waitForRun(url, runId, headers);

    expect(run.status).toBe('failed');
    expect(run.errorCode).toBe('AGENT_AUTH_REQUIRED');

    const rawEvents = await readFile(run.eventsLogPath, 'utf8');
    const events = rawEvents
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string; data: Record<string, unknown> });
    const errEvent = events.find((ev) => ev.event === 'error');
    expect(errEvent).toBeDefined();
    const errPayload = errEvent!.data.error as { code?: string; retryable?: boolean } | undefined;
    expect(errPayload?.code).toBe('AGENT_AUTH_REQUIRED');
    expect(errPayload?.retryable).toBe(false);
  });

  it('OD Next initial run measures exact persistedStrategyFinalText without false compaction and rejects oversized payloads pre-spawn', async () => {
    const { url, projectId, conversationId, headers, logPath } = await setupFakeKimiServer({
      odNextStrategyMode: 'active',
      promptErrorMessage: 'session limit reached for this workspace',
    });
    await writeFile(logPath, '', 'utf8');
    const hugeOdNextRequest = 'Z'.repeat(320_000);
    const resp = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'kimi',
        message: hugeOdNextRequest,
        currentPrompt: hugeOdNextRequest,
      }),
    });
    expect(resp.status).toBe(202);
    const { runId } = (await resp.json()) as { runId: string };
    const run = await waitForRun(url, runId, headers);

    expect(run.status).toBe('failed');
    expect(run.errorCode).toBe('AGENT_PROMPT_TOO_LARGE');

    const rawEvents = await readFile(run.eventsLogPath, 'utf8');
    const events = rawEvents
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string; data: Record<string, unknown> });
    const budgetDiag = events.find(
      (ev) => ev.event === 'diagnostic' && ev.data?.type === 'context_budget_v1',
    );
    expect(budgetDiag?.data.contextCompacted).toBe(false);
    expect(budgetDiag?.data.contextBudgetAction).toBe('rejected_prompt_too_large');

    const invocations = (await readFile(logPath, 'utf8').catch(() => ''))
      .trim()
      .split('\n')
      .filter(Boolean);
    expect(invocations).toHaveLength(0);
  });

  it('surfaces QUOTA_EXCEEDED over ACP when upstream reports hard quota exhaustion', async () => {
    const { url, projectId, conversationId, headers } = await setupFakeKimiServer({
      promptErrorMessage: 'session limit reached for this workspace',
    });
    const resp = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId,
        conversationId,
        assistantMessageId: `asst_${randomUUID()}`,
        clientRequestId: `req_${randomUUID()}`,
        agentId: 'kimi',
        message: 'Build a landing page',
        currentPrompt: 'Build a landing page',
      }),
    });
    expect(resp.status).toBe(202);
    const { runId } = (await resp.json()) as { runId: string };
    const run = await waitForRun(url, runId, headers);

    expect(run.status).toBe('failed');
    expect(run.errorCode).toBe('QUOTA_EXCEEDED');
  });
});
