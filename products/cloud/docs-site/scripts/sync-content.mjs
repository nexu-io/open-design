/**
 * Syncs maintained OpenDesign design-system assets, agent-friendly Markdown twins
 * (llms.txt, llms-full.txt, sitemap.md, pages/*.md, <route>.md), capabilities.json,
 * and MDX source pages from data/capabilities.json for Rspress.
 */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLlmsFullTxt, buildLlmsTxt, buildMarkdownPages, escMdCell } from './markdown.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const siteRoot = resolve(__dirname, '..');
const repoRoot = resolve(siteRoot, '..');
const dsRoot = join(repoRoot, 'packages', 'design-system');
const docsRoot = join(siteRoot, 'docs');
const publicRoot = join(docsRoot, 'public');

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Copy only design-system assets referenced by docs-site plus matching license/attribution notices.
// CSS tokens and font binaries are imported directly from packages/design-system in theme/index.css
// and bundled by Rspress/Rsbuild.
const DESIGN_SYSTEM_STATIC_FILES = [
  'icons.svg',
  'remix-icon-LICENSE.txt',
  'remix-icon-NOTICE.txt',
  'opendesign-light.svg',
  'opendesign-dark.svg',
  'opendesign-logo-SOURCE.md',
  'brand/favicon.svg',
  'fonts/Albert-Sans-OFL.txt',
  'fonts/IBM-Plex-Mono-OFL.txt',
  'fonts/Instrument-Serif-OFL.txt',
  'fonts/NOTICES.txt',
  'platforms/NOTICE.md',
  'platforms/sources.json',
  'platforms/CC0-LICENSE.txt',
  'platforms/remix-icon-LICENSE.txt',
  'providers/openai.svg',
  'providers/anthropic.svg',
  'providers/cursor.svg',
  'providers/claudecode-color.svg',
  'providers/codex-color.svg',
  'providers/NOTICE.md',
  'providers/sources.json',
  'providers/lobe-icons-LICENSE.txt',
  'providers/cherry-ui-LICENSE.txt',
];

function assertSafeSlug(value, kind) {
  if (typeof value !== 'string' || !SLUG_RE.test(value)) {
    throw new Error(`Invalid ${kind} slug: ${JSON.stringify(value)}`);
  }
  return value;
}

