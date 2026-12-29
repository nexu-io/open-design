import { getInteractiveStudioCopy } from '@/i18n/interactive-studio';
import { animateSpinner } from '@/utils/animateSpinner';
import React, { useState } from 'react';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiClapperboardLine from 'open-design-ui/icons/clapperboard-line';
import RiCursorLine from 'open-design-ui/icons/cursor-line';
import RiEqualizerLine from 'open-design-ui/icons/equalizer-line';
import RiExpandDiagonalLine from 'open-design-ui/icons/expand-diagonal-line';
import RiFlowChart from 'open-design-ui/icons/flow-chart';
import RiGitBranchLine from 'open-design-ui/icons/git-branch-line';
import RiHand from 'open-design-ui/icons/hand';
import RiLayoutGridLine from 'open-design-ui/icons/layout-grid-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiMacbookLine from 'open-design-ui/icons/macbook-line';
import RiMap2Line from 'open-design-ui/icons/map-2-line';
import RiMouseLine from 'open-design-ui/icons/mouse-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import type { WorkflowScope } from '@shared/workflow-scope';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import { Divider } from 'open-design-ui/divider';
import { Popover, PopoverContent, PopoverTrigger } from 'open-design-ui/popover';
import { Slider } from 'open-design-ui/slider';
import { useNavigate } from 'react-router';
import { buildWorkspacePath } from '@/router/paths';
import { useAppStore, type CanvasToolMode, type ViewMode } from '@/store/useAppStore';
import { trackUiClick } from '@/tracking/tracert';
import { useI18n } from '@/store/useI18n';
import type { CanvasInputMode } from '@/utils/canvasInput';
import { isCanvasWorkflowRunning } from './canvasRunState';
import { useCanvasInteraction } from './CanvasInteractionContext';
import { CanvasAuditPopover } from './CanvasAuditPopover';

interface CanvasBottomBarProps {
  workflowDisabledReasonFor: (nodeIds?: string[]) => string | undefined;
  activeTool: CanvasToolMode;
  zoomPercent: number;
  onSetZoom: (zoom: number, immediate?: boolean) => void;
  onFitView: () => void;
  onAutoLayout: () => void;
}

