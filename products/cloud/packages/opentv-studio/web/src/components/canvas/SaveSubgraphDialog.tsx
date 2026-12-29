import React, { useEffect, useMemo, useRef, useState } from 'react';
import RiBookmarkLine from 'open-design-ui/icons/bookmark-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Input } from 'open-design-ui/input';
import { isWorkflowSnippetTemplate } from '@shared/subgraph-snippet';
import { useAppStore } from '@/store/useAppStore';

export interface SaveSubgraphDialogProps {
  open: boolean;
  selectedNodeIds: string[];
  internalEdgeCount: number;
  isZh: boolean;
  onClose: () => void;
}

export const SaveSubgraphDialog: React.FC<SaveSubgraphDialogProps> = ({
  open,
  selectedNodeIds,
  internalEdgeCount,
  isZh,
  onClose,
}) => {
  const templates = useAppStore((s) => s.templates);
  const saveSelectedSubgraph = useAppStore((s) => s.saveSelectedSubgraph);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [exposeAsSkill, setExposeAsSkill] = useState(true);
  const [overwriteId, setOverwriteId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const existingSnippets = useMemo(
    () => templates.filter((tpl) => tpl.source === 'custom' && isWorkflowSnippetTemplate(tpl)),
    [templates],
  );

  useEffect(() => {
    if (!open) return;
    setName('');
    setDescription('');
    setExposeAsSkill(true);
    setOverwriteId('');
    setError(null);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError(isZh ? '请输入片段名称' : 'Please enter a snippet name');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await saveSelectedSubgraph({
        ...(overwriteId ? { id: overwriteId } : {}),
        name: trimmed,
        description: description.trim() || undefined,
        exposeAsSkill,
        nodeIds: selectedNodeIds,
      });
      if (saved) {
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="otv-subgraph-backdrop nowheel"
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? '沉淀为可复用工作流片段' : 'Save as Reusable Workflow Snippet'}
      data-testid="save-subgraph-dialog"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget && !saving) onClose();
      }}
    >
      <form className="otv-subgraph-dialog" onSubmit={(e) => void handleSubmit(e)}>
        <div className="otv-subgraph-dialog-head">
          <div className="otv-subgraph-dialog-title">
            <RiBookmarkLine size={15} aria-hidden="true" />
            <span>{isZh ? '沉淀为可复用工作流片段' : 'Save Reusable Workflow Snippet'}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={isZh ? '关闭' : 'Close'}
            icon={<RiCloseLine size={14} />}
            disabled={saving}
            onClick={onClose}
          />
        </div>

        <p className="otv-subgraph-summary">
          {isZh
            ? `已框选 ${selectedNodeIds.length} 个节点 · ${internalEdgeCount} 条内部连线（按当前工作区权限隔离保存）`
            : `${selectedNodeIds.length} nodes · ${internalEdgeCount} internal edges (isolated to current workspace)`}
        </p>

        <label className="otv-subgraph-field">
          <span>{isZh ? '片段 / 技能名称' : 'Snippet / Skill Name'}</span>
          <Input
            ref={inputRef}
            type="text"
            size="default"
            data-testid="save-subgraph-name-input"
            maxLength={128}
            placeholder={isZh ? '例如：角色三视图生成流' : 'e.g. Character Turnaround Flow'}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError(null);
            }}
          />
        </label>

        <label className="otv-subgraph-field">
          <span>{isZh ? '用途说明（可选）' : 'Description (optional)'}</span>
          <Input
            type="text"
            size="default"
            data-testid="save-subgraph-desc-input"
            maxLength={400}
            placeholder={isZh ? '说明适用场景或提示词替换点' : 'Describe when to reuse this subgraph'}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>

        {existingSnippets.length > 0 && (
          <label className="otv-subgraph-field">
            <span>{isZh ? '保存方式' : 'Save Mode'}</span>
            <select
              className="otv-input"
              value={overwriteId}
              onChange={(e) => {
                const nextId = e.target.value;
                setOverwriteId(nextId);
                if (nextId) {
                  const found = existingSnippets.find((s) => s.id === nextId);
                  if (found && !name.trim()) setName(found.name);
                  if (found && !description.trim()) setDescription(found.description);
                }
              }}
            >
              <option value="">{isZh ? '另存为新片段' : 'Save as new snippet'}</option>
              {existingSnippets.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {isZh ? `覆盖更新：${tpl.name}` : `Update existing: ${tpl.name}`}
                </option>
              ))}
            </select>
          </label>
        )}

        <Checkbox
          className="otv-subgraph-check"
          checked={exposeAsSkill}
          onChange={(e) => setExposeAsSkill(e.target.checked)}
        >
          <span>
            {isZh
              ? '标记为可调用自定义技能（同步展示在添加节点与技能检索中）'
              : 'Mark as reusable custom skill (available in Add Node & skill search)'}
          </span>
        </Checkbox>

        {error && <div className="otv-subgraph-error" role="alert">{error}</div>}

        <div className="otv-subgraph-actions">
          <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={onClose}>
            {isZh ? '取消' : 'Cancel'}
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            data-testid="save-subgraph-confirm"
            loading={saving}
            disabled={saving || !name.trim()}
          >
            {isZh ? '确认沉淀' : 'Save Snippet'}
          </Button>
        </div>
      </form>
    </div>
  );
};
