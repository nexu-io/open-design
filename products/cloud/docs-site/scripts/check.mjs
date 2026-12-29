/**
 * Deterministic validation for docs-site/data/capabilities.json, generated Markdown,
 * icon sprite references, Base UI Select hygiene (zero native <select>), and
 * OpenDesign token hygiene (zero literal hex colors in theme/index.css).
 */
import { execFileSync } from 'node:child_process';
import { access, readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLlmsFullTxt, buildLlmsTxt, buildMarkdownPages } from './markdown.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const siteRoot = resolve(__dirname, '..');
const repoRoot = resolve(siteRoot, '..');

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function assert(cond, msg) {
  if (!cond) throw new Error(`check failed: ${msg}`);
}

function assertHttpsUrl(value, label) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`check failed: invalid URL for ${label}: ${JSON.stringify(value)}`);
  }
  assert(parsed.protocol === 'https:', `${label} must use https: (${value})`);
}

function countGfmTableCells(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (/(^|[^\\])(\\\\)*\|$/.test(trimmed)) trimmed = trimmed.slice(0, -1);
  let cols = 1;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && i + 1 < trimmed.length) {
      i += 1;
      continue;
    }
    if (trimmed[i] === '|') cols += 1;
  }
  return cols;
}

function assertMarkdownTablesBalanced(md, label) {
  const lines = md.split(/\r?\n/);
  let inFence = false;
  let expectedCols = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      expectedCols = null;
      continue;
    }
    if (inFence) continue;
    const trimmed = line.trim();
    if (trimmed.startsWith('|')) {
      const cols = countGfmTableCells(trimmed);
      if (expectedCols === null) {
        expectedCols = cols;
      } else {
        assert(
          cols === expectedCols,
          `GFM table column mismatch in ${label} line ${i + 1}: expected ${expectedCols}, got ${cols} -> ${trimmed}`,
        );
      }
    } else {
      expectedCols = null;
    }
  }
}

function stripInlineCodeSpans(line) {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] === '`') {
      let ticks = 0;
      while (i + ticks < line.length && line[i + ticks] === '`') ticks += 1;
      const delim = '`'.repeat(ticks);
      const end = line.indexOf(delim, i + ticks);
      if (end !== -1) {
        i = end + ticks;
        continue;
      }
      out += delim;
      i += ticks;
      continue;
    }
    out += line[i];
    i += 1;
  }
  return out;
}

function assertNoRawHtmlTags(md, label) {
  const lines = md.split(/\r?\n/);
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const prose = stripInlineCodeSpans(line);
    const match = prose.match(/<\/?[A-Za-z]/);
    assert(
      !match,
      `unescaped HTML-like token "${match?.[0]}" in ${label} line ${i + 1}: ${line}`,
    );
  }
}

async function readAllThemeTsx(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const parts = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) parts.push(await readAllThemeTsx(full));
    else if (/\.(tsx|ts)$/.test(entry.name)) parts.push(await readFile(full, 'utf8'));
  }
  return parts.join('\n');
}

