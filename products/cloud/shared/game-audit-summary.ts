import type { GameComplianceAuditSummary } from './game-contract.ts';

export type ComplianceReasonCategory = 'template' | 'font' | 'external' | 'ip' | 'technical' | 'china' | 'provenance';

export interface ComplianceReasonSpec {
  category: ComplianceReasonCategory;
  /** English i18n source key displayed as a compact issue pill and in visible user prompts. */
  labelKey: string;
  /** Concrete remediation instruction injected into Agent compliance turns. */
  remediation: string;
}

export const COMPLIANCE_REASON_SPECS: Readonly<Record<string, ComplianceReasonSpec>> = {
  // Template / compiled engine residue
  'built-in-template-uncached': {
    category: 'template',
    labelKey: 'Built-in template / engine residue',
    remediation: 'Detach from the built-in template and rebuild clean original game code and assets from scratch in a new project.',
  },
  'cocos-runtime-dir': {
    category: 'template',
    labelKey: 'Built-in template / engine residue',
    remediation: 'Remove compiled Cocos runtime directories and rebuild clean modular HTML5/Canvas source from scratch.',
  },
  'cocos-uuid-asset-bundles': {
    category: 'template',
    labelKey: 'Built-in template / engine residue',
    remediation: 'Remove compiled Cocos UUID asset bundles and author original local art/audio assets cleanly.',
  },
  'cocos-src-scaffolding': {
    category: 'template',
    labelKey: 'Built-in template / engine residue',
    remediation: 'Remove compiled Cocos src scaffolding and write clean modular ES source files from scratch.',
  },
  'cocos-application-bootstrap': {
    category: 'template',
    labelKey: 'Built-in template / engine residue',
    remediation: 'Remove compiled Cocos application bootstrap scripts and write an original entry shell.',
  },
  'cocos-settings-signature': {
    category: 'template',
    labelKey: 'Built-in template / engine residue',
    remediation: 'Remove compiled Cocos settings.json bundles and build an original standalone game project.',
  },
  'sharded-binary-chunks': {
    category: 'template',
    labelKey: 'Built-in template / engine residue',
    remediation: 'Remove sharded .part* binary chunks and author original clean assets and code.',
  },
  'compiled-third-party-wasm': {
    category: 'template',
    labelKey: 'Built-in template / engine residue',
    remediation: 'Remove third-party compiled engine WASM binaries and author original browser-native logic.',
  },
  'unity-webgl-build': {
    category: 'template',
    labelKey: 'Built-in template / engine residue',
    remediation: 'Detach from compiled Unity WebGL build artifacts and author original HTML5 source.',
  },
  'other-compiled-engine': {
    category: 'template',
    labelKey: 'Built-in template / engine residue',
    remediation: 'Remove compiled third-party engine exports and rebuild clean original modular code.',
  },
  'minified-non-vendor-bundle': {
    category: 'template',
    labelKey: 'Built-in template / engine residue',
    remediation: 'Replace opaque minified non-vendor JS bundles with clean, readable, modular original source files.',
  },
  'html-engine-container': {
    category: 'template',
    labelKey: 'Built-in template / engine residue',
    remediation: 'Replace compiled engine HTML shells with an original index.html entry.',
  },
  'sha256-exact-duplicate': {
    category: 'template',
    labelKey: 'High template similarity',
    remediation: 'Remove files that byte-match a built-in template and author original replacements from scratch.',
  },
  'ast-structural-clone': {
    category: 'template',
    labelKey: 'High template similarity',
    remediation: 'Rewrite scripts independently from abstract gameplay mechanics rather than copying or renaming template code.',
  },
  'image-perceptual-clone': {
    category: 'template',
    labelKey: 'High template similarity',
    remediation: 'Replace visually matching template images with original artwork in a distinct style and silhouette.',
  },

  // Fonts
  'external-web-font': {
    category: 'font',
    labelKey: 'Unlicensed or external fonts',
    remediation: 'Remove external web font links and use OS system-safe font stacks or verified SIL OFL / Apache 2.0 bundled fonts.',
  },
  'unlicensed-font-binary': {
    category: 'font',
    labelKey: 'Unlicensed or external fonts',
    remediation: 'Remove unlicensed bundled font binaries and switch to OS system-safe font stacks (or verified OFL fonts with a license file).',
  },
  'sharded-unlicensed-font': {
    category: 'font',
    labelKey: 'Unlicensed or external fonts',
    remediation: 'Remove sharded template font files and switch to OS system-safe font stacks.',
  },
  'missing-font-license-notice': {
    category: 'font',
    labelKey: 'Unlicensed or external fonts',
    remediation: 'Bundle the matching open-source LICENSE/OFL.txt notice for custom fonts or switch to OS system-safe font stacks.',
  },

  // External CDN / SDK
  'unauthorized-external-cdn-or-sdk': {
    category: 'external',
    labelKey: 'External CDN or third-party SDK',
    remediation: 'Remove external CDN scripts, tracking beacons, and third-party SDK URLs so all runtime resources stay self-contained.',
  },
  'external-runtime-url': {
    category: 'external',
    labelKey: 'External CDN or third-party SDK',
    remediation: 'Replace external runtime URLs with local relative project assets.',
  },
  'third-party-sdk-bundle': {
    category: 'external',
    labelKey: 'External CDN or third-party SDK',
    remediation: 'Remove bundled third-party SDK wrappers from the source project.',
  },

  // Protected IP
  'protected-ip-in-path': {
    category: 'ip',
    labelKey: 'Protected IP or brand reference',
    remediation: 'Rename files and directories to eliminate protected IP or source template names.',
  },
  'protected-ip-in-content': {
    category: 'ip',
    labelKey: 'Protected IP or brand reference',
    remediation: 'Replace protected IP, brand, or source template references in code and UI text with original naming.',
  },

  // Platform technical store readiness
  'empty-project': {
    category: 'technical',
    labelKey: 'Missing index.html entry',
    remediation: 'Ensure the game project contains runnable publishable files starting with root index.html.',
  },
  'missing-entry-html': {
    category: 'technical',
    labelKey: 'Missing index.html entry',
    remediation: 'Ensure a valid index.html entry exists at the project root.',
  },
  'exceeds-4mb-minigame-budget': {
    category: 'technical',
    labelKey: 'Package exceeds 4 MB limit',
    remediation: 'Reduce total publishable bundle size to <= 4 MB by optimizing oversized images/audio or removing unused assets.',
  },
  'forbidden-eval': {
    category: 'technical',
    labelKey: 'Unsafe dynamic code (eval)',
    remediation: 'Remove all direct and indirect eval() calls and replace with safe static JavaScript logic.',
  },
  'forbidden-new-function': {
    category: 'technical',
    labelKey: 'Unsafe dynamic code (eval)',
    remediation: 'Remove new Function() calls and replace with static functions.',
  },
  'forbidden-document-write': {
    category: 'technical',
    labelKey: 'Unsafe dynamic code (eval)',
    remediation: 'Remove document.write() calls and use standard DOM APIs.',
  },
  'stub-ui-placeholder': {
    category: 'technical',
    labelKey: 'Placeholder UI or alert() dialog',
    remediation: 'Remove unfinished placeholder copy ("敬请期待", "coming soon", TODO/FIXME) and dead buttons.',
  },
  'blocking-browser-alert': {
    category: 'technical',
    labelKey: 'Placeholder UI or alert() dialog',
    remediation: 'Replace blocking browser alert() calls with clean in-game UI modals or toast feedback.',
  },
  'raw-emoji-sprite-slop': {
    category: 'technical',
    labelKey: 'Raw emoji icons in scripts',
    remediation: 'Inspect the flagged JS file(s) and replace raw OS emoji glyphs used for sprites/HUD/effects with original Canvas 2D vector drawing, inline SVG icons, or local image assets.',
  },

  // China store compliance
  'missing-health-game-notice': {
    category: 'china',
    labelKey: 'Missing Health Game Notice',
    remediation: 'Add the visible "健康游戏忠告" heading and exact 48-character notice ("抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。") on the opening/title screen.',
  },
  'missing-cadpa-age-rating': {
    category: 'china',
    labelKey: 'Missing CADPA age rating',
    remediation: 'Add a clickable CADPA age-rating badge (8+/12+/16+) on the title screen that opens an age-rating notice modal containing "适龄提示说明" and "周岁" text.',
  },
  'insufficient-simplified-chinese-ui': {
    category: 'china',
    labelKey: 'Non-Simplified Chinese UI',
    remediation: 'Localize primary title, buttons, HUD labels, and end screens into Simplified Chinese.',
  },
  'forbidden-real-currency-symbol': {
    category: 'china',
    labelKey: 'Restricted store copy / currency',
    remediation: 'Replace real currency symbols (￥/¥/RMB/$X.XX/USD) with fictional in-game currency units.',
  },
  'forbidden-inducement-copy': {
    category: 'china',
    labelKey: 'Restricted store copy / currency',
    remediation: 'Remove inducement-share, cash-out, or advertising-law superlative copy from player-facing UI.',
  },
  'wechat-package-exceeds-4mb': {
    category: 'china',
    labelKey: 'Package exceeds 4 MB limit',
    remediation: 'Trim wechat-minigame/ package size to <= 4 MB.',
  },
  'wechat-invalid-game-json': {
    category: 'china',
    labelKey: 'WeChat Mini Game lifecycle gaps',
    remediation: 'Ensure wechat-minigame/game.json is valid JSON with deviceOrientation configured.',
  },
  'wechat-missing-capsule-safe-area': {
    category: 'china',
    labelKey: 'WeChat Mini Game lifecycle gaps',
    remediation: 'Handle top-right capsule safe area using wx.getMenuButtonBoundingClientRect() in wechat-minigame/game.js.',
  },
  'wechat-missing-hide-show-lifecycle': {
    category: 'china',
    labelKey: 'WeChat Mini Game lifecycle gaps',
    remediation: 'Register wx.onHide / wx.onShow background pause and resume handlers in wechat-minigame/game.js.',
  },
  'wechat-missing-audio-interruption': {
    category: 'china',
    labelKey: 'WeChat Mini Game lifecycle gaps',
    remediation: 'Register wx.onAudioInterruptionBegin / wx.onAudioInterruptionEnd handlers in wechat-minigame/game.js.',
  },
  'wechat-missing-splash-compliance': {
    category: 'china',
    labelKey: 'Missing Health Game Notice',
    remediation: 'Ensure wechat-minigame/game.js renders "健康游戏忠告" and the CADPA age-rating prompt on its opening canvas.',
  },

  // Provenance
  'missing-provenance-json': {
    category: 'provenance',
    labelKey: 'Incomplete asset provenance',
    remediation: 'Write provenance.json using the exact server-computed fileDigests from compliance audit.',
  },
  'invalid-provenance-json': {
    category: 'provenance',
    labelKey: 'Incomplete asset provenance',
    remediation: 'Fix invalid JSON syntax in provenance.json using compliance audit fileDigests.',
  },
  'invalid-provenance-schema': {
    category: 'provenance',
    labelKey: 'Incomplete asset provenance',
    remediation: 'Ensure provenance.json matches schemaVersion 1 with project, fonts, and files arrays.',
  },
  'malformed-provenance-entry': {
    category: 'provenance',
    labelKey: 'Incomplete asset provenance',
    remediation: 'Fix malformed file entries in provenance.json.',
  },
  'duplicate-provenance-entry': {
    category: 'provenance',
    labelKey: 'Incomplete asset provenance',
    remediation: 'Deduplicate repeated file paths in provenance.json.',
  },
  'uncovered-publishable-file': {
    category: 'provenance',
    labelKey: 'Incomplete asset provenance',
    remediation: 'Add every publishable client file with its exact 64-hex SHA-256 digest to provenance.json.',
  },
  'invalid-provenance-origin': {
    category: 'provenance',
    labelKey: 'Incomplete asset provenance',
    remediation: 'Use clean original or open-source-licensed origin values in provenance.json.',
  },
  'missing-provenance-license': {
    category: 'provenance',
    labelKey: 'Incomplete asset provenance',
    remediation: 'Provide a non-empty license string for every entry in provenance.json.',
  },
  'missing-provenance-category': {
    category: 'provenance',
    labelKey: 'Incomplete asset provenance',
    remediation: 'Provide a valid category for every entry in provenance.json.',
  },
  'missing-provenance-sha256': {
    category: 'provenance',
    labelKey: 'Incomplete asset provenance',
    remediation: 'Populate 64-hex sha256 digests in provenance.json from compliance audit fileDigests.',
  },
  'provenance-sha256-mismatch': {
    category: 'provenance',
    labelKey: 'Incomplete asset provenance',
    remediation: 'Refresh stale sha256 digests in provenance.json from the latest compliance audit fileDigests.',
  },
  'dangling-provenance-entry': {
    category: 'provenance',
    labelKey: 'Incomplete asset provenance',
    remediation: 'Remove deleted or non-publishable file entries from provenance.json.',
  },
};