export const CanvasBottomBar: React.FC<CanvasBottomBarProps> = ({
  workflowDisabledReasonFor,
  activeTool,
  zoomPercent,
  onSetZoom,
  onFitView,
  onAutoLayout,
}) => {
  const navigate = useNavigate();
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const setCanvasToolMode = useAppStore((s) => s.setCanvasToolMode);
  const canvasInputMode = useAppStore((s) => s.canvasInputMode);
  const setCanvasInputMode = useAppStore((s) => s.setCanvasInputMode);
  const viewMode = useAppStore((s) => s.viewMode);
  const setViewMode = useAppStore((s) => s.setViewMode);
  const canvas = useAppStore((s) => s.getActiveCanvas());
  const jobs = useAppStore((s) => s.jobs);
  const minimapVisible = useAppStore((s) => s.minimapVisible);
  const toggleMinimap = useAppStore((s) => s.toggleMinimap);
  const runWorkflow = useAppStore((s) => s.runWorkflow);
  const { directorBranches } = useCanvasInteraction();
  const [runMenuOpen, setRunMenuOpen] = useState(false);

  const [barEl, setBarEl] = useState<HTMLDivElement | null>(null);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [inputMenuOpen, setInputMenuOpen] = useState(false);
  const [auditMenuOpen, setAuditMenuOpen] = useState(false);

  const handleSwitchViewMode = (mode: ViewMode) => {
    setViewMenuOpen(false);
    setViewMode(mode);
    if (activeProjectId) {
      void navigate(buildWorkspacePath(activeProjectId, mode, activeCanvasId));
    }
  };

  const copy = getInteractiveStudioCopy(locale).toolbar;
  const nodeCount = canvas?.nodes.length ?? 0;
  const isWorkflowRunning = isCanvasWorkflowRunning(
    canvas?.nodes,
    jobs,
    activeProjectId,
    activeCanvasId,
  );
  const currentIds = directorBranches ? [...directorBranches.current] : undefined;
  const workflowDisabledReason = currentIds?.length === 0
    ? copy.noShots
    : workflowDisabledReasonFor(currentIds);
  const hasOtherBranches = Boolean(directorBranches?.other.size);
  const allDisabledReason = hasOtherBranches && runMenuOpen ? workflowDisabledReasonFor() : undefined;
  const runLabel = currentIds
    ? copy.runCurrent(currentIds.length)
    : copy.runAll;

  const handleRun = (scope: WorkflowScope) => {
    const currentShots = 'nodeIds' in scope;
    trackUiClick('canvas_run', currentShots ? 'run_selected' : 'run_all', {
      ...(activeProjectId ? { work_id: activeProjectId } : {}),
      ...(currentShots ? { option_value: 'current_shots' } : {}),
    });
    void runWorkflow(scope);
  };

  const inputModes: Array<{ id: CanvasInputMode; label: string; icon: React.ReactNode }> = [
    { id: 'auto', label: copy.auto, icon: <RiEqualizerLine size={13} /> },
    { id: 'trackpad', label: copy.trackpad, icon: <RiMacbookLine size={13} /> },
    { id: 'mouse', label: copy.mouse, icon: <RiMouseLine size={13} /> },
  ];

  const anyMenuOpen = inputMenuOpen || viewMenuOpen || zoomMenuOpen || runMenuOpen || auditMenuOpen;

  return (
    <div
      ref={setBarEl}
      className="otv-canvas-bottom-bar nowheel"
      style={anyMenuOpen ? { zIndex: 85 } : undefined}
    >
      {nodeCount > 0 && workflowDisabledReason && !isWorkflowRunning && !anyMenuOpen && (
        <div id="canvas-run-reason" role="status" className="otv-icon-tooltip"
          style={{ position: 'absolute', bottom: '100%', right: 0, maxWidth: '100%', overflowWrap: 'anywhere' }}>
          {workflowDisabledReason}
        </div>
      )}
      <div className="otv-canvas-bottom-bar-track">
      <Button
        type="button"
        variant="ghost"
        className="otv-editor-toggle"
        size="xs"
        icon={<RiCursorLine size={14} aria-hidden="true" />}
        title={copy.selectTitle}
        aria-label={copy.select}
        aria-pressed={activeTool === 'select'}
        onClick={() => {
          trackUiClick('canvas_bottom_bar', 'switch_tool_mode', { option_value: 'select' });
          setCanvasToolMode('select');
        }}
      />
      <Button
        type="button"
        variant="ghost"
        className="otv-editor-toggle"
        size="xs"
        icon={<RiHand size={14} aria-hidden="true" />}
        title={copy.panTitle}
        aria-label={copy.pan}
        aria-pressed={activeTool === 'pan'}
        onClick={() => {
          trackUiClick('canvas_bottom_bar', 'switch_tool_mode', { option_value: 'pan' });
          setCanvasToolMode('pan');
        }}
      />

      {/* Input device settings */}
      <Popover
        open={inputMenuOpen}
        onOpenChange={(open) => {
          if (open) trackUiClick('canvas_bottom_bar', 'open_tool_menu');
          setInputMenuOpen(open);
          if (open) {
            setViewMenuOpen(false);
            setZoomMenuOpen(false);
            setRunMenuOpen(false);
            setAuditMenuOpen(false);
          }
        }}
      >
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="xs"
              icon={<RiEqualizerLine size={14} aria-hidden="true" />}
              className="otv-editor-toggle"
              aria-label={copy.inputDevice}
              data-testid="canvas-input-mode-btn"
            />
          }
        />
        <PopoverContent
          placement="top-start"
          arrow={false}
          sideOffset={8}
          container={barEl}
          positionerClassName="otv-od-positioner"
          className="otv-popover"
          style={{
            minWidth: 196,
            padding: 'var(--od-space-6)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--od-space-2)',
          }}
        >
          <div
            className="otv-subtle"
            style={{ fontSize: 'var(--od-text-xs)', fontWeight: 600, padding: 'var(--od-space-4) var(--od-space-6)' }}
          >
            {copy.inputDevice}
          </div>
          {inputModes.map((item) => (
            <Button
              key={item.id}
              type="button"
              variant="plain"
              className={cn('otv-mention-item', canvasInputMode === item.id && 'active')}
              data-testid={`canvas-input-mode-option-${item.id}`}
              onClick={() => {
                trackUiClick('canvas_bottom_bar', 'switch_input_mode', { option_value: item.id });
                setCanvasInputMode(item.id);
                setInputMenuOpen(false);
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
                {item.icon}
                <span>{item.label}</span>
              </span>
              {canvasInputMode === item.id && <RiCheckLine size={13} aria-hidden="true" />}
            </Button>
          ))}
        </PopoverContent>
      </Popover>

      <span className="otv-canvas-bottom-bar-sep" aria-hidden="true" />

      {/* Workspace view switcher */}
      <Popover
        open={viewMenuOpen}
        onOpenChange={(open) => {
          if (open) trackUiClick('canvas_bottom_bar', 'open_view_menu');
          setViewMenuOpen(open);
          if (open) {
            setZoomMenuOpen(false);
            setInputMenuOpen(false);
            setRunMenuOpen(false);
            setAuditMenuOpen(false);
          }
        }}
      >
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="otv-bar-icon-trigger otv-editor-toggle"
              title={copy.titles[viewMode]}
              aria-label={copy.labels[viewMode]}
            >
              {viewMode === 'storyboard' ? (
                <RiClapperboardLine size={14} aria-hidden="true" />
              ) : viewMode === 'interactive' ? (
                <RiGitBranchLine size={14} aria-hidden="true" />
              ) : (
                <RiFlowChart size={14} aria-hidden="true" />
              )}
              <span className="otv-bar-view-label otv-sr-only">
                {copy.labels[viewMode]}
              </span>
            </Button>
          }
        />
        <PopoverContent
          placement="top-start"
          arrow={false}
          sideOffset={8}
          container={barEl}
          positionerClassName="otv-od-positioner"
          className="otv-popover"
          style={{
            minWidth: 180,
            padding: 'var(--od-space-6)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--od-space-2)',
          }}
        >
          <Button
            type="button"
            variant="plain"
            className={cn('otv-mention-item', viewMode === 'canvas' && 'active')}
            onClick={() => handleSwitchViewMode('canvas')}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
              <RiFlowChart size={14} aria-hidden="true" />
              {copy.labels.canvas}
            </span>
            {viewMode === 'canvas' && <RiCheckLine size={13} aria-hidden="true" />}
          </Button>
          <Button
            type="button"
            variant="plain"
            className={cn('otv-mention-item', viewMode === 'storyboard' && 'active')}
            onClick={() => handleSwitchViewMode('storyboard')}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
              <RiClapperboardLine size={14} aria-hidden="true" />
              {copy.labels.storyboard}
            </span>
            {viewMode === 'storyboard' && <RiCheckLine size={13} aria-hidden="true" />}
          </Button>
          <Button
            type="button"
            variant="plain"
            className={cn('otv-mention-item', viewMode === 'interactive' && 'active')}
            data-testid="switch-view-interactive"
            onClick={() => handleSwitchViewMode('interactive')}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
              <RiGitBranchLine size={14} aria-hidden="true" />
              {copy.labels.interactive}
            </span>
            {viewMode === 'interactive' && <RiCheckLine size={13} aria-hidden="true" />}
          </Button>
        </PopoverContent>
      </Popover>

      <Button
        type="button"
        variant="ghost"
        size="xs"
        icon={<RiLayoutGridLine size={14} aria-hidden="true" />}
        title={t.workspace.autoLayoutTooltip}
        aria-label={t.workspace.autoLayoutDesc}
        data-testid="canvas-auto-layout-btn"
        onClick={() => {
          trackUiClick('canvas_bottom_bar', 'auto_layout');
          onAutoLayout();
        }}
      />

      <span className="otv-canvas-bottom-bar-sep" aria-hidden="true" />

      {/* Zoom % Popover (also houses Fit View & MiniMap toggle) */}
      <Popover
        open={zoomMenuOpen}
        onOpenChange={(open) => {
          if (open) trackUiClick('canvas_bottom_bar', 'open_zoom_menu');
          setZoomMenuOpen(open);
          if (open) {
            setViewMenuOpen(false);
            setInputMenuOpen(false);
            setRunMenuOpen(false);
            setAuditMenuOpen(false);
          }
        }}
      >
        <PopoverTrigger
          render={
            <Button type="button" variant="ghost" size="sm" className="otv-bar-zoom-btn otv-editor-toggle">
              <span>{zoomPercent}%</span>
              <RiArrowDownSLine size={11} className="otv-btn-chevron" aria-hidden="true" />
            </Button>
          }
        />
        <PopoverContent
          placement="top-start"
          arrow={false}
          sideOffset={8}
          container={barEl}
          positionerClassName="otv-od-positioner"
          className="otv-popover"
          style={{
            minWidth: 192,
            padding: 'var(--od-space-6)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--od-space-2)',
          }}
        >
          <div
            style={{
              padding: 'var(--od-space-4) var(--od-space-6) var(--od-space-8)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--od-space-6)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 'var(--od-text-xs)' }}>
              <span className="otv-subtle">{copy.zoom}</span>
              <span style={{ fontFamily: 'var(--otv-font-mono)', fontWeight: 600 }}>{zoomPercent}%</span>
            </div>
            <Slider
              label={copy.canvasZoom}
              value={Math.min(200, Math.max(25, zoomPercent))}
              min={25}
              max={200}
              step={5}
              onPreview={(val) => onSetZoom(val / 100, true)}
              onCommit={(val) => {
                trackUiClick('canvas_bottom_bar', 'set_zoom', { option_value: 'slider' });
                onSetZoom(val / 100, true);
              }}
            />
          </div>
          <Divider hairline="subtle" className="my-1" />
          {[50, 75, 100, 125, 150].map((pct) => (
            <Button
              key={pct}
              type="button"
              variant="plain"
              className={cn('otv-mention-item', zoomPercent === pct && 'active')}
              onClick={() => {
                trackUiClick('canvas_bottom_bar', 'set_zoom', { option_value: String(pct) });
                onSetZoom(pct / 100);
                setZoomMenuOpen(false);
              }}
            >
              <span>{pct}%</span>
              {zoomPercent === pct && <RiCheckLine size={13} aria-hidden="true" />}
            </Button>
          ))}
          <Divider hairline="subtle" className="my-1" />
          <Button
            type="button"
            variant="plain"
            className="otv-mention-item"
            onClick={() => {
              trackUiClick('canvas_bottom_bar', 'fit_view');
              onFitView();
              setZoomMenuOpen(false);
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
              <RiExpandDiagonalLine size={13} aria-hidden="true" />
              <span>{copy.fit}</span>
            </span>
          </Button>
          <Button
            type="button"
            variant="plain"
            className={cn('otv-mention-item', minimapVisible && 'active')}
            onClick={() => {
              trackUiClick('canvas_bottom_bar', 'toggle_minimap', {
                option_value: minimapVisible ? 'off' : 'on',
              });
              toggleMinimap();
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
              <RiMap2Line size={13} aria-hidden="true" />
              <span>{copy.minimap}</span>
            </span>
            {minimapVisible && <RiCheckLine size={13} aria-hidden="true" />}
          </Button>
        </PopoverContent>
      </Popover>

      <CanvasAuditPopover
        open={auditMenuOpen}
        onOpenChange={(open) => {
          setAuditMenuOpen(open);
          if (open) {
            setInputMenuOpen(false);
            setViewMenuOpen(false);
            setZoomMenuOpen(false);
            setRunMenuOpen(false);
          }
        }}
        container={barEl}
      />

      {nodeCount > 0 && (
        <>
          <span className="otv-canvas-bottom-bar-sep" aria-hidden="true" />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="otv-bar-run-btn"
            disabled={isWorkflowRunning || Boolean(workflowDisabledReason)}
            icon={
              isWorkflowRunning ? (
                <RiLoader4Line ref={animateSpinner} size={12} className="otv-spin" aria-hidden="true" />
              ) : (
                <RiPlayLine size={12} aria-hidden="true" />
              )
            }
            onClick={() => handleRun(currentIds ? { nodeIds: currentIds } : { all: true })}
            aria-label={isWorkflowRunning ? copy.running : runLabel}
            aria-busy={isWorkflowRunning || undefined}
            aria-describedby={workflowDisabledReason && !isWorkflowRunning && !anyMenuOpen ? 'canvas-run-reason' : undefined}
            title={workflowDisabledReason ?? (currentIds
              ? copy.runCurrentHint
              : copy.runAllHint)}
          >
            <span className="otv-bar-run-label">
              {isWorkflowRunning ? copy.running : runLabel}
            </span>
          </Button>
          {hasOtherBranches && (
            <Popover
              open={runMenuOpen}
              onOpenChange={(open) => {
                setRunMenuOpen(open);
                if (open) {
                  setInputMenuOpen(false);
                  setViewMenuOpen(false);
                  setZoomMenuOpen(false);
                  setAuditMenuOpen(false);
                }
              }}
            >
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    icon={<RiArrowDownSLine size={13} aria-hidden="true" />}
                    aria-label={copy.runScope}
                    data-testid="director-run-options"
                  />
                }
              />
              <PopoverContent
                placement="top-end"
                arrow={false}
                sideOffset={8}
                container={barEl}
                positionerClassName="otv-od-positioner"
                className="otv-popover"
                style={{ width: 248, padding: 'var(--od-space-10)' }}
              >
                <p className="otv-subtle" style={{ margin: '0 0 var(--od-space-8)', fontSize: 'var(--od-text-xs)' }}>
                  {copy.runAllWarning}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="director-run-all"
                  disabled={isWorkflowRunning || Boolean(allDisabledReason)}
                  title={allDisabledReason}
                  onClick={() => {
                    setRunMenuOpen(false);
                    handleRun({ all: true });
                  }}
                >
                  {copy.runAllCount(nodeCount)}
                </Button>
                {allDisabledReason && <p className="otv-subtle" role="status">{allDisabledReason}</p>}
              </PopoverContent>
            </Popover>
          )}
        </>
      )}
      </div>
    </div>
  );
};
