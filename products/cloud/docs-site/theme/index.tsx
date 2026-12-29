import React from 'react';
import { useDark, useLocation, useNavigate } from '@rspress/core/runtime';
import { Layout as BaseLayout, Link } from '@rspress/core/theme-original';
import { DetailDrawerHost } from './components/DetailDrawer';
import { HomeHeroBanner } from './components/HomeHeroBanner';
import { SplitCopyButton } from './components/SplitCopyButton';
import { SpriteIcon, ToastHost, copyToClipboard, routeToSlug, showToast } from './components/shared';
import './index.css';

function useSyncOpenDesignTheme() {
  const dark = useDark();
  React.useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-motion-ui', '');
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
  }, [dark]);
}

function useLegacyHashRedirect() {
  const navigate = useNavigate();
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash;
    if (hash && hash.startsWith('#/')) {
      const target = hash.slice(1).split('?')[0].replace(/\/+$/, '') || '/';
      navigate(target, { replace: true });
    }
  }, [navigate]);
}

function BrandNavTitle() {
  return (
    <Link href="/" className="od-brand-lockup" aria-label="OpenDesign Game SDK">
      <img
        className="od-brand-logo od-brand-logo--dark"
        src="/design-system/opendesign-dark.svg"
        alt="OpenDesign"
        height={19}
      />
      <img
        className="od-brand-logo od-brand-logo--light"
        src="/design-system/opendesign-light.svg"
        alt="OpenDesign"
        height={19}
      />
      <span className="od-brand-sep" aria-hidden="true">/</span>
      <span className="od-brand-product">Game SDK</span>
    </Link>
  );
}

function SidebarAgentCard() {
  return (
    <div className="od-agent-mini">
      <div className="od-agent-mini__head">
        <SpriteIcon name="ri-sparkling-line" size={14} />
        <span>AI 友好文档</span>
      </div>
      <p className="od-agent-mini__desc">
        每页均支持一键复制 Markdown，或通过 <code>llms.txt</code> 读取。
      </p>
      <div className="od-row-wrap">
        <button
          type="button"
          className="od-btn od-btn--xs"
          onClick={async () => {
            try {
              const res = await fetch('/llms.txt');
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              await copyToClipboard(await res.text(), '已复制 llms.txt');
            } catch {
              showToast('读取 llms.txt 失败，请直接打开 /llms.txt', 'error');
            }
          }}
        >
          复制 llms.txt
        </button>
        <a
          className="od-btn od-btn--xs"
          href="/capabilities.json"
          target="_blank"
          rel="noopener noreferrer"
        >
          JSON ↗
        </a>
      </div>
    </div>
  );
}

function OutlineMarkdownLink() {
  const { pathname } = useLocation();
  const slug = routeToSlug(pathname);
  return (
    <div className="od-outline-meta">
      <a
        className="od-text-link"
        href={`/pages/${encodeURIComponent(slug)}.md`}
        target="_blank"
        rel="noopener noreferrer"
      >
        <SpriteIcon name="ri-markdown-line" size={14} />
        <span>View as Markdown ↗</span>
      </a>
      <Link className="od-text-link" href="/agent-index">
        <SpriteIcon name="ri-sparkling-line" size={14} />
        <span>AI 文档索引</span>
      </Link>
    </div>
  );
}

function DocContentHeader() {
  const { pathname } = useLocation();
  const normalizedPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const isHome =
    normalizedPath === '/' || normalizedPath === '/index' || normalizedPath === '/index.html';
  return (
    <>
      {isHome && <HomeHeroBanner />}
      <div className="od-doc-copy-float">
        <SplitCopyButton />
      </div>
    </>
  );
}

export function Layout() {
  useSyncOpenDesignTheme();
  useLegacyHashRedirect();

  return (
    <>
      <BaseLayout
        navTitle={<BrandNavTitle />}
        afterSidebar={<SidebarAgentCard />}
        beforeDocContent={<DocContentHeader />}
        afterOutline={<OutlineMarkdownLink />}
      />
      <DetailDrawerHost />
      <ToastHost />
    </>
  );
}

export * from '@rspress/core/theme-original';
