import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Fetcher } from '../../gateway/network.ts';
import { evaluateKernelGates } from '../../shared/opendesign-kernel-tools.ts';
import { KERNEL_GATE_LIMITS } from '../../shared/registries/types.ts';
import { signPilotTurnToken } from '../../src/auth/pilot-turn-token.ts';
import {
  FIRECRAWL_WEB_RESEARCH_TOOL_NAME,
  FirecrawlWorkspaceRateLimiter,
  executeFirecrawlWebResearch,
  extractLiteralUrlTokens,
  firecrawlWebResearchTool,
  validatePublicResearchUrl,
} from '../../src/mcp/firecrawl-web-research.ts';
import { createMcpHttpRoutes, InMemoryMcpSessionStore, McpToolDispatcher } from '../../src/mcp/index.ts';
import { pilotTurnTools } from '../../src/mcp/pilot-turn-tools.ts';
import { isReadOnlyMcpToolCall } from '../../src/mcp/tool-timeout.ts';
import { makeConfig, rpc, SECRET, seedGrant, setup } from './mcp-pilot-turn.fixture.ts';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Firecrawl Cloud Web Research tool (opendesign_web_research)', () => {
  it('stays opt-in by default and passes all Kernel v2 budget gates when enabled', () => {
    const defaultTools = pilotTurnTools();
    assert.equal(defaultTools.some(tool => tool.name === FIRECRAWL_WEB_RESEARCH_TOOL_NAME), false);

    const enabledStandard = pilotTurnTools([], false, true);
    const enabledCommunity = pilotTurnTools([], true, true);
    assert.equal(enabledStandard.some(tool => tool.name === FIRECRAWL_WEB_RESEARCH_TOOL_NAME), true);
    assert.equal(enabledCommunity.some(tool => tool.name === FIRECRAWL_WEB_RESEARCH_TOOL_NAME), true);
    assert.equal(isReadOnlyMcpToolCall(FIRECRAWL_WEB_RESEARCH_TOOL_NAME, { action: 'scrape' }), true);
    assert.equal(firecrawlWebResearchTool._meta?.['opendesign/shelfCommit'], false);

    for (const tools of [enabledStandard, enabledCommunity]) {
      const report = evaluateKernelGates(tools);
      assert.equal(report.ok, true, JSON.stringify(report.violations));
      assert.ok(report.maxSingleToolBytes <= KERNEL_GATE_LIMITS.maxSingleToolBytes);
      assert.ok(report.totalPayloadBytes <= KERNEL_GATE_LIMITS.maxTotalPayloadBytes);
    }
  });

  it('rejects non-http schemes, embedded credentials, localhost, internal hosts, and private/metadata IPs', () => {
    for (const blocked of [
      'file:///etc/passwd',
      'ftp://example.com/item',
      'https://user:pass@example.com/page',
      'http://localhost:8080/health',
      'http://service.localhost/admin',
      'http://127.0.0.1:4173/api/health',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.12/internal',
      'http://172.16.5.9/internal',
      'http://192.168.1.10/router',
      'http://[::1]/secret',
      'http://api.default.svc.cluster.local/internal',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://opengame-api/internal',
      'http://printer.local/status',
    ]) {
      assert.throws(() => validatePublicResearchUrl(blocked), /not allowed|supported|domain|valid/i, blocked);
    }

    assert.equal(
      validatePublicResearchUrl('https://example.com/product/123?ref=abc'),
      'https://example.com/product/123?ref=abc',
    );
  });

  it('scrapes a public page, extracts metadata, imageUrls, links, and truncates long markdown cleanly', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown>; authHeader: string | null }> = [];
    const longBody = '# Product\n\n![Hero](https://cdn.example.com/hero.jpg)\n\n' + 'A'.repeat(14_000);
    const fetcher: Fetcher = async (input, init) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        authHeader: headers.get('authorization'),
      });
      return jsonResponse({
        success: true,
        data: {
          markdown: longBody,
          links: [
            'https://example.com/details',
            'https://cdn.example.com/gallery-1.webp',
            'javascript:alert(1)',
            'https://example.com/details',
          ],
          metadata: {
            title: 'Sample Kettle 1.5L',
            description: 'Stainless steel gooseneck kettle.',
            ogImage: 'https://cdn.example.com/og.png',
            sourceURL: 'https://example.com/kettle',
            statusCode: 200,
            language: 'en',
          },
        },
      });
    };

    const result = await executeFirecrawlWebResearch(
      { action: 'scrape', url: 'https://example.com/kettle', waitForMs: 500, country: 'kr' },
      {
        apiKey: 'fc-test-secret-key',
        apiUrl: 'https://api.firecrawl.dev/',
        workspaceId: 'ws-1',
        rateLimiter: new FirecrawlWorkspaceRateLimiter(),
        fetcher,
      },
    );

    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, 'https://api.firecrawl.dev/v2/scrape');
    assert.equal(calls[0]!.authHeader, 'Bearer fc-test-secret-key');
    assert.equal(calls[0]!.body.waitFor, 500);
    assert.deepEqual(calls[0]!.body.location, { country: 'KR' });
    assert.equal(result.ok, true);
    assert.equal(result.truncated, true);
    assert.equal((result.metadata as Record<string, unknown>).title, 'Sample Kettle 1.5L');
    assert.deepEqual(result.imageUrls, [
      'https://cdn.example.com/og.png',
      'https://cdn.example.com/hero.jpg',
      'https://cdn.example.com/gallery-1.webp',
    ]);
    assert.deepEqual(result.links, [
      'https://example.com/details',
      'https://cdn.example.com/gallery-1.webp',
    ]);
    assert.match(String(result.markdown), /\.\.\.\[truncated \d+ chars\]$/);
  });

  it('detects HTTP 490 CAPTCHA / 429 rate-limited targets and returns structured blocked guidance without throwing', async () => {
    for (const [statusCode, markdown, expectedReason] of [
      [490, '보안 확인을 완료해 주세요. 영수증 번호를 입력해 주세요.', 'captcha'],
      [429, 'Too many requests', 'rate_limited'],
      [200, 'Please verify you are human to continue.', 'captcha'],
    ] as const) {
      const fetcher: Fetcher = async () =>
        jsonResponse({
          success: true,
          data: {
            markdown,
            metadata: { statusCode, title: 'Verification' },
          },
        });
      const result = await executeFirecrawlWebResearch(
        { action: 'scrape', url: 'https://shop.example.com/item/13647671582' },
        { apiKey: 'fc-secret-token', workspaceId: 'ws-1', fetcher },
      );
      assert.equal(result.ok, false);
      assert.equal(result.blocked, true);
      assert.equal(result.blockReason, expectedReason);
      assert.deepEqual(result.urlTokens, ['13647671582', 'example']);
      assert.match(String(result.hint), /action="search"/);
    }

    // Domain-agnostic literal URL token extraction works across arbitrary sites/verticals.
    assert.deepEqual(
      extractLiteralUrlTokens('https://product.shopping.naver.com/kurlynmart/13647671582'),
      ['kurlynmart', '13647671582', 'naver'],
    );
    assert.deepEqual(
      extractLiteralUrlTokens('https://www.behance.net/gallery/198472910/neon-ui-kit'),
      ['gallery', '198472910', 'neon-ui-kit', 'behance'],
    );
    assert.deepEqual(
      extractLiteralUrlTokens('https://medium.com/@author/building-effective-agents-9f3a2c.html'),
      ['author', 'building-effective-agents-9f3a2c', 'medium'],
    );
  });

  it('executes public web search with optional includeImages and normalizes Firecrawl v2 arrays', async () => {
    const fetcher: Fetcher = async (input, init) => {
      assert.equal(String(input), 'https://api.firecrawl.dev/v2/search');
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      assert.equal(body.query, 'kurlynmart 13647671582 naver');
      assert.equal(body.limit, 3);
      assert.deepEqual(body.sources, ['web', 'images']);
      return jsonResponse({
        success: true,
        data: {
          web: [
            {
              title: '[Kurly] Marinated Pork BBQ 1kg',
              url: 'https://promo.example.com/deals/13647671582',
              description: 'Marinated pork 1kg special offer.',
            },
            {
              title: 'Invalid scheme skipped',
              url: 'javascript:void(0)',
              description: 'ignored',
            },
          ],
          images: [
            {
              title: 'Pork BBQ Package',
              imageUrl: 'https://cdn.example.com/pork.jpg',
              url: 'https://promo.example.com/deals/13647671582',
            },
            {
              title: 'Bad image skipped',
              imageUrl: 'data:image/png;base64,abc',
            },
          ],
        },
      });
    };

    const result = await executeFirecrawlWebResearch(
      { action: 'search', query: 'kurlynmart 13647671582 naver', limit: 3, includeImages: true },
      { apiKey: 'fc-secret-token', workspaceId: 'ws-1', fetcher },
    );

    assert.equal(result.ok, true);
    assert.equal(result.count, 1);
    assert.deepEqual(result.results, [
      {
        title: '[Kurly] Marinated Pork BBQ 1kg',
        url: 'https://promo.example.com/deals/13647671582',
        description: 'Marinated pork 1kg special offer.',
      },
    ]);
    assert.deepEqual(result.images, [
      {
        title: 'Pork BBQ Package',
        imageUrl: 'https://cdn.example.com/pork.jpg',
        url: 'https://promo.example.com/deals/13647671582',
      },
    ]);

    // Invalid country code fails closed cleanly on scrape.
    await assert.rejects(
      () =>
        executeFirecrawlWebResearch(
          { action: 'scrape', url: 'https://example.com/item', country: 'KOREA' },
          { apiKey: 'fc-secret-token', workspaceId: 'ws-1', fetcher },
        ),
      /2-letter ISO country code/i,
    );
  });

  it('enforces per-workspace credit protection rate limits and never leaks API keys on upstream failure', async () => {
    const limiter = new FirecrawlWorkspaceRateLimiter({ maxPer5m: 2, maxPerHour: 10 });
    const secretKey = 'fc-super-secret-do-not-leak-12345';
    const okFetcher: Fetcher = async () =>
      jsonResponse({ success: true, data: { web: [] } });

    await executeFirecrawlWebResearch(
      { action: 'search', query: 'first query' },
      { apiKey: secretKey, workspaceId: 'ws-rate', rateLimiter: limiter, fetcher: okFetcher, now: () => 1_000_000 },
    );
    await executeFirecrawlWebResearch(
      { action: 'search', query: 'second query' },
      { apiKey: secretKey, workspaceId: 'ws-rate', rateLimiter: limiter, fetcher: okFetcher, now: () => 1_001_000 },
    );
    await assert.rejects(
      () =>
        executeFirecrawlWebResearch(
          { action: 'search', query: 'third query' },
          { apiKey: secretKey, workspaceId: 'ws-rate', rateLimiter: limiter, fetcher: okFetcher, now: () => 1_002_000 },
        ),
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        assert.match(msg, /rate limit/i);
        assert.equal(msg.includes(secretKey), false);
        return true;
      },
    );

    const failingFetcher: Fetcher = async () =>
      new Response(`Unauthorized for ${secretKey}`, { status: 401 });
    await assert.rejects(
      () =>
        executeFirecrawlWebResearch(
          { action: 'search', query: 'auth fail' },
          { apiKey: secretKey, workspaceId: 'ws-other', rateLimiter: limiter, fetcher: failingFetcher },
        ),
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        assert.match(msg, /credentials were rejected/i);
        assert.equal(msg.includes(secretKey), false);
        return true;
      },
    );
  });

  it('exposes and dispatches opendesign_web_research over Pilot HTTP /mcp ONLY when FIRECRAWL_API_KEY is configured', async () => {
    // 1. Default setup (no FIRECRAWL_API_KEY) does NOT expose opendesign_web_research.
    const base = setup();
    const defaultListRes = await rpc(
      base.app,
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      { Authorization: `Bearer ${base.token}` },
    );
    const defaultList = (await defaultListRes.json()) as { result: { tools: Array<{ name: string }> } };
    assert.equal(defaultList.result.tools.some(t => t.name === FIRECRAWL_WEB_RESEARCH_TOOL_NAME), false);

    // 2. Enabled config exposes opendesign_web_research and dispatches search cleanly.
    const config = {
      ...makeConfig(),
      FIRECRAWL_API_KEY: 'fc-live-test-token',
      FIRECRAWL_API_URL: 'https://api.firecrawl.dev',
    };
    const fetcher: Fetcher = async () =>
      jsonResponse({
        success: true,
        data: {
          web: [{ title: 'Verified Page', url: 'https://example.org/product', description: 'Specs here' }],
        },
      });
    const dispatcher = new McpToolDispatcher(config, {}, { firecrawlFetcher: fetcher });
    const app = createMcpHttpRoutes({
      config,
      dispatcher,
      sessionStore: new InMemoryMcpSessionStore(),
      auth: base.auth,
    });
    const turnClaims = { ...base.claims, turnId: 'turn-firecrawl-1' };
    seedGrant(base.store, turnClaims);
    const token = signPilotTurnToken(turnClaims, SECRET, { ttlSec: 3600 });

    const listRes = await rpc(
      app,
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { Authorization: `Bearer ${token}` },
    );
    assert.equal(listRes.status, 200);
    const listed = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    assert.equal(listed.result.tools.some(t => t.name === FIRECRAWL_WEB_RESEARCH_TOOL_NAME), true);

    const callRes = await rpc(
      app,
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: FIRECRAWL_WEB_RESEARCH_TOOL_NAME,
          arguments: { action: 'search', query: 'example product', limit: 2 },
        },
      },
      { Authorization: `Bearer ${token}` },
    );
    assert.equal(callRes.status, 200);
    const called = (await callRes.json()) as {
      result: { isError?: boolean; structuredContent: { ok: boolean; count: number; results: Array<{ url: string }> } };
    };
    assert.notEqual(called.result.isError, true);
    assert.equal(called.result.structuredContent.ok, true);
    assert.equal(called.result.structuredContent.count, 1);
    assert.equal(called.result.structuredContent.results[0]!.url, 'https://example.org/product');
  });
});
