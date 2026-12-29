import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import RiArrowLeftLine from 'open-design-ui/icons/arrow-left-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import { Button } from 'open-design-ui/button';
import type { TemplatePreviewResponse } from '@shared/types';
import { api } from '@/api/client';
import { isCloudGuest, requestHostAuth } from '@/api/cloud';
import { LazyStyle } from '@/components/common/LazyStyle';
import { markCanvasPendingTemplateLayout } from '@/components/canvas/useTemplateAutoLayout';
import { TemplatePreviewCanvas } from '@/components/templates/TemplatePreviewCanvas';
import templatePreviewCss from '@/components/templates/template-preview.css?inline';
import { buildWorkspacePath } from '@/router/paths';
import { isCloudWorkspaceReadOnly, useAppStore } from '@/store/useAppStore';

export function TemplatePreviewPage() {
  const { templateId } = useParams<{ templateId: string }>();
  const navigate = useNavigate();
  const locale = useAppStore((s) => s.locale);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const createProjectFromTemplate = useAppStore((s) => s.createProjectFromTemplate);
  const createProject = useAppStore((s) => s.createProject);
  const pushToast = useAppStore((s) => s.pushToast);
  const zh = locale === 'zh-CN';

  const [preview, setPreview] = useState<TemplatePreviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forking, setForking] = useState(false);
  const [reloadSeq, setReloadSeq] = useState(0);

  useEffect(() => {
    if (!templateId) {
      setError(zh ? '缺少模板编号' : 'Missing template ID');
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    void api
      .getTemplatePreview(templateId, { locale, signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setPreview(res);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setPreview(null);
        setError(
          err instanceof Error && err.message
            ? err.message
            : zh
              ? '无法加载模板预览，请稍后重试'
              : 'Failed to load template preview',
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [locale, reloadSeq, templateId, zh]);

  const handleBack = useCallback(() => {
    if (window.history.length > 1) {
      void navigate(-1);
    } else {
      void navigate('/featured');
    }
  }, [navigate]);

  const canFork =
    (accountStatus?.workspaceRole ?? '').toLowerCase() !== 'viewer' &&
    !isCloudWorkspaceReadOnly(accountStatus);

  const handleFork = useCallback(async () => {
    if (!preview || forking || !canFork) return;
    if (isCloudGuest()) {
      requestHostAuth(
        preview.template.id ? `/featured?template=${encodeURIComponent(preview.template.id)}` : '/featured',
        'template_use',
      );
      return;
    }
    setForking(true);
    try {
      const tpl = preview.template;
      const isPromptOnlyRemix =
        tpl.workflowMode === 'agent-remix' &&
        preview.canvases.every((c) => c.nodes.length <= 1) &&
        Boolean(tpl.creationPrompt);
      const created = isPromptOnlyRemix
        ? await createProject({
            name: tpl.name,
            kind: tpl.kind ?? 'video',
            aspectRatio: tpl.aspectRatio,
            description: tpl.description,
            initialPrompt: tpl.creationPrompt,
            launchAgent: false,
          })
        : await createProjectFromTemplate(tpl.id, tpl.name);

      const canvasId =
        useAppStore.getState().activeCanvasId ?? created.activeCanvasId ?? created.canvases?.[0]?.id;
      if (!isPromptOnlyRemix) {
        markCanvasPendingTemplateLayout(created.id, canvasId);
      }
      void navigate(buildWorkspacePath(created.id, 'canvas', canvasId), {
        state: { remixedTemplateId: tpl.id },
      });
      pushToast(
        zh ? `已复制「${tpl.name}」到你的工作区，现在可自由编辑` : `Copied "${tpl.name}" to your workspace`,
        'success',
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : zh ? '复制项目失败，请重试' : 'Failed to copy project',
        'error',
      );
    } finally {
      setForking(false);
    }
  }, [canFork, createProject, createProjectFromTemplate, forking, navigate, preview, pushToast, zh]);

  if (loading) {
    return (
      <div className="otv-tpl-preview-shell" data-testid="template-preview-loading">
        <LazyStyle id="template-preview-styles" css={templatePreviewCss} />
        <div className="otv-tpl-preview-state">
          <span>{zh ? '正在加载只读画布预览（不会创建项目）…' : 'Loading read-only template canvas…'}</span>
        </div>
      </div>
    );
  }

  if (error || !preview) {
    return (
      <div className="otv-tpl-preview-shell" data-testid="template-preview-error">
        <LazyStyle id="template-preview-styles" css={templatePreviewCss} />
        <div className="otv-tpl-preview-state">
          <p>{error || (zh ? '未找到该模板' : 'Template not found')}</p>
          <div className="otv-tpl-preview-state-actions">
            <Button type="button" variant="secondary" size="sm" onClick={handleBack}>
              <RiArrowLeftLine size={14} aria-hidden="true" />
              {zh ? '返回模板库' : 'Back to Templates'}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setReloadSeq((n) => n + 1)}
            >
              <RiRefreshLine size={14} aria-hidden="true" />
              {zh ? '重试' : 'Retry'}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const totalPreviewNodes = preview.canvases.reduce((sum, c) => sum + c.nodes.length, 0);
  if (preview.hasCanvas === false || totalPreviewNodes === 0) {
    return (
      <div className="otv-tpl-preview-shell" data-testid="template-preview-empty">
        <LazyStyle id="template-preview-styles" css={templatePreviewCss} />
        <div className="otv-tpl-preview-state">
          <p>
            {zh
              ? `「${preview.template.name}」暂未包含可预览的画布工作流，可直接返回模板库或一键做同款。`
              : `"${preview.template.name}" does not include a previewable canvas graph yet. Return to Templates or remix it directly.`}
          </p>
          <div className="otv-tpl-preview-state-actions">
            <Button type="button" variant="secondary" size="sm" onClick={handleBack}>
              <RiArrowLeftLine size={14} aria-hidden="true" />
              {zh ? '返回模板库' : 'Back to Templates'}
            </Button>
            {canFork && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={forking}
                disabled={forking}
                onClick={() => void handleFork()}
              >
                {zh ? '一键做同款' : 'Remix Template'}
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <TemplatePreviewCanvas
      preview={preview}
      forking={forking}
      canFork={canFork}
      onBack={handleBack}
      onFork={() => void handleFork()}
    />
  );
}

export default TemplatePreviewPage;
