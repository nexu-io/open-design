#!/usr/bin/env node
/**
 * 3-round Desktop Lighthouse performance gate for Studio routes (modeled on od-landing).
 *
 * Usage:
 *   node scripts/ci/desktop-performance/audit-explore.mjs --origin http://127.0.0.1:4173
 *   node scripts/ci/desktop-performance/audit-explore.mjs --origin https://apps.open-design.ai --rounds 3 --json /tmp/perf.json
 *
 * Requires `lighthouse` and a Chromium executable (resolved via CHROME_PATH or Playwright).
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DESKTOP_THROTTLING_PROFILE,
  evaluateDesktopPerformance,
  formatMarkdownSummary,
  selectAuditPages,
} from './evaluate.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultConfigPath = path.join(scriptDir, 'pages.json');

function parseArgs(argv) {
  const args = {
    origin: 'http://127.0.0.1:4173',
    config: defaultConfigPath,
    rounds: undefined,
    jsonOut: undefined,
    summaryFile: undefined,
    only: undefined,
    warnOnly: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--origin' && argv[i + 1]) args.origin = argv[++i];
    else if (token === '--config' && argv[i + 1]) args.config = argv[++i];
    else if (token === '--rounds' && argv[i + 1]) args.rounds = Number.parseInt(argv[++i], 10);
    else if (token === '--json' && argv[i + 1]) args.jsonOut = argv[++i];
    else if (token === '--summary-file' && argv[i + 1]) args.summaryFile = argv[++i];
    else if (token === '--only' && argv[i + 1]) args.only = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (token === '--warn-only') args.warnOnly = true;
  }
  return args;
}

async function resolveChromeExecutable() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  try {
    const playwright = await import('playwright');
    return playwright.chromium.executablePath();
  } catch {
    return undefined;
  }
}

async function loadOptionalTool(specifier) {
  const externalDir = process.env.LIGHTHOUSE_MODULES_DIR?.trim();
  if (externalDir) {
    const externalRequire = createRequire(path.join(externalDir, 'package.json'));
    const resolved = externalRequire.resolve(specifier);
    return import(pathToFileURL(resolved).href);
  }
  return import(specifier);
}

async function run() {
  const args = parseArgs(process.argv.slice(2));
  const config = JSON.parse(readFileSync(args.config, 'utf8'));
  const rounds = Number.isFinite(args.rounds) && args.rounds > 0 ? args.rounds : (config.rounds ?? 3);
  let pages;
  try {
    pages = selectAuditPages(config.pages, args.only);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(2);
  }

  let lighthouseModule;
  let chromeLauncherModule;
  try {
    lighthouseModule = await loadOptionalTool('lighthouse');
    chromeLauncherModule = await loadOptionalTool('chrome-launcher');
  } catch {
    console.error(
      'Missing optional dev tools `lighthouse` and `chrome-launcher`. Install them (or run in a CI job with them installed) to execute live Desktop Lighthouse audits.',
    );
    process.exit(2);
  }

  const lighthouse = lighthouseModule.default ?? lighthouseModule;
  const chromeLauncher = chromeLauncherModule.default ?? chromeLauncherModule;
  const chromePath = await resolveChromeExecutable();
  const origin = args.origin.replace(/\/+$/, '');
  const samplesByPath = {};

  const chrome = await chromeLauncher.launch({
    chromePath,
    chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });

  try {
    for (const page of pages) {
      const url = `${origin}${page.path}`;
      samplesByPath[page.path] = [];
      for (let round = 1; round <= rounds; round += 1) {
        const runnerResult = await lighthouse(url, {
          port: chrome.port,
          output: 'json',
          logLevel: 'error',
          onlyCategories: ['performance'],
          formFactor: 'desktop',
          screenEmulation: {
            mobile: false,
            width: 1350,
            height: 940,
            deviceScaleFactor: 1,
            disabled: false,
          },
          throttlingMethod: 'devtools',
          throttling: DESKTOP_THROTTLING_PROFILE,
        });
        const lhr = runnerResult?.lhr;
        const score = typeof lhr?.categories?.performance?.score === 'number'
          ? Math.round(lhr.categories.performance.score * 100)
          : null;
        const lcpMs = lhr?.audits?.['largest-contentful-paint']?.numericValue ?? null;
        const tbtMs = lhr?.audits?.['total-blocking-time']?.numericValue ?? null;
        const cls = lhr?.audits?.['cumulative-layout-shift']?.numericValue ?? null;
        if (score !== null) {
          samplesByPath[page.path].push({ score, lcpMs, tbtMs, cls });
        }
        console.log(
          `[round ${round}/${rounds}] ${page.path} score=${score ?? 'n/a'} LCP_ms=${lcpMs !== null ? Math.round(lcpMs) : 'n/a'} TBT_ms=${tbtMs !== null ? Math.round(tbtMs) : 'n/a'} CLS=${cls !== null ? cls.toFixed(3) : 'n/a'}`,
        );
      }
    }
  } finally {
    await chrome.kill();
  }

  const report = evaluateDesktopPerformance({
    pages,
    samplesByPath,
    expectedRounds: rounds,
    defaultMinScore: config.defaultMinScore ?? 90,
  });

  const summaryMd = formatMarkdownSummary(report);
  console.log('\n' + summaryMd + '\n');
  if (args.summaryFile) {
    const statusLabel = report.passed ? 'PASS' : (args.warnOnly ? 'WARN (non-blocking)' : 'FAIL');
    appendFileSync(
      args.summaryFile,
      [
        `## Desktop Lighthouse Audit (${origin}) — ${statusLabel}`,
        '',
        summaryMd,
        '',
      ].join('\n'),
      'utf8',
    );
  }
  if (args.jsonOut) {
    writeFileSync(args.jsonOut, JSON.stringify({ origin, generatedAt: new Date().toISOString(), report, samplesByPath }, null, 2));
  }
  if (!report.passed) {
    const detail = [...report.missing, ...report.regressions].map(p => `${p.path} (${p.reasons.join(', ')})`).join('; ');
    if (args.warnOnly) {
      console.warn('Desktop performance audit reported regressions (warn-only mode):', detail);
    } else {
      console.error('Desktop performance gate failed:', detail);
      process.exit(1);
    }
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
