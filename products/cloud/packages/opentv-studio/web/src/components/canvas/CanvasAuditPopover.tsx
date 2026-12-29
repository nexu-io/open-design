import React, { useEffect, useMemo } from 'react';
import RiAlertLine from 'open-design-ui/icons/alert-line';
import RiCrosshair2Line from 'open-design-ui/icons/crosshair-2-line';
import RiLinkUnlink from 'open-design-ui/icons/link-unlink';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import { Popover, PopoverContent, PopoverTrigger } from 'open-design-ui/popover';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/store/useI18n';
import { auditCanvasGraph, type CanvasAuditIssue } from './canvasGuardrails';

export interface CanvasAuditPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  container: HTMLDivElement | null;
}

export const CanvasAuditPopover: React.FC<CanvasAuditPopoverProps> = ({
  open,
  onOpenChange,
  container,
}) => {
  const { canvasAudit } = useI18n();
  const canvas = useAppStore((s) => s.getActiveCanvas());
  const project = useAppStore((s) => s.getActiveProject());
  const selectNode = useAppStore((s) => s.selectNode);
  const requestFocusNode = useAppStore((s) => s.requestFocusNode);
  const deleteEdges = useAppStore((s) => s.deleteEdges);
  const pushToast = useAppStore((s) => s.pushToast);

  const audit = useMemo(
    () =>
      auditCanvasGraph(canvas, {
        projectAspectRatio: project?.aspectRatio,
        entities: project?.entities,
      }),
    [canvas, project?.aspectRatio, project?.entities],
  );

  const totalCount = audit.issues.length;
  useEffect(() => {
    if (open && totalCount === 0) {
      onOpenChange(false);
    }
  }, [open, totalCount, onOpenChange]);
  if (totalCount === 0) return null;

  const hasErrors = audit.errorCount > 0;

  const describeIssue = (issue: CanvasAuditIssue): string => {
    if (issue.kind === 'script_to_anchor_edge') {
      const roleLabel =
        issue.targetRole === 'scene' ? canvasAudit.roleScene : canvasAudit.roleCharacter;
      return canvasAudit.issueScriptToAnchor(issue.sourceNodeLabel ?? issue.sourceNodeId ?? '', roleLabel);
    }
    if (issue.kind === 'aspect_ratio_mismatch') {
      return canvasAudit.issueAspectMismatch(issue.actualAspect ?? '', issue.expectedAspect ?? '');
    }
    return canvasAudit.issueMissingAnchor(issue.missingKind ?? 'anchor');
  };

  const handleLocate = (nodeId: string) => {
    selectNode(nodeId);
    requestFocusNode(nodeId);
    onOpenChange(false);
  };

  const handleDisconnect = (edgeId: string) => {
    deleteEdges([edgeId]);
    pushToast(canvasAudit.disconnectedToast, 'success');
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="plain"
            size="xs"
            className={cn(
              'otv-audit-trigger',
              hasErrors ? 'is-danger' : 'is-warning',
            )}
            icon={<RiAlertLine size={12} aria-hidden="true" />}
            aria-label={canvasAudit.triggerAria(totalCount)}
            data-testid="canvas-audit-trigger"
          >
            <span>{canvasAudit.triggerLabel(totalCount)}</span>
          </Button>
        }
      />
      <PopoverContent
        placement="top-end"
        arrow={false}
        sideOffset={8}
        initialFocus={false}
        container={container}
        positionerClassName="otv-od-positioner"
        className="otv-popover otv-audit-popover"
        data-testid="canvas-audit-popover"
      >
        <div className="otv-audit-head">
          <span className="otv-audit-title">{canvasAudit.panelTitle}</span>
          <div className="otv-audit-counts">
            {audit.errorCount > 0 && (
              <span className="otv-audit-count-pill is-danger">
                {canvasAudit.errorBadge(audit.errorCount)}
              </span>
            )}
            {audit.warningCount > 0 && (
              <span className="otv-audit-count-pill is-warning">
                {canvasAudit.warningBadge(audit.warningCount)}
              </span>
            )}
          </div>
        </div>

        <div className="otv-audit-list">
          {audit.issues.map((issue) => (
            <div
              key={issue.id}
              className={cn(
                'otv-audit-row',
                issue.severity === 'error' ? 'is-danger' : 'is-warning',
              )}
              data-testid={`canvas-audit-issue-${issue.kind}`}
            >
              <span className="otv-audit-row-icon" aria-hidden="true">
                <RiAlertLine size={13} />
              </span>
              <div className="otv-audit-row-body">
                <span className="otv-audit-row-node" title={issue.nodeLabel}>
                  {issue.nodeLabel}
                </span>
                <span className="otv-audit-row-msg">{describeIssue(issue)}</span>
              </div>
              <div className="otv-audit-row-actions">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label={canvasAudit.locateNode}
                  title={canvasAudit.locateNode}
                  data-testid={`canvas-audit-locate-${issue.nodeId}`}
                  icon={<RiCrosshair2Line size={13} aria-hidden="true" />}
                  onClick={() => handleLocate(issue.nodeId)}
                />
                {issue.kind === 'script_to_anchor_edge' && issue.edgeId && (
                  <Button
                    type="button"
                    variant="plain"
                    size="xs"
                    className="otv-audit-disconnect-btn"
                    data-testid={`canvas-audit-disconnect-${issue.edgeId}`}
                    icon={<RiLinkUnlink size={12} aria-hidden="true" />}
                    onClick={() => handleDisconnect(issue.edgeId!)}
                  >
                    <span>{canvasAudit.disconnect}</span>
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
};
