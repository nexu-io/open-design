import React from 'react';
import { Link } from '@rspress/core/theme-original';
import { openCellDrawer, openPlatformDrawer } from './DetailDrawer';
import {
  EXPORT_ONLY_STATUSES,
  MATRIX_PLATFORMS,
  PLANNED_STATUSES,
  PlatformAvatar,
  PlatformItem,
  SDK_READY_STATUSES,
  SpriteIcon,
  StatusPill,
  ledger,
} from './shared';

type StageFilter = 'all' | 'sdk' | 'export' | 'planned';
type RegionFilter = 'all' | 'global' | 'china';
type EnvFilter = 'all' | 'dom' | 'non-dom';

function PlatformRow({ p }: { p: PlatformItem }) {
  return (
    <tr>
      <td className="od-matrix__sticky">
        <button
          type="button"
          className="od-plat-btn"
          onClick={() => openPlatformDrawer(p.id)}
        >
          <PlatformAvatar platform={p} />
          <span className="od-min-0">
            <span className="od-plat-btn__name-row">
              <span className="od-plat-btn__name">{p.shortName}</span>
              {p.tierBadge && <span className="od-plat-tag">{p.tierBadge}</span>}
            </span>
            <span className="od-plat-btn__meta">
              {p.regionLabel} · {p.env === 'dom' ? '网页' : '小游戏'}
            </span>
          </span>
        </button>
      </td>
      <td>
        <StatusPill statusId={p.status} />
      </td>
      {ledger.modules.map((m) => {
        const cap = p.capabilities[m.id];
        const def = ledger.cellStates[cap.state];
        return (
          <td key={m.id}>
            <button
              type="button"
              className={`od-cell-btn od-cell-btn--${def.tone}`}
              onClick={() => openCellDrawer(p.id, m.id)}
              title={`${p.shortName} · ${m.zh}：${def.label}`}
              aria-label={`${p.shortName} ${m.zh} ${def.label}`}
            >
              {def.symbol}
            </button>
          </td>
        );
      })}
    </tr>
  );
}

