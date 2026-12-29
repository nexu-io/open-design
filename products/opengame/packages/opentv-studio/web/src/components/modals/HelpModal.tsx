import { ModalDialog, ModalTitle } from './ModalDialog';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiQuestionLine from 'open-design-ui/icons/question-line';
import { Button } from 'open-design-ui/button';
import { CommunityChat } from '../common/CommunityChat';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';

export function HelpModal() {
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const closeModal = useAppStore((s) => s.closeModal);

  return (
    <ModalDialog onDismiss={closeModal} className="otv-modal otv-modal-sm">
        <div className="otv-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)' }}>
            <RiQuestionLine size={16} />
            <ModalTitle className="otv-modal-title">{t.modals.helpTitle}</ModalTitle>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="md"
            aria-label={t.app.close}
            icon={<RiCloseLine size={16} aria-hidden="true" />}
            onClick={closeModal}
          />
        </div>
        <div className="otv-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-12)', fontSize: 'var(--od-text-sm)' }}>
          <div className="otv-card otv-card-pad" style={{ background: 'var(--otv-surface-2)', gap: 'var(--od-space-6)' }}>
            <strong>1. {locale === 'zh-CN' ? '无限画布 DAG 创作' : 'Infinite Canvas DAG'}</strong>
            <span className="otv-muted">
              {locale === 'zh-CN'
                ? '双击画布添加节点（文本/脚本/AI导演台/图片/视频/音频/剪辑器），拖拽连线后点击节点运行，或一键运行整条工作流。'
                : 'Double-click to add nodes, wire handles together, and run individual nodes or the full workflow.'}
            </span>
          </div>
          <div className="otv-card otv-card-pad" style={{ background: 'var(--otv-surface-2)', gap: 'var(--od-space-6)' }}>
            <strong>2. {locale === 'zh-CN' ? '故事板与成片合成' : 'Storyboard & Video Export'}</strong>
            <span className="otv-muted">
              {locale === 'zh-CN'
                ? '点击左下角切换至「故事板」视图，按镜头审阅并一键合成带音轨的 9:16 或 16:9 完整 MP4 成片。'
                : 'Switch to Storyboard from the bottom-left bar to review shots and stitch a final MP4.'}
            </span>
          </div>
          <div className="otv-card otv-card-pad" style={{ background: 'var(--otv-surface-2)', gap: 'var(--od-space-6)' }}>
            <strong>3. {locale === 'zh-CN' ? 'Agent 原生协作与 MCP' : 'Agent-Native & MCP'}</strong>
            <span className="otv-muted">
              {locale === 'zh-CN'
                ? '支持内置创作 Agent 与本地 Codex / Antigravity / Claude Code，输入 @ 可直接引用模型、节点与资产。'
                : 'Use the built-in Agent or local CLIs with @mentions and built-in MCP tools.'}
            </span>
          </div>
        </div>
        <div className="otv-modal-footer">
          <CommunityChat />
        </div>
    </ModalDialog>
  );
}
