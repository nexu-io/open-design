import React from 'react';
import { Link } from '@rspress/core/theme-original';
import { CellStatePill, PlatformAvatar, SpriteIcon, StatusPill, ledger } from './shared';

export function PlatformHeaderMeta({ platformId }: { platformId: string }) {
  const p = ledger.platforms.find((item) => item.id === platformId);
  if (!p) return null;
  return (
    <div className="od-plat-meta-bar">
      <PlatformAvatar platform={p} />
      <StatusPill statusId={p.status} />
      {p.tierBadge && (
        <span className="od-pill od-pill--neutral">
          {p.tierBadge === '精选' ? '精选 / 配额渠道' : p.tierBadge}
        </span>
      )}
      {p.hideInMatrix && <span className="od-pill od-pill--neutral">底层导出通道</span>}
      <span className="od-drawer__sub">
        {p.regionLabel} · {p.envLabel}
      </span>
      <Link className="od-text-link od-ml-auto" href="/">
        ← 返回能力矩阵
      </Link>
    </div>
  );
}

export function PlatformSpecs({ platformId }: { platformId: string }) {
  const p = ledger.platforms.find((item) => item.id === platformId);
  if (!p) return null;
  return (
    <div className="od-spec-grid">
      {p.viaLabel && (
        <div className="od-spec od-spec--full">
          <div className="od-spec__k">导出入口</div>
          <div className="od-spec__v">{p.viaLabel}</div>
        </div>
      )}
      <div className="od-spec">
        <div className="od-spec__k">运行形态</div>
        <div className="od-spec__v">{p.envLabel}</div>
      </div>
      <div className="od-spec">
        <div className="od-spec__k">免逐个注册</div>
        <div className="od-spec__v">{p.kycProxyLabel}</div>
      </div>
      <div className="od-spec">
        <div className="od-spec__k">接入方式</div>
        <div className="od-spec__v">{p.autoInject ? '导出自动接入' : '手动配置'}</div>
      </div>
      <div className="od-spec">
        <div className="od-spec__k">需要广告位 ID</div>
        <div className="od-spec__v">{p.needsAdUnitId ? '是' : '否'}</div>
      </div>
      <div className="od-spec">
        <div className="od-spec__k">发布方式</div>
        <div className="od-spec__v">{p.automation}</div>
      </div>
      <div className="od-spec">
        <div className="od-spec__k">包体格式</div>
        <div className="od-spec__v">{p.packageFormat}</div>
      </div>
      <div className="od-spec">
        <div className="od-spec__k">包体上限</div>
        <div className="od-spec__v">{p.sizeLimit}</div>
      </div>
      <div className="od-spec">
        <div className="od-spec__k">分成与结算</div>
        <div className="od-spec__v">{p.revShare}</div>
      </div>
      <div className="od-spec od-spec--full">
        <div className="od-spec__k">资质要求</div>
        <div className="od-spec__v">{p.qualification}</div>
      </div>
    </div>
  );
}

export function PlatformCapTable({ platformId }: { platformId: string }) {
  const p = ledger.platforms.find((item) => item.id === platformId);
  if (!p) return null;
  return (
    <div className="od-table-wrap">
      <table className="od-table">
        <thead>
          <tr>
            <th style={{ width: '24%' }}>能力</th>
            <th style={{ width: '18%' }}>状态</th>
            <th>说明</th>
          </tr>
        </thead>
        <tbody>
          {ledger.modules.map((m) => {
            const cap = p.capabilities[m.id];
            return (
              <tr key={m.id}>
                <td>
                  <Link className="od-plat-link" href={`/api/${m.id}`}>
                    <strong>{m.zh}</strong> <span className="od-mono-xs">{m.id}</span>
                  </Link>
                </td>
                <td>
                  <CellStatePill stateId={cap.state} />
                </td>
                <td>{cap.note}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function PlatformLinks({ platformId }: { platformId: string }) {
  const p = ledger.platforms.find((item) => item.id === platformId);
  if (!p?.links.length) return null;
  return (
    <div className="od-row-wrap">
      {p.links.map((l) => (
        <a
          key={l.url}
          className="od-btn od-btn--sm"
          href={l.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span>{l.label}</span>
          <SpriteIcon name="ri-arrow-right-up-line" size={14} />
        </a>
      ))}
    </div>
  );
}