function assertHttpsUrl(value, label) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Invalid URL for ${label}: ${JSON.stringify(value)}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Public URL for ${label} must use https: (${value})`);
  }
}

function escYaml(str) {
  return JSON.stringify(String(str ?? ''));
}

function escMdxText(str) {
  return String(str ?? '')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function copySingleFile(src, dest) {
  await mkdir(dirname(dest), { recursive: true });
  await cp(src, dest);
}

async function main() {
  const raw = await readFile(join(siteRoot, 'data', 'capabilities.json'), 'utf8');
  const data = JSON.parse(raw);

  // Validate slugs and public URLs before emitting paths or MDX attributes
  assertHttpsUrl(data.meta?.repoUrl, 'meta.repoUrl');
  assertHttpsUrl(data.wishlist?.githubIssuesUrl, 'wishlist.githubIssuesUrl');
  if (data.wishlist?.githubDiscussionsUrl) {
    assertHttpsUrl(data.wishlist.githubDiscussionsUrl, 'wishlist.githubDiscussionsUrl');
  }
  for (const m of data.modules) assertSafeSlug(m.id, 'module');
  for (const p of data.platforms) {
    assertSafeSlug(p.id, 'platform');
    for (const link of p.links ?? []) assertHttpsUrl(link.url, `platform.${p.id}.links`);
  }
  for (const w of data.wishlist?.items ?? []) assertSafeSlug(w.id, 'wishlist');

  const pages = buildMarkdownPages(data);

  // 1. Sync only referenced design-system assets & license files into docs/public/design-system
  const dsOut = join(publicRoot, 'design-system');
  await rm(dsOut, { recursive: true, force: true });
  await mkdir(dsOut, { recursive: true });
  const dsFiles = new Set(DESIGN_SYSTEM_STATIC_FILES);
  for (const p of data.platforms) {
    if (typeof p.icon === 'string' && p.icon.startsWith('/design-system/')) {
      dsFiles.add(p.icon.slice('/design-system/'.length));
    }
  }
  for (const rel of dsFiles) {
    await copySingleFile(join(dsRoot, rel), join(dsOut, rel));
  }

  // 1b. Sync additional platform brand logos into docs/public/platform-logos
  const logosSrc = join(siteRoot, 'assets', 'platforms');
  const logosOut = join(publicRoot, 'platform-logos');
  await rm(logosOut, { recursive: true, force: true });
  await cp(logosSrc, logosOut, { recursive: true });

  // 1c. Sync root hero banner artwork into docs/public/hero
  const heroSrc = join(siteRoot, 'assets', 'hero');
  const heroOut = join(publicRoot, 'hero');
  await rm(heroOut, { recursive: true, force: true });
  await cp(heroSrc, heroOut, { recursive: true });

  // 2. Emit single-source JSON & agent-friendly Markdown files into docs/public/
  await writeFile(join(publicRoot, 'capabilities.json'), `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  const llmsTxt = buildLlmsTxt(data, pages);
  await writeFile(join(publicRoot, 'llms.txt'), llmsTxt, 'utf8');
  await writeFile(join(publicRoot, 'sitemap.md'), llmsTxt, 'utf8');
  await writeFile(join(publicRoot, 'llms-full.txt'), buildLlmsFullTxt(data, pages), 'utf8');

  const pagesOut = join(publicRoot, 'pages');
  await rm(pagesOut, { recursive: true, force: true });
  await rm(join(publicRoot, 'api'), { recursive: true, force: true });
  await rm(join(publicRoot, 'platforms'), { recursive: true, force: true });
  await mkdir(pagesOut, { recursive: true });

  const manifest = [];
  for (const page of pages) {
    await writeFile(join(pagesOut, `${page.slug}.md`), page.markdown, 'utf8');
    // Also expose <route>.md shorthand (e.g. /quickstart.md, /api/ads.md, /wishlist.md)
    const relRoute = page.route === '/' ? 'index' : page.route.replace(/^\/+|\/+$/g, '');
    const twinPath = join(publicRoot, `${relRoute}.md`);
    await mkdir(dirname(twinPath), { recursive: true });
    await writeFile(twinPath, page.markdown, 'utf8');
    manifest.push({
      slug: page.slug,
      route: page.route,
      title: page.title,
      section: page.section,
      description: page.description,
    });
  }
  await writeFile(join(pagesOut, 'index.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  // Emit static hosting headers for Cloudflare Pages / Workers Static Assets so UTF-8 Markdown
  // & text twins never mojibake. Keep a single non-overlapping splat per extension (`*` matches
  // across `/` on Cloudflare) to avoid duplicate comma-joined Content-Type header values.
  const staticHeaders = [
    '/*.md',
    '  Content-Type: text/markdown; charset=utf-8',
    '/*.txt',
    '  Content-Type: text/plain; charset=utf-8',
    '/*.json',
    '  Content-Type: application/json; charset=utf-8',
    '',
  ].join('\n');
  await writeFile(join(publicRoot, '_headers'), staticHeaders, 'utf8');

  // 3. Generate MDX documentation pages (keep custom author files outside managed dirs)
  await rm(join(docsRoot, 'api'), { recursive: true, force: true });
  await rm(join(docsRoot, 'platforms'), { recursive: true, force: true });
  await mkdir(join(docsRoot, 'api'), { recursive: true });
  await mkdir(join(docsRoot, 'platforms'), { recursive: true });

  // Home: Platform Capability Matrix
  const visibleChannelCount = data.platforms.filter((p) => !p.hideInMatrix).length;
  const homeDescription = `OpenDesign 统一游戏 SDK 文档：一套接口接入广告、存档、分享与生命周期，查询 ${visibleChannelCount} 个全球与中国游戏渠道的能力支持矩阵、导出提审规范、API 参考及 Agent 接入指南。`;
  const indexMdx = [
    '---',
    'title: OpenDesign Game SDK',
    'titleSuffix: 多平台游戏分发与能力文档',
    `description: ${escYaml(homeDescription)}`,
    '---',
    '',
    "import { CapabilityMatrix, ModuleCards, NextStepCards } from '../theme/components/CapabilityMatrix';",
    '',
    '# 平台能力矩阵',
    '',
    `汇总 ${visibleChannelCount} 个全球与中国游戏渠道的 SDK 支持状态与导出能力。点击平台名称查看导出与提审规范，点击任意格子查看说明。`,
    '',
    '## 能力矩阵',
    '',
    '<CapabilityMatrix />',
    '',
    '## SDK 能力',
    '',
    '选择一个能力查看 Agent 对话示例、方法签名与各平台支持详情。',
    '',
    '<ModuleCards />',
    '',
    '## 开始使用',
    '',
    '<NextStepCards />',
    '',
  ].join('\n');
  await writeFile(join(docsRoot, 'index.mdx'), indexMdx, 'utf8');

  // Quickstart: Agent-native Super Agent guide
  const quickstartMdx = [
    '---',
    'title: 快速开始',
    `description: ${escYaml('在 OpenGame 中用对话向 Super Agent 接入 SDK 的示例与三步流程。')}`,
    '---',
    '',
    "import { QuickstartPrompts, QuickstartSteps, QuickstartGuarantees } from '../theme/components/QuickstartViews';",
    "import { ModuleCards } from '../theme/components/CapabilityMatrix';",
    '',
    '# 用对话给游戏接入 SDK',
    '',
    '在 OpenGame 制作游戏时，不需要手写配置文件，也不用翻各家平台文档——直接告诉 Super Agent 你想要的功能，它会按统一接口接入 `window.OpenDesignGameSDK`；导出 Playgama 或已迁移入口的 SUD OpenPaaS 包时自动注入对应桥接，在线分享链接会自动注入静默 Web 兜底 SDK。',
    '',
    '## 直接对 Super Agent 说',
    '',
    '挑一个常见场景，复制下方指令发给 Super Agent 即可完成接入。',
    '',
    '<QuickstartPrompts />',
    '',
    '## 三步完成发布',
    '',
    '<QuickstartSteps />',
    '',
    '## 接入约定与导出边界',
    '',
    '以下明确哪些由导出流程自动注入、哪些需在游戏逻辑中显式实现。',
    '',
    '<QuickstartGuarantees />',
    '',
    '## 浏览 API 参考',
    '',
    `所有能力统一挂载在 \`window.${data.meta.globalName}\`，点击进入各自详情页。`,
    '',
    '<ModuleCards compact />',
    '',
  ].join('\n');
  await writeFile(join(docsRoot, 'quickstart.mdx'), quickstartMdx, 'utf8');

  // API Overview
  const apiIndexMdx = [
    '---',
    'title: API 参考',
    `description: ${escYaml('OpenDesign Game SDK 7 大能力模块总览。')}`,
    '---',
    '',
    "import { ModuleCards } from '../../theme/components/CapabilityMatrix';",
    '',
    '# API 参考',
    '',
    `所有能力通过全局对象 \`window.${data.meta.globalName}\` 访问，建议使用可选链 \`?.\` 调用以保证纯 H5 导出或独立运行时的兼容性。Playgama、SUD OpenPaaS 与在线分享兜底桥接均统一暴露 \`sdkVersion: "${data.meta.version}"\`。`,
    '',
    '## 全部能力模块',
    '',
    '<ModuleCards />',
    '',
  ].join('\n');
  await writeFile(join(docsRoot, 'api', 'index.mdx'), apiIndexMdx, 'utf8');

  // Per-module API pages (native MDX tables + Shiki JS code blocks + interactive cards/drawer!)
  for (const m of data.modules) {
    const lines = [
      '---',
      `title: ${escYaml(m.zh)}`,
      `description: ${escYaml(m.summary)}`,
      '---',
      '',
      "import { ApiPromptCards, ApiPlatformTable } from '../../theme/components/ApiViews';",
      '',
      `# ${m.zh}（${m.name}）`,
      '',
      escMdxText(m.summary),
      '',
    ];

    if (m.prompts?.length) {
      lines.push(
        '## 对 Agent 这样说',
        '',
        '在 OpenGame 里直接发送下面任意一句给 Super Agent，无需手写调用代码。',
        '',
        `<ApiPromptCards moduleId={${JSON.stringify(m.id)}} />`,
        '',
      );
    }

    lines.push(
      '## 接口列表',
      '',
      `挂载于 \`window.${data.meta.globalName}\`，建议配合可选链 \`?.\` 调用。`,
      '',
      '| 方法 | 返回值 | 说明 |',
      '| :--- | :--- | :--- |',
      ...m.methods.map((fn) => `| \`${escMdCell(fn.sig)}\` | \`${escMdCell(fn.returns || 'void')}\` | ${escMdCell(escMdxText(fn.desc))} |`),
      '',
    );

    if (m.returnShape) {
      lines.push(`> **AdResult 结构**：\`${m.returnShape}\``, '');
    }

    lines.push(
      '## 调用示例',
      '',
      '```js',
      m.example,
      '```',
      '',
    );

    if (m.tips?.length) {
      lines.push(
        '## 使用建议',
        '',
        ...m.tips.map((t) => `- ${escMdxText(t)}`),
        '',
      );
    }

    lines.push(
      '## 各平台支持情况',
      '',
      '点击平台名称查看包体限制、分成与发布步骤。',
      '',
      `<ApiPlatformTable moduleId={${JSON.stringify(m.id)}} />`,
      '',
    );

    await writeFile(join(docsRoot, 'api', `${m.id}.mdx`), lines.join('\n'), 'utf8');
  }

  // Deep-linked platform pages (not listed in main sidebar)
  for (const p of data.platforms) {
    const pLines = [
      '---',
      `title: ${escYaml(p.name)}`,
      `description: ${escYaml(p.tagline)}`,
      '---',
      '',
      "import { PlatformHeaderMeta, PlatformSpecs, PlatformCapTable, PlatformLinks } from '../../theme/components/PlatformViews';",
      '',
      `# ${p.name}`,
      '',
      `<PlatformHeaderMeta platformId={${JSON.stringify(p.id)}} />`,
      '',
      escMdxText(p.tagline),
      '',
      '## 基本信息',
      '',
      `<PlatformSpecs platformId={${JSON.stringify(p.id)}} />`,
      '',
      '## 能力支持',
      '',
      `<PlatformCapTable platformId={${JSON.stringify(p.id)}} />`,
      '',
      '## 发布步骤',
      '',
      ...p.steps.map((s, idx) => `${idx + 1}. ${escMdxText(s)}`),
      '',
      '## 注意事项',
      '',
      ...p.pitfalls.map((s) => `- ${escMdxText(s)}`),
      '',
    ];

    if (p.links.length) {
      pLines.push('## 官方链接', '', `<PlatformLinks platformId={${JSON.stringify(p.id)}} />`, '');
    }

    await writeFile(join(docsRoot, 'platforms', `${p.id}.mdx`), pLines.join('\n'), 'utf8');
  }

  // Wishlist
  const wishlistMdx = [
    '---',
    'title: 许愿池',
    `description: ${escYaml('希望 OpenDesign Game SDK 下一步支持哪些平台或能力？点票支持或提交新需求。')}`,
    '---',
    '',
    "import { WishlistBoard } from '../theme/components/WishlistBoard';",
    '',
    '# 许愿池',
    '',
    '希望 OpenDesign Game SDK 下一步支持哪些平台或能力？点票支持或提交新需求。',
    '',
    '<WishlistBoard />',
    '',
  ].join('\n');
  await writeFile(join(docsRoot, 'wishlist.mdx'), wishlistMdx, 'utf8');

  // Changelog
  const changelogMdx = [
    '---',
    'title: 更新日志',
    `description: ${escYaml('SDK 能力与平台支持的重要更新记录。')}`,
    '---',
    '',
    "import { ChangelogTimeline } from '../theme/components/ChangelogTimeline';",
    '',
    '# 更新日志',
    '',
    'SDK 能力与平台支持的重要更新记录。',
    '',
    '<ChangelogTimeline />',
    '',
  ].join('\n');
  await writeFile(join(docsRoot, 'changelog.mdx'), changelogMdx, 'utf8');

  // Agent Index (linked from topbar / sidebar footer / Copy menu)
  const agentIndexMdx = [
    '---',
    'title: AI 文档索引',
    `description: ${escYaml('所有文档均提供纯文本 Markdown 与结构化 JSON。')}`,
    '---',
    '',
    "import { AgentIndexView } from '../theme/components/AgentIndexView';",
    '',
    '# AI 文档索引',
    '',
    '所有文档均提供纯文本 Markdown 与结构化 JSON，可直接提供给 ChatGPT、Claude、Cursor、Claude Code 或 Codex。',
    '',
    '<AgentIndexView />',
    '',
  ].join('\n');
  await writeFile(join(docsRoot, 'agent-index.mdx'), agentIndexMdx, 'utf8');

  console.log(
    `Synced ${data.modules.length} API MDX pages, ${data.platforms.length} platform MDX pages, ${pages.length} plain .md twins, llms.txt & design-system assets.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
