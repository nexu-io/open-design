import {
  RiDownload2Line,
  RiFilePdfLine,
  RiFilePptLine,
  RiGlobalLine,
  RiImageLine,
  RiPrinterLine,
} from 'open-design-ui/icons';
import type { CloudBrowserExportOptions } from '../../../packages/opendesign-studio/src/runtime/cloud-export';
import type { CloudExportFormat, CloudExportItem } from '../../../packages/opendesign-studio/src/runtime/cloud-export-menu';

export type CloudDesignPrintExportOptions = Pick<
  CloudBrowserExportOptions,
  'client' | 'projectId' | 'filePath' | 'fallbackTitle' | 'versionId'
> & {
  targetWindow?: Window | null;
};

export const CLOUD_DESIGN_EXPORT_ICONS: Record<CloudExportFormat, typeof RiGlobalLine> = {
  html: RiGlobalLine,
  zip: RiDownload2Line,
  png: RiImageLine,
  jpg: RiImageLine,
  pdf: RiFilePdfLine,
  'print-pdf': RiPrinterLine,
  pptx: RiFilePptLine,
};

export const CLOUD_DESIGN_EXPORT_LABELS: Record<CloudExportFormat, string> = {
  html: 'Export HTML',
  zip: 'Export ZIP',
  png: 'Export PNG',
  jpg: 'Export JPG',
  pdf: 'Export PDF',
  'print-pdf': 'Print / Vector PDF',
  pptx: 'Export PPTX',
};

export function cloudDesignExportItemHint(item: CloudExportItem): string | undefined {
  if (item.disabledReason === 'deck-only') return 'Available for slide decks only';
  if (item.disabledReason === 'html-only') return 'Available for HTML and Markdown files only';
  if (item.format === 'print-pdf') return 'Selectable text, external fonts & full CSS';
  return undefined;
}

export async function detectCloudDesignDeckHtml(html: string): Promise<boolean> {
  const { sourceLooksLikeExportableDeck } = await import(
    '../../../packages/opendesign-studio/src/runtime/speaker-notes'
  );
  return sourceLooksLikeExportableDeck(html);
}

export async function runCloudDesignBrowserExport(
  format: 'png' | 'jpg' | 'pdf' | 'pptx',
  opts: CloudBrowserExportOptions,
): Promise<string> {
  const { runCloudBrowserExport } = await import(
    '../../../packages/opendesign-studio/src/runtime/cloud-export-image'
  );
  return runCloudBrowserExport(format, opts);
}

export async function exportCloudDesignAsPrintPdf(
  opts: CloudDesignPrintExportOptions,
): Promise<{ ok: true } | { ok: false; reason: 'popup-blocked' }> {
  const { exportProjectAsPrintPdf } = await import(
    '../../../packages/opendesign-studio/src/runtime/cloud-export'
  );
  return exportProjectAsPrintPdf(opts);
}
