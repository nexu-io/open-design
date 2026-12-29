import React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Menu } from '@base-ui/react/menu';
import { useLocation } from '@rspress/core/runtime';
import {
  SpriteIcon,
  copyToClipboard,
  getJsonSliceForRoute,
  routeToSlug,
  showToast,
} from './shared';

export function SplitCopyButton() {
  const { pathname } = useLocation();
  const slug = routeToSlug(pathname);
  const mdPath = `/pages/${encodeURIComponent(slug)}.md`;
  const [copied, setCopied] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [mcpOpen, setMcpOpen] = React.useState(false);
  const mdCacheRef = React.useRef<Map<string, string>>(new Map());

  const fetchMarkdown = React.useCallback(async () => {
    const cached = mdCacheRef.current.get(slug);
    if (cached) return cached;
    const res = await fetch(mdPath);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    mdCacheRef.current.set(slug, text);
    return text;
  }, [mdPath, slug]);

  // Pre-warm cache when opening menu so external AI launch keeps the user gesture synchronous.
  React.useEffect(() => {
    if (!menuOpen || mdCacheRef.current.has(slug)) return;
    void fetchMarkdown().catch(() => {});
  }, [fetchMarkdown, menuOpen, slug]);

  const handleCopyMd = async () => {
    try {
      const md = await fetchMarkdown();
      const ok = await copyToClipboard(md, '已复制 Markdown');
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }
    } catch {
      const fallbackOk = await copyToClipboard(window.location.href, 'Markdown 获取失败，已复制页面链接', {
        silentError: true,
      });
      if (!fallbackOk) showToast('无法获取或复制页面 Markdown，请点击「View as Markdown」手动复制', 'error');
    }
  };

  const handleCopyJson = async () => {
    await copyToClipboard(JSON.stringify(getJsonSliceForRoute(pathname), null, 2), '已复制 JSON');
  };

  const handleOpenLlm = async (provider: 'chatgpt' | 'claude') => {
    const name = provider === 'chatgpt' ? 'ChatGPT' : 'Claude';
    const buildUrl = (prompt: string) =>
      provider === 'chatgpt'
        ? `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`
        : `https://claude.ai/new?q=${encodeURIComponent(prompt)}`;

    let md = mdCacheRef.current.get(slug);
    if (!md) {
      try {
        md = await fetchMarkdown();
      } catch {
        showToast(`无法读取当前页 Markdown，请改用「View as Markdown」后粘贴到 ${name}`, 'error');
        return;
      }
    }

    const prompt = `请基于以下 OpenDesign Game SDK 文档回答我的问题：\n\n${md.slice(0, 2600)}`;
    const targetUrl = buildUrl(prompt);
    try {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
    } catch {
      await copyToClipboard(md, `无法自动打开 ${name}，已复制完整 Markdown`, { silentError: true });
      return;
    }

    const copiedOk = await copyToClipboard(md, `已复制 Markdown 并打开 ${name}`, { silentError: true });
    if (!copiedOk) {
      showToast(`已尝试打开 ${name}（剪贴板写入失败，如未打开请检查弹窗拦截）`, 'error');
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const fullMdUrl = `${origin}${mdPath}`;
  const fullLlmsUrl = `${origin}/llms.txt`;
  const fullJsonUrl = `${origin}/capabilities.json`;

  return (
    <div className="od-copy-wrap">
      <div className={`od-copy-split ${menuOpen ? 'is-open' : ''}`}>
        <button
          type="button"
          className={`od-copy-split__main ${copied ? 'is-copied' : ''}`}
          onClick={handleCopyMd}
          title="复制当前页面为 Markdown"
        >
          <SpriteIcon name={copied ? 'ri-check-line' : 'ri-file-copy-line'} size={15} />
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>

        <Menu.Root open={menuOpen} onOpenChange={setMenuOpen}>
          <Menu.Trigger
            className="od-copy-split__toggle"
            aria-label="更多复制与 AI 选项"
          >
            <SpriteIcon name="ri-arrow-down-s-line" className="od-copy-split__chev" size={15} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner align="end" sideOffset={8} className="od-portal-layer">
              <Menu.Popup className="od-copy-menu">
                <Menu.Item className="od-copy-menu__item" onClick={handleCopyMd}>
                  <span className="od-copy-menu__icon">
                    <SpriteIcon name="ri-file-copy-line" size={17} />
                  </span>
                  <span className="od-copy-menu__body">
                    <span className="od-copy-menu__title">Copy page</span>
                    <span className="od-copy-menu__sub">Copy page as Markdown for LLMs</span>
                  </span>
                </Menu.Item>

                <Menu.Item
                  className="od-copy-menu__item"
                  onClick={() => window.open(mdPath, '_blank', 'noopener,noreferrer')}
                >
                  <span className="od-copy-menu__icon">
                    <SpriteIcon name="ri-markdown-line" size={17} />
                  </span>
                  <span className="od-copy-menu__body">
                    <span className="od-copy-menu__title">
                      View as Markdown
                      <SpriteIcon name="ri-arrow-right-up-line" className="od-copy-menu__arrow" size={14} />
                    </span>
                    <span className="od-copy-menu__sub">View this page as plain text</span>
                  </span>
                </Menu.Item>

                <Menu.Item className="od-copy-menu__item" onClick={handleCopyJson}>
                  <span className="od-copy-menu__icon">
                    <SpriteIcon name="ri-code-s-slash-line" size={17} />
                  </span>
                  <span className="od-copy-menu__body">
                    <span className="od-copy-menu__title">Copy as JSON</span>
                    <span className="od-copy-menu__sub">Structured data for this page</span>
                  </span>
                </Menu.Item>

                <Menu.Separator className="od-copy-menu__sep" />

                <Menu.Item className="od-copy-menu__item" onClick={() => handleOpenLlm('chatgpt')}>
                  <span className="od-copy-menu__icon">
                    <img className="od-provider-mono" src="/design-system/providers/openai.svg" alt="" />
                  </span>
                  <span className="od-copy-menu__body">
                    <span className="od-copy-menu__title">
                      Open in ChatGPT
                      <SpriteIcon name="ri-arrow-right-up-line" className="od-copy-menu__arrow" size={14} />
                    </span>
                    <span className="od-copy-menu__sub">Ask ChatGPT about this page</span>
                  </span>
                </Menu.Item>

                <Menu.Item className="od-copy-menu__item" onClick={() => handleOpenLlm('claude')}>
                  <span className="od-copy-menu__icon">
                    <img className="od-provider-mono" src="/design-system/providers/anthropic.svg" alt="" />
                  </span>
                  <span className="od-copy-menu__body">
                    <span className="od-copy-menu__title">
                      Open in Claude
                      <SpriteIcon name="ri-arrow-right-up-line" className="od-copy-menu__arrow" size={14} />
                    </span>
                    <span className="od-copy-menu__sub">Ask Claude about this page</span>
                  </span>
                </Menu.Item>

                <Menu.Separator className="od-copy-menu__sep" />

                <Menu.Item className="od-copy-menu__item" onClick={() => setMcpOpen(true)}>
                  <span className="od-copy-menu__icon">
                    <SpriteIcon name="ri-plug-line" size={17} />
                  </span>
                  <span className="od-copy-menu__body">
                    <span className="od-copy-menu__title">Connect with MCP</span>
                    <span className="od-copy-menu__sub">Add docs to any compatible client</span>
                  </span>
                </Menu.Item>

                <Menu.Item
                  className="od-copy-menu__item"
                  onClick={() =>
                    copyToClipboard(
                      [
                        '# OpenDesign Game SDK Docs',
                        `- Index: ${fullLlmsUrl}`,
                        `- Page: ${fullMdUrl}`,
                        `- JSON: ${fullJsonUrl}`,
                      ].join('\n'),
                      '已复制 IDE 文档链接',
                    )
                  }
                >
                  <span className="od-copy-menu__icon">
                    <img className="od-provider-mono" src="/design-system/providers/cursor.svg" alt="" />
                  </span>
                  <span className="od-copy-menu__body">
                    <span className="od-copy-menu__title">
                      Connect to VSCode / Cursor
                      <SpriteIcon name="ri-arrow-right-up-line" className="od-copy-menu__arrow" size={14} />
                    </span>
                    <span className="od-copy-menu__sub">Copy docs context for your IDE</span>
                  </span>
                </Menu.Item>

                <Menu.Item
                  className="od-copy-menu__item"
                  onClick={() =>
                    copyToClipboard(
                      `claude "Read ${fullMdUrl} and integrate window.OpenDesignGameSDK."`,
                      '已复制 Claude Code 命令',
                    )
                  }
                >
                  <span className="od-copy-menu__icon">
                    <img src="/design-system/providers/claudecode-color.svg" alt="" />
                  </span>
                  <span className="od-copy-menu__body">
                    <span className="od-copy-menu__title">Connect to Claude Code</span>
                    <span className="od-copy-menu__sub">Copy command for Claude Code</span>
                  </span>
                </Menu.Item>

                <Menu.Item
                  className="od-copy-menu__item"
                  onClick={() =>
                    copyToClipboard(
                      `codex "Read ${fullMdUrl} and integrate window.OpenDesignGameSDK."`,
                      '已复制 Codex 命令',
                    )
                  }
                >
                  <span className="od-copy-menu__icon">
                    <img src="/design-system/providers/codex-color.svg" alt="" />
                  </span>
                  <span className="od-copy-menu__body">
                    <span className="od-copy-menu__title">Connect to Codex</span>
                    <span className="od-copy-menu__sub">Copy prompt for Codex</span>
                  </span>
                </Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>

      <Dialog.Root open={mcpOpen} onOpenChange={setMcpOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="od-backdrop" />
          <Dialog.Popup className="od-modal">
            <div className="od-modal__head">
              <Dialog.Title className="od-modal__title">Connect with AI &amp; MCP</Dialog.Title>
              <Dialog.Close className="od-icon-btn" aria-label="关闭弹窗">
                <SpriteIcon name="ri-close-line" size={16} />
              </Dialog.Close>
            </div>
            <div className="od-modal__body">
              <p className="od-muted-para">
                将下方任意纯文本链接添加到 AI 客户端即可读取最新文档。远程 MCP 端点即将上线。
              </p>
              {[
                { url: fullLlmsUrl, label: '全站 llms.txt 索引' },
                { url: fullMdUrl, label: '当前页 Markdown' },
                { url: fullJsonUrl, label: '结构化能力矩阵 JSON' },
              ].map((ep) => (
                <div key={ep.label} className="od-endpoint">
                  <div className="od-min-0">
                    <div className="od-endpoint__path">{ep.url}</div>
                    <div className="od-endpoint__desc">{ep.label}</div>
                  </div>
                  <button
                    type="button"
                    className="od-btn od-btn--xs"
                    onClick={() => copyToClipboard(ep.url, '已复制 URL')}
                  >
                    复制
                  </button>
                </div>
              ))}
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
