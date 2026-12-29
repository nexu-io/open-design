import { use, useState } from 'react';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiEqualizerLine from 'open-design-ui/icons/equalizer-line';
import RiFileEditLine from 'open-design-ui/icons/file-edit-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiVidicon2Line from 'open-design-ui/icons/vidicon-2-line';
import { Button } from 'open-design-ui/button';
import { PortalContainer } from '../../productRoot';
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from 'open-design-ui/dropdown';
import type { CanvasNode } from '@shared/types';
import { useAppStore } from '../../store/useAppStore';
import { focusCanvasNode } from '../drawers/NodeListDrawer';
import { trackUiClick } from '../../tracking/tracert';
import { LazyStyle } from '../common/LazyStyle';
import templateQuickEditCss from './template-quick-edit.css?inline';

export function TemplateQuickEdit() {
  const [dismissed, setDismissed] = useState(false);
  const zh = useAppStore(s => s.locale === 'zh-CN');
  const activeProjectId = useAppStore(s => s.activeProjectId);
  const nodes = useAppStore(s => s.getActiveCanvas()?.nodes);
  const selected = useAppStore(s => s.selectedNodeId);
  const select = useAppStore(s => s.selectNode);
  if (dismissed || !nodes?.length) return null;

  const groups = [
    { type: 'script', label: zh ? '修改故事' : 'Story', Icon: RiFileEditLine },
    { type: 'image', label: zh ? '角色与画面' : 'Visuals', Icon: RiImageLine },
    { type: 'video', label: zh ? '调整运镜' : 'Motion', Icon: RiVidicon2Line },
  ].map(group => ({ ...group, targets: nodes.filter(n => n.type === group.type) }))
    .filter(group => group.targets.length);
  if (!groups.length) return null;

  function edit(node: CanvasNode) {
    trackUiClick('template_quick_edit', 'select_step', {
      option_value: node.type,
      ...(activeProjectId ? { work_id: activeProjectId } : {}),
    });
    select(node.id);
    focusCanvasNode(node.id);
  }

  return (
    <div className="otv-quick-edit" role="group" aria-label={zh ? '赛博长安快速修改' : "Quick edit Cyber Chang'an"}
      data-testid="template-quick-edit">
      <LazyStyle id="template-quick-edit" css={templateQuickEditCss} />
      <span className="otv-quick-edit-title">
        <RiEqualizerLine size={14} aria-hidden="true" />
        {zh ? '快速修改' : 'Quick edit'}
      </span>
      {groups.map(({ type, label, targets, Icon }) => {
        const active = targets.some(n => n.id === selected);
        const trigger = (
          <Button type="button" variant="ghost" size="xs" className="otv-editor-toggle" data-active={active}
            data-testid={`quick-edit-${type}`} icon={<Icon size={14} aria-hidden="true" />}
            onClick={targets.length === 1 ? () => edit(targets[0]) : undefined}>
            {label}
            {targets.length > 1 && <RiArrowDownSLine size={12} aria-hidden="true" />}
          </Button>
        );
        if (targets.length === 1) return <span key={type}>{trigger}</span>;
        return (
          <Dropdown key={type}>
            <DropdownTrigger render={trigger} />
            <DropdownContent container={use(PortalContainer)} placement="bottom-start" sideOffset={8}
              positionerClassName="otv-od-positioner" className="otv-select-menu">
              {targets.map(node => (
                <DropdownItem key={node.id} onClick={() => edit(node)}
                  className="otv-select-option" data-selected={node.id === selected || undefined}
                  data-testid={`quick-target-${node.id}`}>
                  {node.data.label}
                </DropdownItem>
              ))}
            </DropdownContent>
          </Dropdown>
        );
      })}
      <Button type="button" variant="ghost" size="xs" icon={<RiCloseLine size={14} aria-hidden="true" />}
        aria-label={zh ? '关闭快速修改' : 'Dismiss quick edit'} data-testid="dismiss-quick-edit"
        onClick={() => {
          trackUiClick('template_quick_edit', 'dismiss', {
            ...(activeProjectId ? { work_id: activeProjectId } : {}),
          });
          setDismissed(true);
        }} />
    </div>
  );
}