export function isKnownComplianceReason(value: unknown): value is string {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(COMPLIANCE_REASON_SPECS, value);
}

/** Strict server-side allowlist filter for compliance audit rule IDs. */
export function filterKnownComplianceReasons(reasons: readonly unknown[] | undefined): string[] {
  if (!Array.isArray(reasons)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of reasons) {
    if (isKnownComplianceReason(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

export function isChinaStoreComplianceReason(reason: string): boolean {
  return COMPLIANCE_REASON_SPECS[reason]?.category === 'china';
}

export function complianceReasonLabelKey(reason: string): string | null {
  return COMPLIANCE_REASON_SPECS[reason]?.labelKey ?? null;
}

export function complianceReasonGuidance(reason: string): string | null {
  return COMPLIANCE_REASON_SPECS[reason]?.remediation ?? null;
}

/** Deduplicated human-readable i18n label keys for a list of compliance reason IDs. */
export function complianceReasonLabelKeys(reasons: readonly string[] | undefined, max = 4): string[] {
  if (!Array.isArray(reasons)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const reason of reasons) {
    const key = complianceReasonLabelKey(reason);
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(key);
      if (out.length >= max) break;
    }
  }
  return out;
}

const CHINA_SPLASH_NOTICE_REASONS = new Set([
  'missing-health-game-notice',
  'missing-cadpa-age-rating',
  'wechat-missing-splash-compliance',
]);

export function complianceSummaryMessageKey(audit: Pick<GameComplianceAuditSummary, 'status' | 'reasons'>): string {
  const reasons = Array.isArray(audit.reasons) ? audit.reasons : [];
  if (audit.status === 'template-risk') {
    if (reasons.some(r => COMPLIANCE_REASON_SPECS[r]?.category === 'template')) {
      return 'Template assets detected — high store rejection risk';
    }
    if (reasons.some(r => COMPLIANCE_REASON_SPECS[r]?.category === 'font')) {
      return 'Unlicensed or external web fonts detected';
    }
    if (reasons.some(r => COMPLIANCE_REASON_SPECS[r]?.category === 'external')) {
      return 'External CDN or third-party SDK detected';
    }
    if (reasons.some(r => COMPLIANCE_REASON_SPECS[r]?.category === 'ip')) {
      return 'Protected IP or brand term detected';
    }
    return 'Template assets detected — high store rejection risk';
  }
  if (reasons.length > 0 && reasons.every(r => CHINA_SPLASH_NOTICE_REASONS.has(r))) {
    return 'Missing China store notice & age rating';
  }
  if (reasons.some(isChinaStoreComplianceReason)) {
    return 'China store compliance issues found';
  }
  return 'Store technical readiness issues found';
}

export function classifyOriginalRemakeReport(report: {
  checks: ReadonlyArray<{ id: string; passed: boolean; findings: ReadonlyArray<{ rule: string }> }>;
}): Pick<GameComplianceAuditSummary, 'status' | 'reasons'> {
  const templateChecks = new Set(['engine-compile-residue', 'sha256-dedup', 'ast-code-similarity', 'image-perceptual-dedup', 'protected-ip-scan', 'fonts-and-externals']);
  const failed = report.checks.filter(check => !check.passed);
  const templateRisk = failed.some(check => templateChecks.has(check.id));
  const storeRisk = failed.some(check => check.id === 'china-store-readiness' || check.id === 'platform-review-readiness');
  return {
    status: templateRisk ? 'template-risk' : storeRisk ? 'needs-compliance' : 'clean',
    reasons: [...new Set(failed.flatMap(check => check.findings.map(finding => finding.rule)))],
  };
}
