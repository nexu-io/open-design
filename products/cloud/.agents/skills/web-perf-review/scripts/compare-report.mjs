#!/usr/bin/env node
/**
 * compare-report.mjs
 * Compares before.json and after.json from measure-runtime.mjs (page, modal, or interaction mode)
 * plus optional static diff JSON, rendering a concise Markdown comparison table for inline chat output.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = {
    before: null,
    after: null,
    staticJson: null,
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--before') args.before = path.resolve(argv[++i]);
    else if (a === '--after') args.after = path.resolve(argv[++i]);
    else if (a === '--static') args.staticJson = path.resolve(argv[++i]);
    else if (a === '--out') args.out = path.resolve(argv[++i]);
    else if (a === '--help' || a === '-h') {
      console.log(`Usage: node compare-report.mjs --before <before.json> --after <after.json> [--static <scan.json>] [--out <report.md>]`);
      process.exit(0);
    }
  }
  if (!args.before || !args.after) {
    throw new Error('Both --before and --after JSON paths are required.');
  }
  return args;
}

function fmtVal(val, unit) {
  if (val === null || val === undefined) return 'n/a';
  if (typeof val === 'boolean') return val ? 'yes' : 'no';
  if (unit === 'kb') {
    if (Math.abs(val) >= 1024) return `${(val / 1024).toFixed(2)} MB`;
    return `${val.toFixed(1)} KB`;
  }
  if (unit === 'cls') return val.toFixed(4);
  if (unit === 'ms') return `${Math.round(val)} ms`;
  if (unit === 'ms1') return `${val.toFixed(1)} ms`;
  if (unit === 'fps') return `${val.toFixed(1)} fps`;
  if (unit === 'pct') return `${val.toFixed(1)}%`;
  if (unit === 'rate') return `${val.toFixed(1)} /s`;
  if (unit === 'mb') return `${val.toFixed(1)} MB`;
  return String(Math.round(val * 100) / 100);
}

function fmtDelta(before, after, { unit, lowerIsBetter = true, noiseAbs = 0, noisePct = 3 }) {
  if (typeof before !== 'number' || typeof after !== 'number' || !Number.isFinite(before) || !Number.isFinite(after)) {
    return { delta: 'n/a', status: '➖' };
  }
  const diff = after - before;
  const pct = before !== 0 ? (diff / Math.abs(before)) * 100 : (after === 0 ? 0 : 100);
  const sign = diff > 0 ? '+' : '';
  const absText = unit === 'kb'
    ? `${sign}${Math.abs(diff) >= 1024 ? `${(diff / 1024).toFixed(2)} MB` : `${diff.toFixed(1)} KB`}`
    : unit === 'cls'
      ? `${sign}${diff.toFixed(4)}`
      : unit === 'ms'
        ? `${sign}${Math.round(diff)} ms`
        : unit === 'ms1'
          ? `${sign}${diff.toFixed(1)} ms`
          : unit === 'fps'
            ? `${sign}${diff.toFixed(1)} fps`
            : unit === 'pct'
              ? `${sign}${diff.toFixed(1)} pp`
              : unit === 'rate'
                ? `${sign}${diff.toFixed(1)} /s`
                : unit === 'mb'
                  ? `${sign}${diff.toFixed(1)} MB`
                  : `${sign}${Math.round(diff * 100) / 100}`;

  const pctText = before !== 0 ? ` (${sign}${pct.toFixed(1)}%)` : '';
  const withinNoise = Math.abs(diff) <= noiseAbs || (before !== 0 && Math.abs(pct) < noisePct && Math.abs(diff) <= noiseAbs * 2);
  if (withinNoise || diff === 0) {
    return { delta: `${absText}${pctText}`, status: '➖' };
  }
  const improved = lowerIsBetter ? diff < 0 : diff > 0;
  const strong = unit === 'cls'
    ? Math.abs(diff) >= 0.03 || after >= 0.05
    : (Math.abs(pct) >= 10 || Math.abs(diff) > noiseAbs * 3);
  return {
    delta: `**${absText}${pctText}**`,
    status: improved ? '✅' : (strong ? '❌' : '⚠️'),
  };
}

function normalizeTargetForCompare(target) {
  if (typeof target !== 'string' || !target) return target ?? null;
  // Strip legacy " (local static build: ...)" suffix from earlier report schema versions
  return target.replace(/\s+\(local static build:[^)]+\)$/, '');
}

function formatFieldVal(val) {
  if (val === undefined) return 'missing';
  if (val === null) return 'null';
  return String(val);
}

function checkComparability(before, after) {
  const warnings = [];
  if (before.mode !== after.mode) warnings.push(`mode differs (${formatFieldVal(before.mode)} vs ${formatFieldVal(after.mode)})`);
  if (before.median?.documentStatus >= 400) warnings.push(`before returned HTTP ${before.median.documentStatus}`);
  if (after.median?.documentStatus >= 400) warnings.push(`after returned HTTP ${after.median.documentStatus}`);

  const topChecks = [
    ['target', normalizeTargetForCompare(before.target), normalizeTargetForCompare(after.target)],
    ['stubApi', before.stubApi, after.stubApi],
    ['hasCustomMocks', before.hasCustomMocks, after.hasCustomMocks],
    ['chromeVersion', before.chromeVersion, after.chromeVersion],
  ];
  for (const [name, bv, av] of topChecks) {
    if (name === 'hasCustomMocks' && bv === undefined && av === undefined) continue;
    if (bv === undefined || av === undefined) {
      warnings.push(`${name} missing (${formatFieldVal(bv)} vs ${formatFieldVal(av)})`);
    } else if (bv !== av) {
      warnings.push(`${name} differs (${formatFieldVal(bv)} vs ${formatFieldVal(av)})`);
    }
  }

  const mode = before.mode || after.mode || 'page';
  const commonKeys = ['viewport', 'dpr', 'throttleKbps', 'latencyMs', 'cpuRate', 'reducedMotion', 'runs', 'settleMs'];
  const modeKeys = mode === 'interaction'
    ? ['clickSelector', 'typeSelector', 'typeText', 'interactionSettleMs']
    : mode === 'modal'
      ? ['activeMs', 'idleMs', 'triggerClick', 'triggerUrlQuery', 'modalSelector']
      : ['activeMs', 'idleMs', 'scrollY'];

  for (const k of [...commonKeys, ...modeKeys]) {
    const bv = before.config?.[k];
    const av = after.config?.[k];
    const optionalNull = (k === 'clickSelector' || k === 'typeSelector' || k === 'typeText' || k === 'triggerClick' || k === 'triggerUrlQuery' || k === 'modalSelector');
    if (optionalNull && (bv === undefined || bv === null) && (av === undefined || av === null)) continue;
    if (bv === undefined || av === undefined) {
      warnings.push(`config.${k} missing (${formatFieldVal(bv)} vs ${formatFieldVal(av)})`);
    } else if (bv !== av) {
      warnings.push(`config.${k} differs (${formatFieldVal(bv)} vs ${formatFieldVal(av)})`);
    }
  }
  return warnings;
}

function isSplashLikeElement(el) {
  return Boolean(el && /(?:loading|splash|spinner|skeleton|boot)/i.test(el));
}

function detectLcpShift(before, after) {
  const bEl = before.median?.lcpElementSample;
  const aEl = after.median?.lcpElementSample;
  if (!bEl || !aEl) return null;
  const bTag = bEl.split(/[\s.#\[]/)[0];
  const aTag = aEl.split(/[\s.#\[]/)[0];
  if (isSplashLikeElement(bEl) && !isSplashLikeElement(aEl)) {
    return {
      nonComparable: true,
      note: `LCP candidate shifted from loading placeholder (\`${bEl}\`) to real content (\`${aEl}\`); raw LCP increase reflects content actually painting rather than a slowdown.`,
    };
  }
  if (bTag !== aTag) {
    return {
      nonComparable: false,
      note: `LCP candidate changed (\`${bEl}\` -> \`${aEl}\`).`,
    };
  }
  return null;
}

function buildRows(before, after, lcpShift) {
  const bm = before.median || {};
  const am = after.median || {};
  let specs;

  if (before.mode === 'interaction') {
    specs = [
      ['Interaction -> next paint', 'interactionToPaintMs', { unit: 'ms', lowerIsBetter: true, noiseAbs: 15 }],
      ['Event Timing max (INP proxy)', 'maxEventDurationMs', { unit: 'ms', lowerIsBetter: true, noiseAbs: 16 }],
      ['Interaction TBT', 'tbtMs', { unit: 'ms', lowerIsBetter: true, noiseAbs: 15 }],
      ['Interaction Long Tasks', 'longTaskCount', { unit: 'num', lowerIsBetter: true, noiseAbs: 0 }],
      ['Interaction CLS delta', 'clsDelta', { unit: 'cls', lowerIsBetter: true, noiseAbs: 0.01 }],
      ['RecalcStyle time', 'recalcStyleMs', { unit: 'ms1', lowerIsBetter: true, noiseAbs: 5 }],
      ['RecalcStyle count', 'recalcStyleCount', { unit: 'num', lowerIsBetter: true, noiseAbs: 5 }],
      ['Layout time', 'layoutMs', { unit: 'ms1', lowerIsBetter: true, noiseAbs: 3 }],
      ['Script time', 'scriptMs', { unit: 'ms1', lowerIsBetter: true, noiseAbs: 5 }],
      ['Triggered requests', 'triggeredRequests', { unit: 'num', lowerIsBetter: true, noiseAbs: 0, onlyIfNonZero: true }],
      ['Triggered transfer', 'triggeredTransferKB', { unit: 'kb', lowerIsBetter: true, noiseAbs: 2, onlyIfNonZero: true }],
      ['Duplicate GET requests', 'duplicateRequestCount', { unit: 'num', lowerIsBetter: true, noiseAbs: 0, onlyIfNonZero: true }],
      ['DOM nodes after', 'domNodesAfter', { unit: 'num', lowerIsBetter: true, noiseAbs: 20 }],
      ['JS heap after', 'jsHeapAfterMB', { unit: 'mb', lowerIsBetter: true, noiseAbs: 1.5 }],
    ];
  } else if (before.mode === 'modal') {
    specs = [
      ['Pre-trigger modal mounted', 'preTriggerModalMounted', { unit: 'bool', lowerIsBetter: true }],
      ['Modal open -> media ready', 'openToReadyMs', { unit: 'ms', lowerIsBetter: true, noiseAbs: 25 }],
      ['Modal net transfer', bm.triggerMode === 'url-reload' ? 'modalDeltaKB' : 'modalTransferKB', { unit: 'kb', lowerIsBetter: true, noiseAbs: 5 }],
      ['Modal image transfer', 'modalImageKB', { unit: 'kb', lowerIsBetter: true, noiseAbs: 5 }],
      ['Modal media/video transfer', 'modalMediaKB', { unit: 'kb', lowerIsBetter: true, noiseAbs: 5 }],
      ['Modal requests', 'modalRequests', { unit: 'num', lowerIsBetter: true, noiseAbs: 0 }],
      ['Modal 3rd-party transfer', 'modalThirdPartyKB', { unit: 'kb', lowerIsBetter: true, noiseAbs: 2 }],
      ['Active FPS', 'activeAvgFps', { unit: 'fps', lowerIsBetter: false, noiseAbs: 2 }],
      ['Active janky frames (>24ms)', 'activeJankyFramePct', { unit: 'pct', lowerIsBetter: true, noiseAbs: 2 }],
      ['Active RecalcStyle time', 'activeRecalcStyleMs', { unit: 'ms1', lowerIsBetter: true, noiseAbs: 5 }],
      ['Active RecalcStyle count', 'activeRecalcStyleCount', { unit: 'num', lowerIsBetter: true, noiseAbs: 5 }],
      ['Active Layout time', 'activeLayoutMs', { unit: 'ms1', lowerIsBetter: true, noiseAbs: 3 }],
      ['Active Script time', 'activeScriptMs', { unit: 'ms1', lowerIsBetter: true, noiseAbs: 8 }],
      ['Post-close residual app rAF', 'postCloseAppRafPerSec', { unit: 'rate', lowerIsBetter: true, noiseAbs: 0.5 }],
      ['Post-close active videos', 'postCloseActiveVideos', { unit: 'num', lowerIsBetter: true, noiseAbs: 0 }],
    ];
  } else {
    specs = [
      ['FCP', 'fcpMs', { unit: 'ms', lowerIsBetter: true, noiseAbs: 30 }],
      ['LCP', 'lcpMs', { unit: 'ms', lowerIsBetter: true, noiseAbs: 40 }],
      ['CLS', 'cls', { unit: 'cls', lowerIsBetter: true, noiseAbs: 0.01 }],
      ['TBT (Long Tasks)', 'tbtMs', { unit: 'ms', lowerIsBetter: true, noiseAbs: 20 }],
      ['Above-fold images ready', 'aboveFoldImagesReadyPct', { unit: 'pct', lowerIsBetter: false, noiseAbs: 2 }],
      ['Total transfer', 'totalKB', { unit: 'kb', lowerIsBetter: true, noiseAbs: 10 }],
      ['Image transfer', 'imageKB', { unit: 'kb', lowerIsBetter: true, noiseAbs: 10 }],
      ['Image requests', 'imageRequests', { unit: 'num', lowerIsBetter: true, noiseAbs: 0 }],
      ['Font transfer', 'fontKB', { unit: 'kb', lowerIsBetter: true, noiseAbs: 5, onlyIfNonZero: true }],
      ['JS transfer', 'scriptKB', { unit: 'kb', lowerIsBetter: true, noiseAbs: 10, onlyIfNonZero: true }],
      ['3rd-party transfer', 'thirdPartyKB', { unit: 'kb', lowerIsBetter: true, noiseAbs: 5, onlyIfNonZero: true }],
      ['Duplicate GET requests', 'duplicateRequestCount', { unit: 'num', lowerIsBetter: true, noiseAbs: 0, onlyIfNonZero: true }],
      ['Uncompressed text (>=30KB)', 'uncompressedLargeCount', { unit: 'num', lowerIsBetter: true, noiseAbs: 0, onlyIfNonZero: true }],
      ['Oversized visible images (>2x)', 'oversizedImageCount', { unit: 'num', lowerIsBetter: true, noiseAbs: 0, onlyIfNonZero: true }],
      ['Active window FPS', 'activeAvgFps', { unit: 'fps', lowerIsBetter: false, noiseAbs: 2 }],
      ['Active janky frames (>24ms)', 'activeJankyFramePct', { unit: 'pct', lowerIsBetter: true, noiseAbs: 2 }],
      ['Active RecalcStyle time', 'activeRecalcStyleMs', { unit: 'ms1', lowerIsBetter: true, noiseAbs: 5 }],
      ['Active Layout time', 'activeLayoutMs', { unit: 'ms1', lowerIsBetter: true, noiseAbs: 3 }],
      ['Active Script time', 'activeScriptMs', { unit: 'ms1', lowerIsBetter: true, noiseAbs: 8 }],
      ['Idle app rAF rate', 'idleAppRafPerSec', { unit: 'rate', lowerIsBetter: true, noiseAbs: 0.5 }],
      ['DOM nodes', 'domNodes', { unit: 'num', lowerIsBetter: true, noiseAbs: 20 }],
      ['JS heap', 'jsHeapMB', { unit: 'mb', lowerIsBetter: true, noiseAbs: 1.5 }],
    ];
  }

  const rows = [];
  for (const [label, key, opts] of specs) {
    const bv = bm[key];
    const av = am[key];
    if ((bv === undefined || bv === null) && (av === undefined || av === null)) continue;
    if (opts.onlyIfNonZero && !bv && !av) continue;
    if (typeof bv === 'boolean' || typeof av === 'boolean') {
      const status = bv === av ? '➖' : (!av ? '✅' : '❌');
      rows.push(`| ${label} | ${fmtVal(bv, 'bool')} | ${fmtVal(av, 'bool')} | ${bv === av ? 'unchanged' : `${fmtVal(bv, 'bool')} -> ${fmtVal(av, 'bool')}`} | ${status} |`);
    } else {
      const res = fmtDelta(bv, av, opts);
      let status = res.status;
      let deltaText = res.delta;
      if (key === 'lcpMs' && lcpShift?.nonComparable) {
        status = 'ℹ️';
        deltaText = `${res.delta.replace(/\*\*/g, '')} (element shifted)`;
      }
      rows.push(`| ${label} | ${fmtVal(bv, opts.unit)} | ${fmtVal(av, opts.unit)} | ${deltaText} | ${status} |`);
    }
  }
  return rows;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const before = JSON.parse(readFileSync(args.before, 'utf8'));
  const after = JSON.parse(readFileSync(args.after, 'utf8'));
  const staticData = args.staticJson ? JSON.parse(readFileSync(args.staticJson, 'utf8')) : null;

  const warnings = checkComparability(before, after);
  const lcpShift = before.mode === 'page' ? detectLcpShift(before, after) : null;
  const cfg = after.config || {};
  const bCfg = before.config || {};
  const lines = [];

  const windowSpec = before.mode === 'interaction'
    ? `settle \`${cfg.settleMs ?? '?'}ms\`, interactionSettle \`${cfg.interactionSettleMs ?? '?'}ms\``
    : `settle \`${cfg.settleMs ?? '?'}ms\`, active \`${cfg.activeMs ?? '?'}ms\`, idle \`${cfg.idleMs ?? '?'}ms\`${cfg.scrollY ? `, scrollY \`${cfg.scrollY}px\`` : ''}`;
  const targetLabel = normalizeTargetForCompare(after.target) || normalizeTargetForCompare(before.target) || 'unknown';
  const stubLabel = before.stubApi === after.stubApi
    ? `\`${formatFieldVal(after.stubApi)}\``
    : `\`${formatFieldVal(before.stubApi)}\` -> \`${formatFieldVal(after.stubApi)}\``;

  lines.push(`### Runtime Comparison (${before.mode} mode · ${cfg.runs || '?'} cold runs median)`);
  lines.push(`- **Target & Browser:** \`${targetLabel}\` · Chrome \`${after.chromeVersion || before.chromeVersion || 'unknown'}\` · stubApi ${stubLabel}`);
  lines.push(`- **Conditions:** \`${cfg.viewport}@${cfg.dpr}x\`, throttle \`${cfg.throttleKbps || 0} kbps / ${cfg.latencyMs || 0} ms\`, CPU \`${cfg.cpuRate || 1}x\`, reduced-motion \`${Boolean(cfg.reducedMotion)}\`, ${windowSpec}`);
  if (before.mode === 'interaction') {
    const actionDesc = [cfg.clickSelector ? `click \`${cfg.clickSelector}\`` : null, cfg.typeSelector ? `type \`${cfg.typeText ?? ''}\` into \`${cfg.typeSelector}\`` : null].filter(Boolean).join(', ');
    if (actionDesc) lines.push(`- **Interaction:** ${actionDesc}`);
  }
  if (bCfg.viewport && (bCfg.viewport !== cfg.viewport || bCfg.dpr !== cfg.dpr || bCfg.throttleKbps !== cfg.throttleKbps || bCfg.cpuRate !== cfg.cpuRate)) {
    lines.push(`- **Before conditions:** \`${bCfg.viewport}@${bCfg.dpr}x\`, throttle \`${bCfg.throttleKbps || 0} kbps / ${bCfg.latencyMs || 0} ms\`, CPU \`${bCfg.cpuRate || 1}x\``);
  }
  lines.push(`- **Versions:** Before \`${before.sha || before.label || 'before'}\` -> After \`${after.sha || after.label || 'after'}\``);
  if (warnings.length > 0) {
    lines.push(`- **⚠️ Comparability warning:** ${warnings.join('; ')}`);
  }
  if (lcpShift) {
    lines.push(`- **ℹ️ LCP context:** ${lcpShift.note}`);
  }
  lines.push('');
  lines.push('| Metric | Before | After | Delta | Status |');
  lines.push('|---|---:|---:|---:|:---:|');
  lines.push(...buildRows(before, after, lcpShift));

  const idleCallers = after.median?.idleRafTopCallersSample || after.median?.postCloseRafTopCallersSample || [];
  const idleRate = after.median?.idleAppRafPerSec ?? after.median?.postCloseAppRafPerSec ?? 0;
  if (idleCallers.length > 0 && idleRate > 2) {
    lines.push('');
    lines.push(`- **After idle rAF callers (${idleRate}/s):** ${idleCallers.map((c) => `\`${c.caller}\` (${c.samples})`).join('; ')}`);
  }

  if (staticData?.buildComparison?.entryDelta) {
    const ed = staticData.buildComparison.entryDelta;
    const jsD = fmtDelta(ed.beforeJsGzipBytes / 1024, ed.afterJsGzipBytes / 1024, { unit: 'kb', lowerIsBetter: true, noiseAbs: 2 });
    const cssD = fmtDelta(ed.beforeCssGzipBytes / 1024, ed.afterCssGzipBytes / 1024, { unit: 'kb', lowerIsBetter: true, noiseAbs: 2 });
    const totD = fmtDelta(ed.beforeGzipBytes / 1024, ed.afterGzipBytes / 1024, { unit: 'kb', lowerIsBetter: true, noiseAbs: 2 });
    lines.push('');
    lines.push('### Static Build / Entry Graph Comparison');
    lines.push('| Metric | Before | After | Delta | Status |');
    lines.push('|---|---:|---:|---:|:---:|');
    lines.push(`| Entry graph total (gzip) | ${fmtVal(ed.beforeGzipBytes / 1024, 'kb')} | ${fmtVal(ed.afterGzipBytes / 1024, 'kb')} | ${totD.delta} | ${totD.status} |`);
    lines.push(`| Entry JS (gzip) | ${fmtVal(ed.beforeJsGzipBytes / 1024, 'kb')} | ${fmtVal(ed.afterJsGzipBytes / 1024, 'kb')} | ${jsD.delta} | ${jsD.status} |`);
    lines.push(`| Entry CSS (gzip) | ${fmtVal(ed.beforeCssGzipBytes / 1024, 'kb')} | ${fmtVal(ed.afterCssGzipBytes / 1024, 'kb')} | ${cssD.delta} | ${cssD.status} |`);
    lines.push(`| Total build files | ${staticData.buildComparison.beforeFileCount} | ${staticData.buildComparison.afterFileCount} | ${staticData.buildComparison.fileCountDelta >= 0 ? '+' : ''}${staticData.buildComparison.fileCountDelta} | ${staticData.buildComparison.fileCountDelta <= 0 ? '✅' : '➖'} |`);
  }

  const output = `${lines.join('\n')}\n`;
  if (args.out) writeFileSync(args.out, output, 'utf8');
  process.stdout.write(output);
}

main();