export function CapabilityMatrix() {
  const [stage, setStage] = React.useState<StageFilter>('all');
  const [region, setRegion] = React.useState<RegionFilter>('all');
  const [env, setEnv] = React.useState<EnvFilter>('all');

  const { modules, cellStates } = ledger;
  const platforms = MATRIX_PLATFORMS;
  const sdkTotal = platforms.filter((p) => SDK_READY_STATUSES.has(p.status)).length;
  const curatedTotal = platforms.filter(
    (p) => SDK_READY_STATUSES.has(p.status) && p.tierBadge === '精选',
  ).length;
  const exportTotal = platforms.filter((p) => EXPORT_ONLY_STATUSES.has(p.status)).length;
  const plannedTotal = platforms.filter((p) => PLANNED_STATUSES.has(p.status)).length;

  const filtered = React.useMemo(
    () =>
      platforms.filter((p) => {
        if (stage === 'sdk' && !SDK_READY_STATUSES.has(p.status)) return false;
        if (stage === 'export' && !EXPORT_ONLY_STATUSES.has(p.status)) return false;
        if (stage === 'planned' && !PLANNED_STATUSES.has(p.status)) return false;
        if (region === 'china' && p.region !== 'china' && p.region !== 'both') return false;
        if (region === 'global' && p.region !== 'global' && p.region !== 'both') return false;
        if (env !== 'all' && p.env !== env) return false;
        return true;
      }),
    [platforms, stage, region, env],
  );

  const hasFilter = stage !== 'all' || region !== 'all' || env !== 'all';
  const reset = () => {
    setStage('all');
    setRegion('all');
    setEnv('all');
  };

  const colSpan = modules.length + 2;
  const sdkRows = filtered.filter((p) => SDK_READY_STATUSES.has(p.status));
  const exportRows = filtered.filter((p) => EXPORT_ONLY_STATUSES.has(p.status));
  const plannedRows = filtered.filter((p) => PLANNED_STATUSES.has(p.status));

  return (
    <div className="od-block">
      <div className="od-kpi-grid">
        <div className="od-kpi">
          <div className="od-kpi__label">覆盖平台</div>
          <div className="od-kpi__val">{platforms.length}</div>
          <div className="od-kpi__sub">全球与中国分发渠道</div>
        </div>
        <div className="od-kpi">
          <div className="od-kpi__label">SDK 已接入</div>
          <div className="od-kpi__val">{sdkTotal}</div>
          <div className="od-kpi__sub">
            导出自动包含运行时{curatedTotal > 0 ? `（含 ${curatedTotal} 个精选）` : ''}
          </div>
        </div>
        <div className="od-kpi">
          <div className="od-kpi__label">仅支持导出</div>
          <div className="od-kpi__val">{exportTotal}</div>
          <div className="od-kpi__sub">纯 H5 打包，不含 SDK</div>
        </div>
        <div className="od-kpi">
          <div className="od-kpi__label">未接入 / 计划</div>
          <div className="od-kpi__val">{plannedTotal}</div>
          <div className="od-kpi__sub">含接入中与后续排期</div>
        </div>
      </div>

      <p className="od-caption">点击列头进入对应 API 详情页，点击平台名或状态格子在右侧查看详情。</p>

      <div className="od-filter-bar">
        <div className="od-seg" role="group" aria-label="支持阶段筛选">
          {(
            [
              ['all', '全部'],
              ['sdk', 'SDK 已接入'],
              ['export', '仅导出'],
              ['planned', '未接入'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={`od-seg__btn ${stage === val ? 'is-active' : ''}`}
              aria-pressed={stage === val}
              onClick={() => setStage(val)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="od-seg" role="group" aria-label="区域筛选">
          {(
            [
              ['all', '全部区域'],
              ['global', '全球'],
              ['china', '中国'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={`od-seg__btn ${region === val ? 'is-active' : ''}`}
              aria-pressed={region === val}
              onClick={() => setRegion(val)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="od-seg" role="group" aria-label="形态筛选">
          {(
            [
              ['all', '全部形态'],
              ['dom', '网页 H5'],
              ['non-dom', '小游戏'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={`od-seg__btn ${env === val ? 'is-active' : ''}`}
              aria-pressed={env === val}
              onClick={() => setEnv(val)}
            >
              {label}
            </button>
          ))}
        </div>

        {hasFilter && (
          <button type="button" className="od-text-link" onClick={reset}>
            重置
          </button>
        )}
        <span className="od-filter-count">
          {filtered.length} / {platforms.length}
        </span>
      </div>

      <div className="od-matrix-wrap">
        <table className="od-matrix">
          <thead>
            <tr>
              <th className="od-matrix__sticky">平台</th>
              <th>状态</th>
              {modules.map((m) => (
                <th key={m.id}>
                  <Link className="od-col-link" href={`/api/${m.id}`} title={`查看 ${m.zh} API`}>
                    <span>{m.shortZh}</span>
                    <span className="od-col-link__en">{m.id}</span>
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={colSpan} className="od-matrix__empty">
                  没有匹配的平台。
                  <button type="button" className="od-text-link" onClick={reset}>
                    重置筛选
                  </button>
                </td>
              </tr>
            ) : stage === 'all' ? (
              <>
                {sdkRows.length > 0 && (
                  <>
                    <tr className="od-matrix__group">
                      <td colSpan={colSpan}>SDK 已接入（{sdkRows.length}）</td>
                    </tr>
                    {sdkRows.map((p) => (
                      <PlatformRow key={p.id} p={p} />
                    ))}
                  </>
                )}
                {exportRows.length > 0 && (
                  <>
                    <tr className="od-matrix__group">
                      <td colSpan={colSpan}>仅支持导出 · 不含 SDK（{exportRows.length}）</td>
                    </tr>
                    {exportRows.map((p) => (
                      <PlatformRow key={p.id} p={p} />
                    ))}
                  </>
                )}
                {plannedRows.length > 0 && (
                  <>
                    <tr className="od-matrix__group">
                      <td colSpan={colSpan}>未接入 / 计划支持（{plannedRows.length}）</td>
                    </tr>
                    {plannedRows.map((p) => (
                      <PlatformRow key={p.id} p={p} />
                    ))}
                  </>
                )}
              </>
            ) : (
              filtered.map((p) => <PlatformRow key={p.id} p={p} />)
            )}
          </tbody>
        </table>
      </div>

      <div className="od-legend">
        {Object.entries(cellStates).map(([key, def]) => (
          <span key={key} className="od-legend__item">
            <span className={`od-legend__chip od-cell-btn--${def.tone}`}>{def.symbol}</span>
            <span>{def.label}</span>
          </span>
        ))}
      </div>
      <p className="od-caption" style={{ marginTop: 10, marginBottom: 0 }}>
        注：矩阵按实际目标上架渠道展示（已接入渠道标「精选」表示配额或严选制，提交不保证必上；点击任意渠道查看对应导出入口与门槛）。买量试玩广告（Playable Ads）单独支持 MRAID、AppLovin、Google Ads、Unity、Meta、TikTok、Mintegral、Moloco、Liftoff 9 个网络导出，不使用常规游戏 SDK。
      </p>
    </div>
  );
}

export function ModuleCards({ compact = false }: { compact?: boolean }) {
  return (
    <div className="od-card-grid">
      {ledger.modules.map((m) => (
        <Link key={m.id} className="od-card od-card--link" href={`/api/${m.id}`}>
          <div className="od-card__top">
            {compact ? (
              <span className="od-card__title">{m.zh}</span>
            ) : (
              <span className="od-card__icon">
                <SpriteIcon name={m.icon || 'ri-code-s-slash-line'} size={16} />
              </span>
            )}
            <span className="od-mono-xs">{m.id}</span>
          </div>
          {!compact && <div className="od-card__title">{m.zh}</div>}
          <p className="od-card__desc">{m.summary}</p>
          {!compact && <div className="od-card__meta">{m.methods.length} 个接口 →</div>}
        </Link>
      ))}
    </div>
  );
}

export function NextStepCards() {
  return (
    <div className="od-card-grid od-card-grid--2">
      <Link className="od-card od-card--link" href="/quickstart">
        <div className="od-card__top">
          <span className="od-card__title">快速开始：直接对 Super Agent 说</span>
          <SpriteIcon name="ri-arrow-right-s-line" size={16} />
        </div>
        <p className="od-card__desc">
          无需手写配置，复制一句对话即可给游戏加上看视频复活、过关插屏与存档能力。
        </p>
      </Link>
      <Link className="od-card od-card--link" href="/wishlist">
        <div className="od-card__top">
          <span className="od-card__title">没看到想发的平台？去许愿池</span>
          <SpriteIcon name="ri-arrow-right-s-line" size={16} />
        </div>
        <p className="od-card__desc">为你想接入的新渠道或 SDK 能力投票，或提交新的需求提案。</p>
      </Link>
    </div>
  );
}
