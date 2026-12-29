import { RiDownload2Line, RiFilePdfLine, RiFilePptLine, RiGlobalLine, RiImageLine, RiPrinterLine } from 'open-design-ui/icons';
import { useI18n } from '../../i18n';
import type { CloudExportFormat, CloudExportItem } from '../FileViewer';
import { CloudToolbarMenu, useCloudToolbar, type CloudToolbarMenuProps } from './CloudToolbarButton';

export interface CloudExportMenuProps extends Omit<CloudToolbarMenuProps, 'children'> {
  items: CloudExportItem[];
  pending: boolean;
  onExport: (format: CloudExportFormat) => void;
}

const exportIcons = {
  html: RiGlobalLine,
  zip: RiDownload2Line,
  png: RiImageLine,
  jpg: RiImageLine,
  pdf: RiFilePdfLine,
  'print-pdf': RiPrinterLine,
  pptx: RiFilePptLine,
};

export function CloudExportMenu({ trigger, label, items, pending, onOpenChange, onExport }: CloudExportMenuProps) {
  const { locale } = useI18n();
  const controls = useCloudToolbar();
  if (!controls) return null;
  const { MenuItem, Tooltip } = controls;
  const isZh = locale === 'zh-CN' || locale === 'zh-TW';
  return (
    <CloudToolbarMenu label={label} trigger={trigger} onOpenChange={onOpenChange}>
      {items.map(({ format, enabled, disabledReason }) => {
        const Icon = exportIcons[format];
        const text = format === 'print-pdf'
          ? (isZh ? '打印 / 矢量 PDF' : 'Print / Vector PDF')
          : `${label} ${format.toUpperCase()}`;
        const hint = disabledReason === 'deck-only'
          ? (isZh ? '仅演示文稿 (PPT) 支持导出 PPTX' : 'Available for slide decks only')
          : disabledReason === 'html-only'
            ? (isZh ? '仅 HTML / Markdown 页面支持导出此格式' : 'Available for HTML and Markdown files only')
            : format === 'print-pdf'
              ? (isZh ? '文字可选中，支持外链字体与复杂样式' : 'Selectable text, external fonts & full CSS')
              : undefined;
        const item = (
          <MenuItem key={format} icon={<Icon size={14} />} data-testid={`cloud-export-${format}`}
            disabled={!enabled || pending} className={hint ? 'data-[disabled]:pointer-events-auto' : undefined}
            onClick={() => onExport(format)}>
            {text}
          </MenuItem>
        );
        return hint ? <Tooltip key={format} label={hint} side="left" wrap>{item}</Tooltip> : item;
      })}
    </CloudToolbarMenu>
  );
}
