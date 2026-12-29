import { ModalDialog, ModalTitle } from './ModalDialog';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiKeyboardBoxLine from 'open-design-ui/icons/keyboard-box-line';
import { Button } from 'open-design-ui/button';
import { isCloud } from '../../api/cloud';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { detectClientPlatform, getModKeyLabel } from '../../utils/canvasInput';

export function ShortcutsModal() {
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const closeModal = useAppStore((s) => s.closeModal);

  const platform = detectClientPlatform();
  const mod = getModKeyLabel(platform);
  const isZh = locale === 'zh-CN';

  const items = [
    {
      key: isZh ? '双指滑动 (触控板)' : '2-Finger Scroll',
      desc: isZh ? '触控板自由上下左右平移画布' : 'Pan canvas freely on Mac / Win trackpad',
    },
    {
      key: `${isZh ? '双指捏合' : 'Pinch'} / ${mod} + Scroll`,
      desc: isZh ? '以光标为中心平滑缩放画布' : 'Zoom canvas around cursor',
    },
    {
      key: 'Shift + Scroll',
      desc: isZh ? '鼠标滚轮水平平移画布' : 'Horizontal canvas pan with mouse wheel',
    },
    {
      key: 'Space + Drag / Mid-Click',
      desc: isZh ? '任意工具下临时抓手平移画布' : 'Temporary hand pan in any tool mode',
    },
    { key: 'V / H', desc: isZh ? '切换选择指针 / 抓手平移工具' : 'Switch Select / Hand tool' },
    { key: `${mod} + 0 / 1 / +/-`, desc: isZh ? '适应画面 / 100% / 放大缩小' : 'Fit view / 100% / Zoom in & out' },
    { key: 'Shift + L', desc: t.workspace.autoLayoutDesc },
    { key: `${mod} + Z / Shift+Z`, desc: isZh ? '撤销 / 重做画布修改' : 'Undo / Redo canvas changes' },
    { key: `${mod} + C / V / D`, desc: isZh ? '复制 / 粘贴 / 创建节点副本' : 'Copy / Paste / Duplicate nodes' },
    { key: 'Double Click / Right Click', desc: isZh ? '快速创建节点或打开画布右键菜单' : 'Quick add node or open context menu' },
    { key: isZh ? '点击端口 + / 拖线松手' : 'Click Port + / Drag to Blank', desc: isZh ? '快速引用当前节点并创建兼容上下游节点' : 'Quickly spawn & connect compatible nodes' },
    { key: 'Delete / Backspace', desc: isZh ? '删除选中节点或连线' : 'Delete selected node or edge' },
    ...(!isCloud()
      ? [
          { key: `${mod} + Enter`, desc: isZh ? '发送 Agent 指令' : 'Send Agent prompt' },
          { key: '@', desc: isZh ? '在 Agent 输入框唤起 @模型 / @节点 / @资产 补全' : 'Open @model / @node / @asset autocomplete' },
        ]
      : []),
  ];

  return (
    <ModalDialog onDismiss={closeModal} className="otv-modal otv-modal-sm">
        <div className="otv-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)' }}>
            <RiKeyboardBoxLine size={16} />
            <ModalTitle className="otv-modal-title">{t.modals.shortcutsTitle}</ModalTitle>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="md"
            aria-label={isZh ? '关闭' : 'Close'}
            icon={<RiCloseLine size={16} aria-hidden="true" />}
            onClick={closeModal}
          />
        </div>
        <div className="otv-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-8)' }}>
          {items.map((item) => (
            <div
              key={item.key}
              className="otv-form-row"
              style={{
                padding: 'var(--od-space-8) var(--od-space-12)',
                borderRadius: 'var(--otv-radius-sm)',
                background: 'var(--otv-surface-2)',
              }}
            >
              <span style={{ fontSize: 'var(--od-text-sm)' }}>{item.desc}</span>
              <span className="otv-badge" style={{ fontFamily: 'var(--otv-font-mono)' }}>{item.key}</span>
            </div>
          ))}
        </div>
    </ModalDialog>
  );
}
