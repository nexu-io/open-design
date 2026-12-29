// Desktop Lighthouse evaluation helpers modeled on od-landing's 3-round median gate.

export const DESKTOP_THROTTLING_PROFILE = Object.freeze({
  rttMs: 40,
  throughputKbps: 10240,
  cpuSlowdownMultiplier: 1,
  requestLatencyMs: 40,
  downloadThroughputKbps: 10240,
  uploadThroughputKbps: 2048,
});

export function median(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function roundMetric(value, decimals = 0) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Select pages to audit from `pages.json`, rejecting unknown `--only` filters or empty targets
 * so a typo can never produce a green audit with zero routes checked.
 */
export function selectAuditPages(configPages, onlyPaths) {
  if (!Array.isArray(configPages) || configPages.length === 0) {
    throw new Error('No routes configured in pages.json.');
  }
  if (!onlyPaths || onlyPaths.length === 0) {
    return configPages;
  }
  const knownPaths = new Set(configPages.map(page => page.path));
  const unknown = onlyPaths.filter(route => !knownPaths.has(route));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown --only route(s): ${unknown.join(', ')}. Configured routes: ${[...knownPaths].join(', ')}`,
    );
  }
  const selected = configPages.filter(page => onlyPaths.includes(page.path));
  if (selected.length === 0) {
    throw new Error('No routes matched --only filter.');
  }
  return selected;
}

/**
 * Evaluate multi-round Desktop Lighthouse samples against page budgets.
 *
 * @param {{
 *   pages: Array<{ path: string; label?: string; enforced?: boolean; minScore?: number; maxLcpMs?: number; maxTbtMs?: number; maxCls?: number }>;
 *   samplesByPath: Record<string, Array<{ score: number; lcpMs?: number | null; tbtMs?: number | null; cls?: number | null }>>;
 *   expectedRounds?: number;
 *   defaultMinScore?: number;
 * }} input
 */
export function evaluateDesktopPerformance(input) {
  const expectedRounds = input.expectedRounds ?? 3;
  const defaultMinScore = input.defaultMinScore ?? 90;
  const pageResults = [];
  const regressions = [];
  const missing = [];
  const observed = [];

  for (const page of input.pages) {
    const samples = Array.isArray(input.samplesByPath?.[page.path]) ? input.samplesByPath[page.path] : [];
    const minScore = page.minScore ?? defaultMinScore;
    const enforced = page.enforced !== false;
    const medianScore = roundMetric(median(samples.map(s => s.score)), 0);
    const medianLcpMs = roundMetric(median(samples.map(s => s.lcpMs)), 0);
    const medianTbtMs = roundMetric(median(samples.map(s => s.tbtMs)), 0);
    const medianCls = roundMetric(median(samples.map(s => s.cls)), 3);

    let status = 'pass';
    const reasons = [];
    if (samples.length < expectedRounds || medianScore === null) {
      status = enforced ? 'missing' : 'observe-missing';
      reasons.push(`expected ${expectedRounds} rounds, got ${samples.length}`);
    } else {
      if (medianScore < minScore) {
        reasons.push(`median score ${medianScore} < ${minScore}`);
      }
      if (typeof page.maxLcpMs === 'number' && medianLcpMs !== null && medianLcpMs > page.maxLcpMs) {
        reasons.push(`median LCP ${medianLcpMs}ms > ${page.maxLcpMs}ms`);
      }
      if (typeof page.maxTbtMs === 'number' && medianTbtMs !== null && medianTbtMs > page.maxTbtMs) {
        reasons.push(`median TBT ${medianTbtMs}ms > ${page.maxTbtMs}ms`);
      }
      if (typeof page.maxCls === 'number' && medianCls !== null && medianCls > page.maxCls) {
        reasons.push(`median CLS ${medianCls} > ${page.maxCls}`);
      }
      if (reasons.length > 0) {
        status = enforced ? 'regression' : 'observe-below-target';
      }
    }

    const result = {
      path: page.path,
      label: page.label ?? page.path,
      enforced,
      minScore,
      rounds: samples.length,
      expectedRounds,
      medianScore,
      medianLcpMs,
      medianTbtMs,
      medianCls,
      status,
      reasons,
    };

    pageResults.push(result);
    if (status === 'missing') missing.push(result);
    else if (status === 'regression') regressions.push(result);
    else if (!enforced) observed.push(result);
  }

  return {
    passed: pageResults.length > 0 && regressions.length === 0 && missing.length === 0,
    expectedRounds,
    defaultMinScore,
    pages: pageResults,
    regressions,
    missing,
    observed,
  };
}

export function formatMarkdownSummary(report) {
  const lines = [
    '| Route | Mode | Rounds | Score (med) | Target | LCP (ms) | TBT (ms) | CLS | Status |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  ];
  for (const page of report.pages) {
    const mode = page.enforced ? 'enforced' : 'observe';
    const score = page.medianScore ?? '-';
    const lcp = page.medianLcpMs ?? '-';
    const tbt = page.medianTbtMs ?? '-';
    const cls = page.medianCls ?? '-';
    lines.push(
      `| \`${page.path}\` | ${mode} | ${page.rounds}/${page.expectedRounds} | ${score} | >= ${page.minScore} | ${lcp} | ${tbt} | ${cls} | ${page.status} |`,
    );
  }
  return lines.join('\n');
}
