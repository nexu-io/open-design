import React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Select } from '@base-ui/react/select';
import {
  SpriteIcon,
  StatusPill,
  buildGithubIssueUrl,
  copyToClipboard,
  ledger,
} from './shared';

type CategoryFilter = 'all' | 'platform' | 'sdk';

const REGION_EN: Record<string, string> = {
  全球: 'Global',
  中国: 'China',
  中国大陆: 'China Mainland',
  国际: 'International (outside China)',
};

const CATEGORY_OPTIONS = [
  { value: 'platform', label: '新平台' },
  { value: 'sdk', label: 'SDK 能力' },
];

const REGION_OPTIONS = [
  { value: '全球', label: '全球' },
  { value: '中国', label: '中国' },
  { value: '国际', label: '国际（非中国）' },
];

function BaseSelectField({
  label,
  value,
  options,
  onChange,
  triggerId,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (next: string) => void;
  triggerId: string;
}) {
  const current = options.find((o) => o.value === value) ?? options[0];
  return (
    <div className="od-field">
      <span className="od-field__label">{label}</span>
      <Select.Root
        value={value}
        onValueChange={(val) => {
          if (typeof val === 'string') onChange(val);
        }}
      >
        <Select.Trigger id={triggerId} className="od-select-trigger" aria-label={label}>
          <Select.Value>{current.label}</Select.Value>
          <Select.Icon className="od-select-icon">
            <SpriteIcon name="ri-arrow-down-s-line" size={15} />
          </Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner
            sideOffset={6}
            alignItemWithTrigger={false}
            className="od-portal-layer od-portal-layer--top"
          >
            <Select.Popup className="od-select-popup">
              {options.map((opt) => (
                <Select.Item key={opt.value} value={opt.value} className="od-select-item">
                  <Select.ItemText>{opt.label}</Select.ItemText>
                  <Select.ItemIndicator className="od-select-check">
                    <SpriteIcon name="ri-check-line" size={15} />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}

export function WishlistBoard() {
  const [filter, setFilter] = React.useState<CategoryFilter>('all');
  const [votes, setVotes] = React.useState<Set<string>>(() => new Set());
  const [modalOpen, setModalOpen] = React.useState(false);
  const [cat, setCat] = React.useState('platform');
  const [region, setRegion] = React.useState('全球');
  const [title, setTitle] = React.useState('');
  const [desc, setDesc] = React.useState('');

  React.useEffect(() => {
    try {
      const raw = localStorage.getItem('od-sdk-docs-votes');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setVotes(new Set(parsed.filter((item): item is string => typeof item === 'string')));
        }
      }
    } catch {}
  }, []);

  const toggleVote = (id: string) => {
    const next = new Set(votes);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setVotes(next);
    try {
      localStorage.setItem('od-sdk-docs-votes', JSON.stringify([...next]));
    } catch {}
  };

  const items = React.useMemo(
    () =>
      ledger.wishlist.items
        .map((it) => ({
          ...it,
          voted: votes.has(it.id),
          displayVotes: it.votes + (votes.has(it.id) ? 1 : 0),
        }))
        .filter((it) => filter === 'all' || it.category === filter)
        .sort((a, b) => b.displayVotes - a.displayVotes),
    [filter, votes],
  );

  const buildPayload = () => {
    const cleanTitle = title.trim() || 'New platform or SDK capability request';
    const prefix =
      cat === 'platform'
        ? ledger.wishlist.titlePrefixPlatform
        : ledger.wishlist.titlePrefixSdk;
    const typeLabel = cat === 'platform' ? 'Platform' : 'SDK Capability';
    const regionLabel = REGION_EN[region] ?? region;
    const detail = desc.trim() || '_Please describe the use case, monetization model, or official docs link._';
    const body = `### Request Type\n${typeLabel}\n\n### Target Region\n${regionLabel}\n\n### Description\n${detail}`;
    return { fullTitle: `${prefix} ${cleanTitle}`, body };
  };

  const hasAnyItems = ledger.wishlist.items.length > 0;

  return (
    <div className="od-block">
      {hasAnyItems ? (
        <>
          <div className="od-filter-bar">
            <div className="od-seg" role="group" aria-label="许愿类别">
              {(
                [
                  ['all', '全部'],
                  ['platform', '新平台'],
                  ['sdk', 'SDK 能力'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={`od-seg__btn ${filter === val ? 'is-active' : ''}`}
                  aria-pressed={filter === val}
                  onClick={() => setFilter(val)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="od-row-wrap od-ml-auto">
              <button
                type="button"
                id="openWishModalBtn"
                className="od-btn od-btn--primary od-btn--sm"
                onClick={() => setModalOpen(true)}
              >
                <SpriteIcon name="ri-add-line" size={14} />
                <span>提交许愿</span>
              </button>
            </div>
          </div>

          <div className="od-wish-list">
            {items.map((w) => {
              const prefix =
                w.category === 'platform'
                  ? ledger.wishlist.titlePrefixPlatform
                  : ledger.wishlist.titlePrefixSdk;
              const issueUrl = buildGithubIssueUrl(
                `${prefix} ${w.title}`,
                `### Request Type\n${w.category === 'platform' ? 'Platform' : 'SDK Capability'}\n\n### Target Region\n${REGION_EN[w.region] ?? w.region}\n\n### Description\n${w.summary}`,
              );
              return (
                <div key={w.id} className="od-wish-card">
                  <button
                    type="button"
                    className={`od-vote-btn ${w.voted ? 'is-voted' : ''}`}
                    onClick={() => toggleVote(w.id)}
                    aria-pressed={w.voted}
                    aria-label={`投票支持 ${w.title}`}
                  >
                    <SpriteIcon name="ri-arrow-up-line" size={15} />
                    <span className="od-vote-btn__count">{w.displayVotes}</span>
                  </button>
                  <div className="od-wish-card__body">
                    <div className="od-wish-card__head">
                      <span className="od-wish-card__title">{w.title}</span>
                      <StatusPill statusId={w.status} />
                    </div>
                    <p className="od-wish-card__desc">{w.summary}</p>
                    <div className="od-wish-card__foot">
                      <span>{w.category === 'platform' ? '新平台' : 'SDK 能力'}</span>
                      <span>·</span>
                      <span>{w.region}</span>
                      <span>·</span>
                      <a
                        className="od-text-link"
                        href={issueUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        在 GitHub 讨论 ↗
                      </a>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className="od-wish-empty">
          <span className="od-wish-empty__icon" aria-hidden="true">
            <SpriteIcon name="ri-sparkling-line" size={20} />
          </span>
          <p className="od-wish-empty__title">还没有收到公开许愿</p>
          <p className="od-wish-empty__desc">
            想让我们优先接入哪个游戏渠道或 SDK 能力？提交你的需求，我们会根据创作者呼声评估后续支持计划。
          </p>
          <button
            type="button"
            id="openWishModalBtn"
            className="od-btn od-btn--primary od-btn--sm"
            onClick={() => setModalOpen(true)}
          >
            <SpriteIcon name="ri-add-line" size={14} />
            <span>提交第一个许愿</span>
          </button>
        </div>
      )}

      <Dialog.Root open={modalOpen} onOpenChange={setModalOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="od-backdrop" />
          <Dialog.Popup className="od-modal">
            <div className="od-modal__head">
              <Dialog.Title className="od-modal__title">提交新许愿</Dialog.Title>
              <Dialog.Close className="od-icon-btn" aria-label="关闭弹窗">
                <SpriteIcon name="ri-close-line" size={16} />
              </Dialog.Close>
            </div>

            <div className="od-modal__body">
              <div className="od-form-row">
                <BaseSelectField
                  label="类型"
                  value={cat}
                  options={CATEGORY_OPTIONS}
                  onChange={setCat}
                  triggerId="wishCatTrigger"
                />
                <BaseSelectField
                  label="区域"
                  value={region}
                  options={REGION_OPTIONS}
                  onChange={setRegion}
                  triggerId="wishRegionTrigger"
                />
              </div>

              <label className="od-field">
                <span className="od-field__label">平台或能力名称</span>
                <input
                  type="text"
                  className="od-input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="例如：支持 Roblox / 支付宝小游戏 / 云排行榜"
                />
              </label>

              <label className="od-field">
                <span className="od-field__label">需求说明</span>
                <textarea
                  className="od-input od-textarea"
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  placeholder="简述使用场景、变现方式或官方文档链接…"
                />
              </label>
            </div>

            <div className="od-modal__foot">
              <button
                type="button"
                className="od-btn od-btn--sm"
                onClick={async () => {
                  const { fullTitle, body } = buildPayload();
                  await copyToClipboard(`# ${fullTitle}\n\n${body}`, '已复制');
                }}
              >
                复制内容
              </button>
              <button
                type="button"
                className="od-btn od-btn--primary od-btn--sm"
                onClick={() => {
                  const { fullTitle, body } = buildPayload();
                  const url = buildGithubIssueUrl(fullTitle, body);
                  window.open(url, '_blank', 'noopener,noreferrer');
                  setModalOpen(false);
                }}
              >
                前往 GitHub 提交 ↗
              </button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
