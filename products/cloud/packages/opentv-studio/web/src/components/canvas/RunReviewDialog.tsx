import { ConfirmDialogStyles } from '../common/ConfirmDialogStyles';
import { useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { useAppStore, type AppState } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { LazyStyle } from '../common/LazyStyle';
import { SelectDropdown } from '../common/SelectDropdown';
import runReviewCss from './run-review.css?inline';

export function RunReviewDialog() {
  const pending = useAppStore(s => s.runReview);
  return pending ? <Review key={pending.review.signature} {...pending} /> : null;
}

function Review({ review, notices, finish }: NonNullable<AppState['runReview']>) {
  const t = useI18n();
  const zh = useAppStore(s => s.locale === 'zh-CN');
  const [selections, setSelections] = useState<Record<string, number>>({});
  const unresolved = review.rows.filter(r => r.state === 'blocked' && !Object.hasOwn(selections, r.id)).length;
  const count = review.rows.filter(r => r.state !== 'reuse').length;
  return (
    <>
      <ConfirmDialogStyles />
      <LazyStyle id="run-review" css={runReviewCss} />
      <Modal
        open
        size="md"
        title={zh ? '运行前检查' : 'Review before running'}
        labels={{ close: t.app.close }}
        footer={null}
        className="otv-run-review"
        onOpenChange={(open) => {
          if (!open) finish();
        }}
      >
        <div className="otv-run-review-shell" data-testid="run-review">
          <div className="otv-run-review-body">
            <p className="otv-confirm-description">
              {zh ? '手动选择只对本次运行生效，画布保留原设置。' : 'Your selections apply to this run only. Canvas settings stay unchanged.'}
            </p>
            {notices.map((notice, i) => <div key={i} className="otv-run-row-hint">{notice}</div>)}
            {review.rows.map(row => {
              const selected = Object.hasOwn(selections, row.id);
              const blocked = row.state === 'blocked' && !selected;
              const label = row.state === 'reuse' ? (zh ? '复用成品' : 'Reuse')
                : blocked ? (zh ? '待处理' : 'Blocked') : (zh ? '将运行' : 'Run');
              return (
                <div key={row.id} className="otv-run-row" data-state={blocked ? 'blocked' : row.state === 'reuse' ? 'reuse' : 'run'}>
                  <div className="otv-run-row-title"><strong>{row.label}</strong><span>{label}</span></div>
                  {row.reason && (
                    <>
                      <div className="otv-run-row-hint">
                        {row.reason === 'spec'
                          ? zh ? `当前模型不支持 ${row.current}` : `Unsupported settings · ${row.current}`
                          : zh ? '保留参考图，改用图生图模型' : 'Keep the reference and choose an image editing model'}
                      </div>
                      {row.choices.length > 0 ? (
                        <SelectDropdown
                          ariaLabel={row.label}
                          testId={'review-choice-' + row.id}
                          value={selected ? String(selections[row.id]) : ''}
                          options={row.choices.map((item, i) => ({
                            value: String(i),
                            label: item.model || [item.durationSec && item.durationSec + (zh ? ' 秒' : 's'), item.resolution].filter(Boolean).join(' · '),
                          }))}
                          placeholder={zh ? '选择本次设置' : 'Choose settings'}
                          onValueChange={value => setSelections({ ...selections, [row.id]: Number(value) })}
                        />
                      ) : <div>{zh ? '没有匹配的模型，请返回画布调整。' : 'No matching model. Edit the canvas to continue.'}</div>}
                    </>
                  )}
                </div>
              );
            })}
          </div>
          <div className="otv-confirm-footer">
            <Button variant="secondary" size="sm" onClick={() => finish()} data-testid="review-cancel">
              {zh ? '返回画布' : 'Back to canvas'}
            </Button>
            <Button variant="primary" size="sm" disabled={unresolved > 0}
              onClick={() => finish({ signature: review.signature, selections })} data-testid="review-run">
              {unresolved > 0 ? (zh ? `还有 ${unresolved} 项待处理` : `${unresolved} remaining`)
                : zh ? `运行 ${count} 个节点` : `Run ${count} node${count === 1 ? '' : 's'}`}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
