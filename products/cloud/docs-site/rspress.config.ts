import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@rspress/core';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ledger = JSON.parse(readFileSync(join(__dirname, 'data', 'capabilities.json'), 'utf8'));
const visibleChannelCount = ledger.platforms.filter(
  (p: { hideInMatrix?: boolean }) => !p.hideInMatrix,
).length;
const siteDescription = `OpenDesign 统一游戏 SDK 文档：一套接口接入广告、存档、分享与生命周期，查询 ${visibleChannelCount} 个全球与中国游戏渠道的能力支持矩阵、导出提审规范、API 参考及 Agent 接入指南。`;

export default defineConfig({
  root: join(__dirname, 'docs'),
  outDir: join(__dirname, 'dist'),
  sitemap: {
    siteUrl: 'https://gamesdk.open-design.ai',
  },
  lang: 'zh',
  title: 'OpenDesign Game SDK',
  description: siteDescription,
  icon: '/design-system/brand/favicon.svg',
  logo: {
    light: '/design-system/opendesign-dark.svg',
    dark: '/design-system/opendesign-light.svg',
  },
  route: {
    cleanUrls: true,
  },
  // Clean Markdown twins, llms.txt & llms-full.txt are synced into docs/public by scripts/sync-content.mjs
  llms: false,
  markdown: {
    showLineNumbers: false,
  },
  search: {
    codeBlocks: true,
  },
  themeConfig: {
    darkMode: true,
    hideNavbar: 'never',
    enableScrollToTop: true,
    outlineTitle: '本页目录',
    prevPageText: '上一页',
    nextPageText: '下一页',
    searchPlaceholderText: '搜索平台、API 或接入说明…',
    searchNoResultsText: '未找到匹配内容',
    searchSuggestedQueryText: '试试搜索 ads、YouTube、微信 或 存档',
    nav: [
      { text: '许愿池', link: '/wishlist', activeMatch: '^/wishlist' },
      { text: 'llms.txt', link: '/llms.txt' },
    ],
    sidebar: {
      '/': [
        {
          sectionHeaderText: '开始',
        },
        {
          text: '平台能力矩阵',
          link: '/',
        },
        {
          text: '快速开始',
          link: '/quickstart',
        },
        {
          sectionHeaderText: '开发参考',
        },
        {
          text: 'API 参考',
          collapsible: true,
          collapsed: false,
          items: ledger.modules.map((m: { id: string; zh: string }) => ({
            text: `${m.zh}`,
            tag: m.id,
            link: `/api/${m.id}`,
          })),
        },
        {
          sectionHeaderText: '反馈与记录',
        },
        {
          text: '许愿池',
          ...(ledger.wishlist.items.length > 0 ? { tag: String(ledger.wishlist.items.length) } : {}),
          link: '/wishlist',
        },
        {
          text: '更新日志',
          link: '/changelog',
        },
      ],
    },
    footer: {
      message: 'OpenDesign Game SDK',
    },
  },
  builderConfig: {
    html: {
      tags: [
        { tag: 'link', attrs: { rel: 'alternate', type: 'text/plain', title: 'LLMs Index', href: '/llms.txt' } },
        { tag: 'link', attrs: { rel: 'alternate', type: 'application/json', title: 'Capabilities Matrix', href: '/capabilities.json' } },
        {
          tag: 'script',
          head: true,
          children:
            '(function(){var r=document.documentElement;r.setAttribute("data-motion-ui","");r.setAttribute("data-theme",r.classList.contains("rp-dark")?"dark":"light");})();',
        },
      ],
    },
    source: {
      alias: {
        '@data': join(__dirname, 'data'),
        '@components': join(__dirname, 'theme', 'components'),
      },
    },
    server: {
      headers: {
        'X-Content-Type-Options': 'nosniff',
      },
      // Rsbuild's static file server emits `text/markdown` and `text/plain` without a charset,
      // which causes browsers with non-UTF-8 fallback locales (e.g. GB18030) to mojibake Chinese text.
      setup({ server }) {
        const ensureUtf8 = (value: string | number | readonly string[] | undefined) => {
          if (typeof value !== 'string' || /charset=/i.test(value)) return value;
          return /^(text\/(markdown|plain)|application\/json)\b/i.test(value)
            ? `${value}; charset=utf-8`
            : value;
        };
        server.middlewares.use((_req, res, next) => {
          const origSetHeader = res.setHeader.bind(res);
          res.setHeader = ((name: string, value: string | number | readonly string[]) => {
            if (name.toLowerCase() === 'content-type') {
              return origSetHeader(name, ensureUtf8(value) ?? value);
            }
            return origSetHeader(name, value);
          }) as typeof res.setHeader;

          const patchHeadersArg = (input: unknown) => {
            if (Array.isArray(input)) {
              const cloned = [...input];
              for (let i = 0; i + 1 < cloned.length; i += 2) {
                if (typeof cloned[i] === 'string' && cloned[i].toLowerCase() === 'content-type') {
                  cloned[i + 1] = ensureUtf8(cloned[i + 1]) ?? cloned[i + 1];
                }
              }
              return cloned;
            }
            if (typeof input === 'object' && input !== null) {
              const record = input as Record<string, string | number | readonly string[]>;
              const cloned: Record<string, string | number | readonly string[]> = { ...record };
              for (const key of Object.keys(cloned)) {
                if (key.toLowerCase() === 'content-type') {
                  cloned[key] = ensureUtf8(cloned[key]) ?? cloned[key];
                }
              }
              return cloned;
            }
            return input;
          };

          const origWriteHead = res.writeHead.bind(res);
          res.writeHead = ((
            statusCode: number,
            statusMessage?: unknown,
            headers?: unknown,
          ) => {
            const nextStatusOrHeaders =
              typeof statusMessage === 'object' && statusMessage !== null
                ? patchHeadersArg(statusMessage)
                : statusMessage;
            const nextHeaders =
              typeof headers === 'object' && headers !== null ? patchHeadersArg(headers) : headers;
            const existing = res.getHeader('content-type');
            if (typeof existing === 'string') {
              const patched = ensureUtf8(existing);
              if (patched && patched !== existing) origSetHeader('content-type', patched);
            }
            return origWriteHead(statusCode, nextStatusOrHeaders as never, nextHeaders as never);
          }) as typeof res.writeHead;

          next();
        });
      },
    },
  },
});
