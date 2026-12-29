import { cloudEnabled, isCloud } from '@/api/cloud';
import React from 'react';
import RiAddBoxLine from 'open-design-ui/icons/add-box-line';
import RiBox3Line from 'open-design-ui/icons/box-3-line';
import RiFunctionLine from 'open-design-ui/icons/function-line';
import RiKeyboardBoxLine from 'open-design-ui/icons/keyboard-box-line';
import RiListIndefinite from 'open-design-ui/icons/list-indefinite';
import RiMultiImageLine from 'open-design-ui/icons/multi-image-line';
import RiQuestionLine from 'open-design-ui/icons/question-line';
import RiSettings3Line from 'open-design-ui/icons/settings-3-line';
import RiShapesLine from 'open-design-ui/icons/shapes-line';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import { useAppStore, type DrawerKind } from '@/store/useAppStore';
import { trackUiClick } from '@/tracking/tracert';
import { useElementViewed } from '@/tracking/useElementViewed';
import { AddNodeDrawer } from './AddNodeDrawer';
import { AllToolsDrawer } from './AllToolsDrawer';
import { AssetLibraryDrawer } from './AssetLibraryDrawer';
import { MaterialSquareDrawer } from './MaterialSquareDrawer';
import { NodeListDrawer } from './NodeListDrawer';
import { LazyStyle } from '../common/LazyStyle';
import floatingDrawersCss from './floating-drawers.css?inline';

export { NodeListDrawer, MaterialSquareDrawer, AssetLibraryDrawer, AddNodeDrawer, AllToolsDrawer };

export const LeftToolRail: React.FC = () => {
  const locale = useAppStore((s) => s.locale);
  const activeDrawer = useAppStore((s) => s.activeDrawer);
  const toggleDrawer = useAppStore((s) => s.toggleDrawer);
  const openModal = useAppStore((s) => s.openModal);
  const addNode = useAppStore((s) => s.addNode);
  const requestFocusNode = useAppStore((s) => s.requestFocusNode);
  const pushToast = useAppStore((s) => s.pushToast);
  const isZh = locale === 'zh-CN';

  useElementViewed(
    Boolean(activeDrawer),
    activeDrawer ? `canvas_left_rail:drawer:${activeDrawer}` : null,
    'canvas_left_rail',
    'drawer',
    activeDrawer ? { option_value: activeDrawer } : undefined,
  );

  const handleAddStage3D = () => {
    const pid = useAppStore.getState().activeProjectId;
    const created = addNode('stage3d');
    if (created) {
      trackUiClick('stage3d', 'add_stage3d', {
        trigger: 'left_rail',
        ...(pid ? { work_id: pid } : {}),
      });
      requestFocusNode(created.id);
      pushToast(isZh ? '已添加 3D 场景' : '3D stage added', 'success');
    } else {
      trackUiClick('stage3d', 'open_sculta', {
        trigger: 'left_rail',
        ...(pid ? { work_id: pid } : {}),
      });
      openModal('sculta-3d');
    }
  };

  const topItems: Array<{ id: Exclude<DrawerKind, null>; label: string; icon: React.ReactNode }> = [
    { id: 'nodes', label: isZh ? '节点列表' : 'Nodes', icon: <RiListIndefinite size={16} aria-hidden="true" /> },
    { id: 'materials', label: isZh ? '素材广场' : 'Materials', icon: <RiShapesLine size={16} aria-hidden="true" /> },
    { id: 'assets', label: isZh ? '资产库' : 'Assets', icon: <RiMultiImageLine size={16} aria-hidden="true" /> },
    { id: 'add', label: isZh ? '添加节点' : 'Add', icon: <RiAddBoxLine size={16} aria-hidden="true" /> },
    { id: 'tools', label: isZh ? '全部功能' : 'Tools', icon: <RiFunctionLine size={16} aria-hidden="true" /> },
  ];

  return (
    <>
      <LazyStyle id="floating-drawers" css={floatingDrawersCss} />
      <nav className="otv-rail" aria-label={isZh ? '画布工具栏' : 'Canvas Tools'}>
        <div className="otv-rail-group">
          {topItems.map((item) => {
            const active = activeDrawer === item.id;
            return (
              <React.Fragment key={item.id}>
                {item.id === 'add' && (
                  <div className="otv-rail-sep" role="separator" aria-orientation="horizontal" />
                )}
                <Button
                  type="button"
                  variant="plain"
                  className={cn('otv-rail-btn', active && 'active')}
                  onClick={() => {
                    trackUiClick('canvas_left_rail', 'toggle_drawer', {
                      option_value: item.id,
                      trigger: active ? 'close' : 'open',
                    });
                    toggleDrawer(item.id);
                  }}
                  title={item.label}
                  aria-label={item.label}
                  aria-pressed={active}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </Button>
              </React.Fragment>
            );
          })}
          {cloudEnabled('Sculta3D') && <Button
            type="button"
            variant="plain"
            className="otv-rail-btn"
            onClick={handleAddStage3D}
            title={
              isZh
                ? '添加 3D 场景节点（AI 一句话生成 3D 白模 · 多机位 · 录运镜）'
                : 'Add 3D Stage Node (AI 3D Blocking · Multi-Cam · Camera Move)'
            }
            aria-label={isZh ? '3D 场景' : '3D Stage'}
            data-testid="rail-sculta-3d-btn"
          >
            <RiBox3Line size={17} aria-hidden="true" />
            <span>{isZh ? '3D 场景' : '3D'}</span>
          </Button>}
        </div>

        <div className="otv-rail-group otv-rail-group-bottom">
          {!isCloud() && <Button
            type="button"
            variant="ghost"
            size="xs"
            title={isZh ? '设置' : 'Settings'}
            aria-label={isZh ? '设置' : 'Settings'}
            icon={<RiSettings3Line size={15} aria-hidden="true" />}
            onClick={() => {
              trackUiClick('canvas_left_rail', 'open_settings');
              openModal('settings', 'general');
            }}
            data-testid="rail-settings-btn"
          />}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            title={isZh ? '快捷键' : 'Shortcuts'}
            aria-label={isZh ? '快捷键' : 'Shortcuts'}
            icon={<RiKeyboardBoxLine size={15} aria-hidden="true" />}
            onClick={() => {
              trackUiClick('canvas_left_rail', 'open_shortcuts');
              openModal('shortcuts');
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="xs"
            title={isZh ? '帮助' : 'Help'}
            aria-label={isZh ? '帮助' : 'Help'}
            icon={<RiQuestionLine size={15} aria-hidden="true" />}
            onClick={() => {
              trackUiClick('canvas_left_rail', 'open_help');
              openModal('help');
            }}
          />
        </div>
      </nav>

      {activeDrawer === 'nodes' && <NodeListDrawer />}
      {activeDrawer === 'materials' && <MaterialSquareDrawer />}
      {activeDrawer === 'assets' && <AssetLibraryDrawer />}
      {activeDrawer === 'add' && <AddNodeDrawer />}
      {activeDrawer === 'tools' && <AllToolsDrawer />}
    </>
  );
};
