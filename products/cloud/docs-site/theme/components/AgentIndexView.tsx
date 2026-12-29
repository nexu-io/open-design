import React from 'react';
import { Link } from '@rspress/core/theme-original';
import { copyToClipboard, ledger, showToast } from './shared';

export function AgentIndexView() {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const allPages = [
    { slug: 'overview', route: '/', title: '平台能力矩阵' },
    { slug: 'quickstart', route: '/quickstart', title: '快速开始' },
    { slug: 'api-overview', route: '/api', title: 'API 概览' },
    ...ledger.modules.map((m) => ({
      slug: `api-${m.id}`,
      route: `/api/${m.id}`,
      title: `${m.zh} (${m.id})`,
    })),
    ...ledger.platforms.map((p) => ({
      slug: `platform-${p.id}`,
      route: `/platforms/${p.id}`,
      title: p.hideInMatrix ? `${p.shortName}（底层导出通道）` : p.shortName,
    })),
    { slug: 'wishlist', route: '/wishlist', title: '许愿池' },
    { slug: 'changelog', route: '/changelog', title: '更新日志' },
  ];

  const handleCopySlug = async (slug: string) => {
    try {
      const res = await fetch(`/pages/${encodeURIComponent(slug)}.md`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await copyToClipboard(await res.text(), '已复制 Markdown');
    } catch {
      showToast('读取 Markdown 失败，请点击「查看 ↗」打开', 'error');
    }
  };

  return (
    <div className="od-block">
      <div className="od-stack-8">
        {[
          ['/llms.txt', '全站导航索引'],
          ['/llms-full.txt', '单文件完整纯文本合集'],
          ['/sitemap.md', 'Markdown 站点地图'],
          ['/capabilities.json', '结构化平台与能力矩阵 JSON'],
        ].map(([path, desc]) => (
          <div key={path} className="od-endpoint">
            <div className="od-min-0">
              <a className="od-endpoint__path" href={path} target="_blank" rel="noopener noreferrer">
                {path}
              </a>
              <div className="od-endpoint__desc">{desc}</div>
            </div>
            <div className="od-row-wrap">
              <button
                type="button"
                className="od-btn od-btn--xs"
                onClick={() => copyToClipboard(`${origin}${path}`, '已复制 URL')}
              >
                复制 URL
              </button>
              <a className="od-btn od-btn--xs" href={path} target="_blank" rel="noopener noreferrer">
                打开 ↗
              </a>
            </div>
          </div>
        ))}
      </div>

      <h2 style={{ marginTop: 28 }}>全部页面 Markdown（{allPages.length}）</h2>
      <div className="od-table-wrap">
        <table className="od-table">
          <thead>
            <tr>
              <th>页面</th>
              <th>地址</th>
              <th style={{ width: 148 }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {allPages.map((pg) => (
              <tr key={pg.slug}>
                <td>
                  <Link className="od-plat-link" href={pg.route}>
                    {pg.title}
                  </Link>
                </td>
                <td>
                  <code className="od-code-xs">/pages/{pg.slug}.md</code>
                </td>
                <td>
                  <div className="od-row-wrap">
                    <button
                      type="button"
                      className="od-btn od-btn--xs"
                      onClick={() => handleCopySlug(pg.slug)}
                    >
                      复制
                    </button>
                    <a
                      className="od-btn od-btn--xs"
                      href={`/pages/${pg.slug}.md`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      查看 ↗
                    </a>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
