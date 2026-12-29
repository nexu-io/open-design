import { ConfirmDialogStyles } from '../common/ConfirmDialogStyles';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import type { CanvasDocument } from '@shared/types';
import { api } from '../../api/client';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';

interface Props {
  projectId: string;
  id: string;
  isZh: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
}

export function RenameCanvasDialog({ projectId, id, isZh, onClose, returnFocus }: Props) {
  const t = useI18n();
  const { flush, hasUnsavedChanges } = useAppStore(s => s.canvasSaves);
  const rename = useAppStore(s => s.renameCanvas);
  const [base, setBase] = useState<CanvasDocument>();
  const [value, setValue] = useState('');
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const key = `${projectId}:${id}`;
      await flush(key);
      if (controller.signal.aborted) return;
      if (hasUnsavedChanges(key)) {
        setError(true);
        return;
      }
      const canvas = await api.getCanvas(projectId, id, AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]));
      if (controller.signal.aborted) return;
      setBase(canvas);
      setValue(canvas.name);
    };
    void load().catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [projectId, id, flush, hasUnsavedChanges]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => input.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [base]);

  useEffect(() => () => {
    const target = returnFocus.current;
    if (target) window.requestAnimationFrame(() => target.focus());
  }, [returnFocus]);

  const disabled = saving || !base?.revision || !value.trim() || value.trim() === base.name;
  const submit = async () => {
    if (!base || disabled) return;
    setSaving(true);
    setError(false);
    try {
      const latest = await rename(base, value);
      if (!latest) return onClose();
      setBase(latest);
      setConflict(true);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <ConfirmDialogStyles />
      <Modal
        open
        size="sm"
        title={isZh ? '重命名画布' : 'Rename canvas'}
        confirmLoading={saving}
        labels={{ close: t.app.close }}
        footer={null}
        className="otv-confirm-dialog"
        onOpenChange={(open) => {
          if (!open && !saving) onClose();
        }}
      >
        <form
          className="otv-confirm-content"
          data-testid="rename-canvas"
          onKeyDown={e => { if (e.key !== 'Escape') e.stopPropagation(); }}
          onSubmit={e => { e.preventDefault(); void submit(); }}
        >
          <div className="otv-confirm-body">
            <p className="otv-confirm-description" aria-live="polite">
              {conflict
                ? (isZh ? `画布已在别处更新。当前名称为「${base?.name}」。` : `Canvas changed elsewhere. Current name: “${base?.name}”.`)
                : (isZh ? '只修改这张画布，项目名称不变。' : 'Only this canvas will be renamed.')}
            </p>
            <label>
              {isZh ? '我的名称' : 'My name for this canvas'}
              <Input ref={input} data-testid="canvas-name-input" value={value}
                readOnly={!base || saving} onChange={e => setValue(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault(); }} />
            </label>
            {error && <div role="alert">{isZh ? '无法同步画布，请确认更改已保存后重试。' : 'Could not sync the canvas. Save pending edits and try again.'}</div>}
          </div>
          <div className="otv-confirm-footer">
            <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={onClose} data-testid="rename-cancel">
              {conflict ? (isZh ? '保留当前名称' : 'Keep current name') : (isZh ? '取消' : 'Cancel')}
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={saving} disabled={disabled} data-testid="rename-save">
              {conflict ? (isZh ? '使用我的名称' : 'Use my name') : (isZh ? '保存' : 'Save')}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
