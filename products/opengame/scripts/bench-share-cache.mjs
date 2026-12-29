#!/usr/bin/env node
/**
 * PERF-031 cold/hot cache benchmark for public `/share/game/:slug/*` routes (OPEND-6387).
 *
 * Usage:
 *   node scripts/bench-share-cache.mjs <share-url> [--cold=5] [--tiers=1:10,5:25,10:40,25:100] [--json]
 *
 * Example:
 *   node scripts/bench-share-cache.mjs https://play.open-design.app/share/game/<slug>/index.html
 */

const args = process.argv.slice(2);
const targetUrl = args.find((arg) => !arg.startsWith('--'));
if (!targetUrl) {
  console.error('Usage: node scripts/bench-share-cache.mjs <share-url> [--cold=5] [--tiers=1:10,5:25,10:40,25:100] [--json]');
  process.exit(1);
}

const getFlag = (name, fallback) => {
  const prefix = `--${name}=`;
  const hit = args.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
};

const coldCount = Math.max(0, Number.parseInt(getFlag('cold', '5'), 10) || 0);
const tiersSpec = getFlag('tiers', '1:10,5:25,10:40,25:100');
const asJson = args.includes('--json');

const tiers = tiersSpec.split(',').filter(Boolean).map((entry) => {
  const [cRaw, nRaw] = entry.split(':');
  const concurrency = Math.max(1, Number.parseInt(cRaw, 10) || 1);
  const requests = Math.max(concurrency, Number.parseInt(nRaw, 10) || concurrency);
  return { concurrency, requests };
});

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

async function sampleOnce(url, extraHeaders = {}) {
  const t0 = performance.now();
  const res = await fetch(url, {
    method: 'GET',
    headers: extraHeaders,
    redirect: 'manual',
  });
  const ttfbMs = performance.now() - t0;
  await res.arrayBuffer();
  const totalMs = performance.now() - t0;
  return {
    status: res.status,
    ttfbMs,
    totalMs,
    cacheControl: res.headers.get('cache-control') ?? '',
    cdnCacheControl: res.headers.get('cdn-cache-control') ?? '',
    cfCacheStatus: res.headers.get('cf-cache-status') ?? 'NONE',
    etag: res.headers.get('etag') ?? '',
    age: res.headers.get('age') ?? '',
  };
}

async function runPool(concurrency, total, fn) {
  const results = [];
  let cursor = 0;
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: Math.min(concurrency, total) }, async () => {
      while (true) {
        const index = cursor++;
        if (index >= total) break;
        results.push(await fn(index));
      }
    }),
  );
  const wallMs = performance.now() - t0;
  return { results, wallMs };
}

function summarize(label, { results, wallMs }) {
  const ttfb = results.map((r) => r.ttfbMs);
  const total = results.map((r) => r.totalMs);
  const statuses = {};
  const cfStatuses = {};
  for (const r of results) {
    statuses[r.status] = (statuses[r.status] ?? 0) + 1;
    cfStatuses[r.cfCacheStatus] = (cfStatuses[r.cfCacheStatus] ?? 0) + 1;
  }
  const hitCount = (cfStatuses.HIT ?? 0) + (cfStatuses.STALE ?? 0) + (cfStatuses.REVALIDATED ?? 0);
  return {
    label,
    requests: results.length,
    wallMs: Number(wallMs.toFixed(2)),
    rps: wallMs > 0 ? Number(((results.length * 1000) / wallMs).toFixed(2)) : 0,
    ttfbP50Ms: percentile(ttfb, 50),
    ttfbP95Ms: percentile(ttfb, 95),
    totalP50Ms: percentile(total, 50),
    totalP95Ms: percentile(total, 95),
    totalMaxMs: percentile(total, 100),
    statuses,
    cfStatuses,
    cfHitRatePct: results.length > 0 ? Number(((hitCount * 100) / results.length).toFixed(1)) : 0,
  };
}

async function main() {
  const parsed = new URL(targetUrl);

  // 1. Probe headers + conditional ETag/304 behavior.
  const probe = await sampleOnce(parsed.href);
  let conditional304 = null;
  if (probe.etag) {
    conditional304 = await sampleOnce(parsed.href, { 'If-None-Match': probe.etag });
  }

  // 2. Cold cache-busted requests (?_cb=...) to measure origin hot-cache / Shelf latency.
  const coldRun = coldCount > 0
    ? await runPool(1, coldCount, (idx) => {
        const u = new URL(parsed.href);
        u.searchParams.set('_cb', `${Date.now()}-${idx}`);
        return sampleOnce(u.href);
      })
    : { results: [], wallMs: 0 };

  // 3. Warm/hot concurrent tiers against the canonical share URL.
  const tierSummaries = [];
  for (const tier of tiers) {
    const run = await runPool(tier.concurrency, tier.requests, () => sampleOnce(parsed.href));
    tierSummaries.push(summarize(`hot c=${tier.concurrency} n=${tier.requests}`, run));
  }

  const report = {
    targetUrl: parsed.href,
    measuredAt: new Date().toISOString(),
    probe: {
      status: probe.status,
      cacheControl: probe.cacheControl,
      cdnCacheControl: probe.cdnCacheControl,
      cfCacheStatus: probe.cfCacheStatus,
      etag: probe.etag,
      age: probe.age,
      conditional304Status: conditional304?.status ?? null,
    },
    cold: coldCount > 0 ? summarize(`cold n=${coldCount}`, coldRun) : null,
    tiers: tierSummaries,
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`PERF-031 Share Cache Benchmark: ${report.targetUrl}`);
  console.log(`  Status: ${report.probe.status} | Cache-Control: ${report.probe.cacheControl || '(none)'}`);
  console.log(`  CDN-Cache-Control: ${report.probe.cdnCacheControl || '(none)'} | CF-Cache-Status: ${report.probe.cfCacheStatus}`);
  console.log(`  ETag: ${report.probe.etag || '(none)'} | If-None-Match 304: ${report.probe.conditional304Status ?? 'N/A'}`);
  if (report.cold) {
    console.log(
      `  [${report.cold.label}] TTFB P50=${report.cold.ttfbP50Ms}ms P95=${report.cold.ttfbP95Ms}ms | Total P50=${report.cold.totalP50Ms}ms P95=${report.cold.totalP95Ms}ms | CF=${JSON.stringify(report.cold.cfStatuses)}`,
    );
  }
  for (const t of report.tiers) {
    console.log(
      `  [${t.label}] RPS=${t.rps} | Total P50=${t.totalP50Ms}ms P95=${t.totalP95Ms}ms Max=${t.totalMaxMs}ms | CF HIT=${t.cfHitRatePct}% ${JSON.stringify(t.cfStatuses)}`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
