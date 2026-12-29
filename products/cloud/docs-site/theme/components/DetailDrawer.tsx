import React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { useNavigate } from '@rspress/core/runtime';
import {
  CellStatePill,
  PlatformAvatar,
  SpriteIcon,
  StatusPill,
  copyToClipboard,
  ledger,
  showToast,
} from './shared';

export type DrawerState =
  | { kind: 'platform'; platformId: string }
  | { kind: 'cell'; platformId: string; moduleId: string }
  | null;

type DrawerListener = (next: DrawerState) => void;
const listeners = new Set<DrawerListener>();

export function openPlatformDrawer(platformId: string) {
  for (const fn of listeners) fn({ kind: 'platform', platformId });
}

export function openCellDrawer(platformId: string, moduleId: string) {
  for (const fn of listeners) fn({ kind: 'cell', platformId, moduleId });
}

export function closeDetailDrawer() {
  for (const fn of listeners) fn(null);
}

export function DetailDrawerHost() {
  const [drawer, setDrawer] = React.useState<DrawerState>(null);
  const navigate = useNavigate();

  React.useEffect(() => {
    listeners.add(setDrawer);
    return () => {
      listeners.delete(setDrawer);
    };
  }, []);

  const platform = drawer ? ledger.platforms.find((p) => p.id === drawer.platformId) : null;
  const mod = drawer?.kind === 'cell' ? ledger.modules.find((m) => m.id === drawer.moduleId) : null;

  const go = (href: string) => {
    setDrawer(null);
    navigate(href);
  };

  const handleCopyPlatformMd = async (platformId: string) => {
    try {
      const res = await fetch(`/pages/platform-${encodeURIComponent(platformId)}.md`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await copyToClipboard(await res.text(), '已复制 Markdown');
    } catch {
      showToast('读取平台 Markdown 失败，请重试', 'error');
    }
  };

  return (
    <Dialog.Root open={Boolean(platform)} onOpenChange={(open) => !open && setDrawer(null)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="od-backdrop" />
        <Dialog.Popup className="od-drawer" aria-label={platform?.name ?? '详情'}>
          {platform && drawer?.kind === 'platform' && (
            <>
              <div className="od-drawer__head">
                <div className="od-drawer__title-row">
                  <PlatformAvatar platform={platform} />
                  <div className="od-min-0">
                    <Dialog.Title className="od-drawer__title">{platform.name}</Dialog.Title>
                    <div className="od-drawer__sub">
                      {platform.regionLabel} · {platform.envLabel}
                    </div>
                  </div>
                </div>
                <Dialog.Close className="od-icon-btn" aria-label="关闭详情">
                  <SpriteIcon name="ri-close-line" size={16} />
                </Dialog.Close>
              </div>

              <div className="od-drawer__body">
                <div className="od-row-wrap">
                  <StatusPill statusId={platform.status} />
                  {platform.tierBadge && (
                    <span className="od-pill od-pill--neutral">
                      {platform.tierBadge === '精选' ? '精选 / 配额渠道' : platform.tierBadge}
                    </span>
                  )}
                  {platform.autoInject && (
                    <span className="od-pill od-pill--accent">导出自动接入</span>
                  )}
                </div>
                <p className="od-muted-para">{platform.tagline}</p>

                <div>
                  <div className="od-drawer__sec">关键信息</div>
                  <div className="od-stack-6">
                    {platform.viaLabel && (
                      <div className="od-spec">
                        <div className="od-spec__k">导出入口</div>
                        <div className="od-spec__v od-spec__v--normal">{platform.viaLabel}</div>
                      </div>
                    )}
                    <div className="od-spec">
                      <div className="od-spec__k">包体格式与上限</div>
                      <div className="od-spec__v od-spec__v--normal">
                        {platform.packageFormat} · {platform.sizeLimit}
                      </div>
                    </div>
                    <div className="od-spec">
                      <div className="od-spec__k">分成与结算</div>
                      <div className="od-spec__v od-spec__v--normal">{platform.revShare}</div>
                    </div>
                    <div className="od-spec">
                      <div className="od-spec__k">资质与账号</div>
                      <div className="od-spec__v od-spec__v--normal">{platform.qualification}</div>
                    </div>
                    <div className="od-spec">
                      <div className="od-spec__k">广告位 ID</div>
                      <div className="od-spec__v od-spec__v--normal">
                        {platform.needsAdUnitId ? '需在平台后台申请并填写' : '无需单独填写'}
                      </div>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="od-drawer__sec">能力支持</div>
                  <div className="od-stack-6">
                    {ledger.modules.map((m) => {
                      const cap = platform.capabilities[m.id];
                      return (
                        <button
                          key={m.id}
                          type="button"
                          className="od-drawer-cap"
                          onClick={() => go(`/api/${m.id}`)}
                        >
                          <div className="od-min-0">
                            <div className="od-drawer-cap__name">{m.zh}</div>
                            <div className="od-drawer-cap__note">{cap.note}</div>
                          </div>
                          <CellStatePill stateId={cap.state} />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="od-drawer__sec">发布步骤</div>
                  <ol className="od-mini-list">
                    {platform.steps.map((s, idx) => (
                      <li key={idx}>
                        <strong>{idx + 1}.</strong> {s}
                      </li>
                    ))}
                  </ol>
                </div>

                {platform.links.length > 0 && (
                  <div>
                    <div className="od-drawer__sec">官方链接</div>
                    <div className="od-row-wrap">
                      {platform.links.map((l) => (
                        <a
                          key={l.url}
                          className="od-btn od-btn--xs"
                          href={l.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>{l.label}</span>
                          <SpriteIcon name="ri-arrow-right-up-line" size={13} />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="od-drawer__foot">
                <button
                  type="button"
                  className="od-btn od-btn--sm"
                  onClick={() => handleCopyPlatformMd(platform.id)}
                >
                  <SpriteIcon name="ri-file-copy-line" size={14} />
                  <span>复制 Markdown</span>
                </button>
                <button
                  type="button"
                  className="od-btn od-btn--sm"
                  onClick={() => go(`/platforms/${platform.id}`)}
                >
                  <span>独立页查看 ↗</span>
                </button>
              </div>
            </>
          )}

          {platform && drawer?.kind === 'cell' && mod && (
            <>
              <div className="od-drawer__head">
                <div className="od-drawer__title-row">
                  <PlatformAvatar platform={platform} />
                  <div className="od-min-0">
                    <Dialog.Title className="od-drawer__title">{platform.name}</Dialog.Title>
                    <div className="od-drawer__sub">
                      {mod.zh} · {mod.id}
                    </div>
                  </div>
                </div>
                <Dialog.Close className="od-icon-btn" aria-label="关闭详情">
                  <SpriteIcon name="ri-close-line" size={16} />
                </Dialog.Close>
              </div>

              <div className="od-drawer__body">
                <div className="od-row-wrap">
                  <CellStatePill stateId={platform.capabilities[mod.id].state} />
                  <span className="od-drawer__sub">
                    {platform.regionLabel} · {platform.envLabel}
                  </span>
                </div>

                <div className="od-spec">
                  <div className="od-spec__k">支持说明</div>
                  <div className="od-spec__v od-spec__v--normal">
                    {platform.capabilities[mod.id].note}
                  </div>
                </div>

                <div className="od-spec">
                  <div className="od-spec__k">包体上限</div>
                  <div className="od-spec__v od-spec__v--normal">{platform.sizeLimit}</div>
                </div>

                <div className="od-spec">
                  <div className="od-spec__k">资质要求</div>
                  <div className="od-spec__v od-spec__v--normal">{platform.qualification}</div>
                </div>

                <div>
                  <div className="od-drawer__sec">常用接口</div>
                  <div className="od-stack-6">
                    {mod.methods.slice(0, 4).map((fn) => (
                      <div key={fn.sig} className="od-spec od-spec--compact">
                        <code className="od-code-xs">{fn.sig}</code>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="od-drawer__foot">
                <button
                  type="button"
                  className="od-btn od-btn--sm"
                  onClick={() => openPlatformDrawer(platform.id)}
                >
                  平台详情
                </button>
                <button
                  type="button"
                  className="od-btn od-btn--primary od-btn--sm"
                  onClick={() => go(`/api/${mod.id}`)}
                >
                  查看 {mod.zh} API →
                </button>
              </div>
            </>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