async function main() {
  const dataRaw = await readFile(join(siteRoot, 'data', 'capabilities.json'), 'utf8');
  const data = JSON.parse(dataRaw);
  assert(data.$schemaVersion === 'opendesign.game-sdk-ledger@1', 'unexpected $schemaVersion');
  assert(data.meta?.globalName === 'OpenDesignGameSDK', 'meta.globalName must be OpenDesignGameSDK');
  assertHttpsUrl(data.meta?.repoUrl, 'meta.repoUrl');
  assertHttpsUrl(data.wishlist?.githubIssuesUrl, 'wishlist.githubIssuesUrl');
  if (data.wishlist?.githubDiscussionsUrl) {
    assertHttpsUrl(data.wishlist.githubDiscussionsUrl, 'wishlist.githubDiscussionsUrl');
  }
  assert(!data.roadmap, 'roadmap section should stay removed');
  assert(!data.lintRules, 'internal lintRules (AD001-AD004) should stay removed');
  assert(Array.isArray(data.quickstart?.prompts) && data.quickstart.prompts.length >= 3, 'quickstart.prompts required');
  assert(Array.isArray(data.quickstart?.steps) && data.quickstart.steps.length === 3, 'quickstart.steps must have 3 steps');

  const statusKeys = new Set(Object.keys(data.statuses));
  const cellKeys = new Set(Object.keys(data.cellStates));
  const moduleIds = data.modules.map((m) => m.id);
  assert(new Set(moduleIds).size === moduleIds.length, 'duplicate module IDs');

  for (const m of data.modules) {
    assert(SLUG_RE.test(m.id), `invalid module slug "${m.id}"`);
    assert(typeof m.shortZh === 'string' && m.shortZh.length > 0, `missing shortZh on module ${m.id}`);
    assert(typeof m.example === 'string' && m.example.length > 0, `missing example on module ${m.id}`);
    assert(Array.isArray(m.methods) && m.methods.length > 0, `missing methods on module ${m.id}`);
  }

  const platformIds = new Set();
  for (const p of data.platforms) {
    assert(p.id && SLUG_RE.test(p.id) && !platformIds.has(p.id), `invalid, duplicate, or missing platform slug: ${p.id}`);
    assert(p.id !== 'studio-preview', 'studio-preview must not appear in external platforms matrix');
    platformIds.add(p.id);
    if (p.hideInMatrix !== undefined) {
      assert(typeof p.hideInMatrix === 'boolean', `platform ${p.id} hideInMatrix must be boolean`);
    }
    if (p.iconSprite !== undefined) {
      assert(typeof p.iconSprite === 'string' && p.iconSprite.startsWith('ri-'), `platform ${p.id} iconSprite must be a ri-* icon id`);
    }
    assert(statusKeys.has(p.status), `unknown platform status "${p.status}" on ${p.id}`);
    assert(['dom', 'non-dom'].includes(p.env), `invalid env "${p.env}" on ${p.id}`);
    assert(['china', 'global', 'both'].includes(p.region), `invalid region "${p.region}" on ${p.id} (use global/china/both)`);
    for (const mid of moduleIds) {
      const cell = p.capabilities?.[mid];
      assert(cell && cellKeys.has(cell.state), `missing or invalid capability "${mid}" on ${p.id}`);
      assert(typeof cell.note === 'string' && cell.note.length > 0, `empty capability note "${mid}" on ${p.id}`);
    }
    assert(Array.isArray(p.steps) && p.steps.length > 0, `platform ${p.id} must list steps`);
    assert(Array.isArray(p.pitfalls) && p.pitfalls.length > 0, `platform ${p.id} must list pitfalls`);
    for (const link of p.links ?? []) assertHttpsUrl(link.url, `platform.${p.id}.links`);
    if (p.icon === null) {
      assert(
        typeof p.monogram === 'string' && p.monogram.trim().length > 0,
        `platform ${p.id} with icon: null must specify a non-empty monogram fallback`,
      );
    } else if (typeof p.icon === 'string' && p.icon.length > 0) {
      if (p.icon.startsWith('/design-system/')) {
        const iconDiskPath = join(repoRoot, 'packages', 'design-system', p.icon.slice('/design-system/'.length));
        await access(iconDiskPath);
      } else if (p.icon.startsWith('/platform-logos/')) {
        const iconDiskPath = join(siteRoot, 'assets', 'platforms', p.icon.slice('/platform-logos/'.length));
        await access(iconDiskPath);
      } else {
        assert(false, `platform icon must live under /design-system/ or /platform-logos/: ${p.icon}`);
      }
    } else {
      assert(false, `platform ${p.id} icon must be a non-empty asset path or null`);
    }
  }

  for (const p of data.platforms) {
    if (p.via !== undefined) {
      assert(platformIds.has(p.via), `platform ${p.id} references unknown via provider "${p.via}"`);
    }
  }

  assert(Array.isArray(data.wishlist?.items), 'wishlist.items must be an array');
  for (const w of data.wishlist.items) {
    assert(SLUG_RE.test(w.id), `invalid wishlist slug "${w.id}"`);
    assert(statusKeys.has(w.status), `unknown wishlist status "${w.status}" on ${w.id}`);
  }

  // Verify Markdown & llms.txt generation, GFM table column balance, and HTML tag escaping
  const pages = buildMarkdownPages(data);
  for (const page of pages) {
    assertMarkdownTablesBalanced(page.markdown, `pages/${page.slug}.md`);
    assertNoRawHtmlTags(page.markdown, `pages/${page.slug}.md`);
  }
  const llms = buildLlmsTxt(data, pages);
  const full = buildLlmsFullTxt(data, pages);
  assertNoRawHtmlTags(llms, 'llms.txt');
  assertNoRawHtmlTags(full, 'llms-full.txt');
  const expectedPages = data.platforms.length + data.modules.length + 6;
  assert(pages.length === expectedPages, `unexpected page count: ${pages.length} (expected ${expectedPages})`);
  assert(llms.includes('/pages/overview.md'), 'llms.txt missing overview');
  assert(llms.includes('/pages/api-ads.md'), 'llms.txt missing per-module API pages');
  assert(full.length > 4000, 'llms-full.txt unexpectedly short');
  assert(!/\bAD00[1-9]\b/.test(full), 'internal AD00x lint code leaked into generated Markdown');
  assert(!/联调|错误码/.test(full), 'internal jargon leaked into generated Markdown');
  assert(!/海外|国内/.test(full), 'China-centric region terms ("海外"/"国内") forbidden; use global-first wording ("全球"/"中国")');

  // Verify theme/index.css contains zero hard-coded literal hex colors (consume --motion-* tokens only)
  const css = await readFile(join(siteRoot, 'theme', 'index.css'), 'utf8');
  const strippedCss = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const hexMatches = strippedCss.match(/#[0-9a-fA-F]{3,8}\b/g);
  assert(!hexMatches, `literal hex colors forbidden in docs-site/theme/index.css: ${hexMatches?.join(', ')}`);

  // Verify backdrop blur is not applied to modal/drawer overlays
  assert(!/\.od-backdrop\s*\{[^}]*backdrop-filter\s*:/s.test(strippedCss), '.od-backdrop must not use backdrop-filter blur');

  // Verify every platform logo in assets/platforms has an entry in sources.json and NOTICE.md exists
  const platformAssetsDir = join(siteRoot, 'assets', 'platforms');
  await access(join(platformAssetsDir, 'NOTICE.md'));
  const sourcesJson = JSON.parse(await readFile(join(platformAssetsDir, 'sources.json'), 'utf8'));
  const assetEntries = await readdir(platformAssetsDir);
  for (const name of assetEntries) {
    if (/\.(svg|png|webp|jpg|jpeg)$/i.test(name)) {
      assert(sourcesJson[name]?.source && sourcesJson[name]?.usageBasis, `missing source/usageBasis metadata in assets/platforms/sources.json for ${name}`);
    }
  }

  // Verify zero native HTML select controls inside theme TSX files
  const themeSrc = await readAllThemeTsx(join(siteRoot, 'theme'));
  const strippedTheme = themeSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert(!/<select\b/.test(strippedTheme), 'native <select> forbidden; use @base-ui/react Select');
  assert(!/海外|国内/.test(strippedTheme), 'China-centric region terms ("海外"/"国内") forbidden in theme components');

  // Verify visitor GitHub Issue URLs do not pass `labels` query parameter (404 without triage perms)
  assert(!/new URLSearchParams\([^)]*\blabels\b/.test(strippedTheme), 'GitHub new-issue URLs must not include labels query param');

  // Verify every /design-system/ path referenced in theme TSX and rspress.config.ts exists on disk
  const rspressConfigSrc = await readFile(join(siteRoot, 'rspress.config.ts'), 'utf8');
  const dsRefs = new Set(
    [...`${themeSrc}\n${rspressConfigSrc}`.matchAll(/\/design-system\/([a-zA-Z0-9._/-]+)/g)].map((m) => m[1]),
  );
  for (const rel of dsRefs) {
    await access(join(repoRoot, 'packages', 'design-system', rel));
  }

  // Verify hero illustration provenance notice and every /hero/ path referenced in theme TSX
  const heroDir = join(siteRoot, 'assets', 'hero');
  await access(join(heroDir, 'NOTICE.md'));
  const heroRefs = new Set(
    [...themeSrc.matchAll(/\/hero\/([a-zA-Z0-9._-]+)/g)].map((m) => m[1]),
  );
  assert(heroRefs.size > 0, 'expected at least one /hero/ illustration referenced in theme TSX');
  for (const rel of heroRefs) {
    await access(join(heroDir, rel));
  }

  // Verify every sprite icon referenced in theme TSX and capabilities.json exists in icons.svg
  const sprite = await readFile(join(repoRoot, 'packages', 'design-system', 'icons.svg'), 'utf8');
  const validIcons = new Set([...sprite.matchAll(/<symbol[^>]*id="([^"]+)"/g)].map((m) => m[1]));
  const usedIcons = new Set([...`${themeSrc}\n${dataRaw}`.matchAll(/\bri-[a-z0-9-]+/g)].map((m) => m[0]));
  const missingIcons = [...usedIcons].filter((id) => !validIcons.has(id));
  assert(missingIcons.length === 0, `unknown Remix sprite icons: ${missingIcons.join(', ')}`);

  const visibleCount = data.platforms.filter((p) => !p.hideInMatrix).length;
  const hiddenCount = data.platforms.length - visibleCount;
  console.log(
    `OK: ${visibleCount} matrix channels (+${hiddenCount} underlying export runtimes) × ${data.modules.length} modules, ${pages.length} MD pages, ${usedIcons.size} verified sprite icons, 0 literal hex colors, 0 native <select>.`,
  );

  if (process.argv.includes('--drift')) {
    await checkCodeDrift(data, platformIds);
  }
}

/* Maps Studio ENABLED_PUBLISH_PLATFORMS IDs to ledger platform IDs */
const STUDIO_TO_LEDGER_PLATFORM = {
  wechat: 'wechat',
  'douyin-minigame': 'douyin',
  qq: 'qq',
  taptap: 'taptap',
  xiaohongshu: 'xiaohongshu',
  douyin: 'douyin-space',
  playgama: 'playgama',
  itch: 'itch',
  telegram: 'telegram',
  openpaas: 'sud-openpaas',
};

async function readRepoSource(relPath, gitRef) {
  if (gitRef) {
    return execFileSync('git', ['show', `${gitRef}:${relPath}`], { cwd: repoRoot, encoding: 'utf8' });
  }
  return readFile(join(repoRoot, relPath), 'utf8');
}

async function checkCodeDrift(data, ledgerPlatformIds) {
  const refArg = process.argv.find((a) => a.startsWith('--ref='));
  let gitRef = refArg ? refArg.slice('--ref='.length) : null;

  // Fall back to origin/main automatically when checking from a branch without packages/opengame-sdk yet
  if (!gitRef) {
    try {
      await access(join(repoRoot, 'packages', 'opengame-sdk', 'src', 'bridges', 'common.ts'));
    } catch {
      gitRef = 'origin/main';
    }
  }

  const label = gitRef || 'working-tree';
  const platformsTs = await readRepoSource('studio/src/super-agent/gamePublish/platforms.ts', gitRef);
  const enabledMatch = platformsTs.match(/ENABLED_PUBLISH_PLATFORMS[^=]*=\s*\[([^\]]+)\]/s);
  assert(enabledMatch, `could not parse ENABLED_PUBLISH_PLATFORMS from ${label}`);
  const studioIds = [...enabledMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const missingFromLedger = [];
  for (const sid of studioIds) {
    const lid = STUDIO_TO_LEDGER_PLATFORM[sid] ?? sid;
    if (!ledgerPlatformIds.has(lid)) missingFromLedger.push(`${sid} -> ${lid}`);
  }
  assert(
    missingFromLedger.length === 0,
    `drift (${label}): Studio publish platform(s) missing from capabilities.json: ${missingFromLedger.join(', ')}`,
  );

  const commonTs = await readRepoSource('packages/opengame-sdk/src/bridges/common.ts', gitRef);
  const verMatch = commonTs.match(/bridge\.sdkVersion\s*=\s*'([^']+)'/);
  assert(verMatch, `could not parse bridge.sdkVersion from ${label}`);
  assert(
    data.meta.version === verMatch[1],
    `drift (${label}): meta.version "${data.meta.version}" !== bridge.sdkVersion "${verMatch[1]}"`,
  );
  const bridgeTs = await readRepoSource('packages/opengame-sdk/src/core/bridge.ts', gitRef);
  const coreVerMatch = bridgeTs.match(/OPENGAME_SDK_VERSION\s*=\s*'([^']+)'/);
  assert(coreVerMatch, `could not parse OPENGAME_SDK_VERSION from ${label}`);
  assert(
    coreVerMatch[1] === verMatch[1],
    `drift (${label}): OPENGAME_SDK_VERSION "${coreVerMatch[1]}" !== bridge.sdkVersion "${verMatch[1]}"`,
  );
  const sdkPkg = JSON.parse(await readRepoSource('packages/opengame-sdk/package.json', gitRef));
  assert(
    sdkPkg.version === verMatch[1],
    `drift (${label}): @opengame/sdk package.json version "${sdkPkg.version}" !== bridge.sdkVersion "${verMatch[1]}"`,
  );

  const gamePkgTs = await readRepoSource('studio/src/super-agent/gamePublish/gamePackage.ts', gitRef);
  const limitMatch = gamePkgTs.match(/PLATFORM_LIMIT_MB[^=]*=\s*\{([^}]+)\}/);
  if (limitMatch) {
    for (const [key, lid] of [
      ['douyin', 'douyin-space'],
      ['xiaohongshu', 'xiaohongshu'],
    ]) {
      const m = limitMatch[1].match(new RegExp(`\\b${key}:\\s*(\\d+)`));
      if (m) {
        const plat = data.platforms.find((p) => p.id === lid);
        assert(
          plat?.sizeLimit.includes(`${m[1]} MiB`),
          `drift (${label}): ${lid}.sizeLimit "${plat?.sizeLimit}" should reflect ${m[1]} MiB`,
        );
      }
    }
  }

  const playgamaTs = await readRepoSource('shared/game-sdk/playgama-bridge.ts', gitRef);
  const pgLimitMatch = playgamaTs.match(/export const PLAYGAMA_MAX_ARCHIVE_MB\s*=\s*(\d+)/);
  assert(pgLimitMatch, `could not parse PLAYGAMA_MAX_ARCHIVE_MB from ${label}`);
  const pgPlat = data.platforms.find((p) => p.id === 'playgama');
  assert(
    pgPlat?.sizeLimit.includes(`${pgLimitMatch[1]} MiB`),
    `drift (${label}): playgama.sizeLimit "${pgPlat?.sizeLimit}" should reflect ${pgLimitMatch[1]} MiB`,
  );

  // Verify lifecycle Promise contract, sdkVersion propagation, and standard bridge module parity
  const lifecycleMod = data.modules.find((m) => m.id === 'lifecycle');
  for (const methodName of ['firstFrameReady', 'ready', 'gameplayStart', 'gameplayStop']) {
    const fn = lifecycleMod?.methods.find((item) => item.sig === `lifecycle.${methodName}()`);
    assert(fn?.returns?.includes('Promise<void>'), `drift (${label}): lifecycle.${methodName}() must document Promise<void> for Playgama`);
  }

  const pgUsesStdModules = /buildStandardSdkModulesSnippet\s*\(\s*['"]playgama['"]/.test(playgamaTs);
  if (pgUsesStdModules) {
    assert(
      !pgPlat?.capabilities?.lifecycle?.note.includes('未设置 sdkVersion'),
      `drift (${label}): playgama-bridge.ts sets sdkVersion via buildStandardSdkModulesSnippet; update lifecycle note`,
    );
    for (const modId of ['device', 'share', 'engagement']) {
      assert(
        pgPlat?.capabilities?.[modId]?.state !== 'planned',
        `drift (${label}): playgama-bridge.ts mounts ${modId} via buildStandardSdkModulesSnippet; update capabilities.${modId}`,
      );
    }
  }

  const openpaasTs = await readRepoSource('shared/game-sdk/openpaas-bridge.ts', gitRef);
  const sudPlat = data.platforms.find((p) => p.id === 'sud-openpaas');
  if (/existing\.platform\s*=/.test(openpaasTs)) {
    assert(
      sudPlat?.capabilities?.platform?.state === 'supported',
      `drift (${label}): openpaas-bridge.ts mounts platform module; update sud-openpaas capabilities.platform`,
    );
  }

  if (studioIds.includes('crazygames') && /target === 'crazygames'/.test(gamePkgTs)) {
    const cgPlat = data.platforms.find((p) => p.id === 'crazygames');
    assert(
      cgPlat && cgPlat.status !== 'planned' && cgPlat.status !== 'wishlist',
      `drift (${label}): Studio already exports crazygames packages; update crazygames status from "${cgPlat?.status}"`,
    );
  }

  assert(!/未设置 sdkVersion/.test(buildLlmsFullTxt(data, buildMarkdownPages(data))), `drift (${label}): stale "未设置 sdkVersion" text found in generated Markdown`);

  console.log(
    `DRIFT OK (${label}): ${studioIds.length}/${studioIds.length} Studio publish platforms mapped, sdkVersion=${verMatch[1]}, package limits & bridge contracts aligned.`,
  );
}

main().catch((err) => {
  console.error(err.message || err);
  process.exitCode = 1;
});
