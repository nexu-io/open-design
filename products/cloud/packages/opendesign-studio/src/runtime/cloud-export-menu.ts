import type { DesignProjectCapabilities } from '../providers/design-cloud-client';

export type CloudExportFormat = 'html' | 'zip' | 'png' | 'jpg' | 'pdf' | 'print-pdf' | 'pptx';

export interface CloudExportItem {
  format: CloudExportFormat;
  visible: boolean;
  enabled: boolean;
  disabledReason?: 'deck-only' | 'html-only' | 'forbidden';
}

export function cloudExportMenuItems(
  capabilities: Pick<DesignProjectCapabilities, 'canExport'>,
  opts: { isHtml?: boolean; isMarkdown?: boolean; isDeck?: boolean } = {},
): CloudExportItem[] {
  const canExport = capabilities.canExport;
  const isHtml = opts.isHtml ?? true;
  const isMarkdown = opts.isMarkdown ?? false;
  const isDeck = opts.isDeck ?? false;
  const canRenderVisual = isHtml || isMarkdown;
  return [
    { format: 'html', visible: true, enabled: canExport, disabledReason: canExport ? undefined : 'forbidden' },
    { format: 'zip', visible: true, enabled: canExport, disabledReason: canExport ? undefined : 'forbidden' },
    {
      format: 'png',
      visible: true,
      enabled: canExport && canRenderVisual,
      disabledReason: !canExport ? 'forbidden' : !canRenderVisual ? 'html-only' : undefined,
    },
    {
      format: 'jpg',
      visible: true,
      enabled: canExport && canRenderVisual,
      disabledReason: !canExport ? 'forbidden' : !canRenderVisual ? 'html-only' : undefined,
    },
    {
      format: 'pdf',
      visible: true,
      enabled: canExport && canRenderVisual,
      disabledReason: !canExport ? 'forbidden' : !canRenderVisual ? 'html-only' : undefined,
    },
    {
      format: 'print-pdf',
      visible: canRenderVisual,
      enabled: canExport && canRenderVisual,
      disabledReason: !canExport ? 'forbidden' : !canRenderVisual ? 'html-only' : undefined,
    },
    {
      format: 'pptx',
      visible: true,
      enabled: canExport && isHtml && isDeck,
      disabledReason: !canExport ? 'forbidden' : !(isHtml && isDeck) ? 'deck-only' : undefined,
    },
  ];
}
