// Shared success/preparing toast states for export actions that live
// outside FileViewer (the PreviewModal and ExamplesTab share menus, the
// Markdown viewer's download menu). Issue #1236: those exports completed
// with no feedback at all, while FileViewer's own share menu already had
// the loading → success/failure toast flow (see fireShareExport). This
// module gives the other surfaces the same states and the same copy
// rules the maintainers set on the issue:
//
//   - an async export (ZIP, PDF) first shows a preparing/loading toast;
//   - once a download actually triggers, the toast names the file:
//     "Download started: <filename>" (or "Saved: <filename>" when the
//     desktop host acknowledged a native save);
//   - PDF copy must match what the exporter actually did (see
//     `exportPdfOutcomeToast`): most browser exports download the PDF
//     directly and only the last-resort fallback opens a print/export
//     window — neither may be announced as the other;
//   - a cancelled native save clears the toast silently (the caller
//     handles that by setting its toast state back to null).
//
// Failure presentation is intentionally NOT unified here: the ZIP paths
// in PreviewModal/ExamplesTab already surface failures with `alert()`
// and that behavior is codified in their tests; changing it is a
// separate follow-up.

import type { Dict } from '../i18n/types';
import type { PdfExportOutcome } from '../runtime/exports';

type ExportFeedbackTranslate = (
  key: keyof Dict,
  vars?: Record<string, string | number>,
) => string;

export interface ExportFeedbackToastState {
  message: string;
  details?: string | null;
  tone: 'success' | 'error' | 'loading';
}

/** Preparing state shown while an async export is still being built. */
export function exportPreparingToast(t: ExportFeedbackTranslate): ExportFeedbackToastState {
  return { message: t('fileViewer.exportingProgress'), tone: 'loading' };
}

/** The browser download for `filename` has been triggered. */
export function exportDownloadStartedToast(
  t: ExportFeedbackTranslate,
  filename: string,
): ExportFeedbackToastState {
  return { message: t('fileViewer.exportDownloadStarted', { filename }), tone: 'success' };
}

/** The desktop host acknowledged a native save of `filename`. */
export function exportSavedToast(
  t: ExportFeedbackTranslate,
  filename: string,
): ExportFeedbackToastState {
  return { message: t('fileViewer.exportSaved', { filename }), tone: 'success' };
}

/**
 * PDF export finished by opening the print/export window. The copy must
 * not claim the PDF was saved — nothing is on disk until the user saves
 * it from that window.
 */
export function exportPdfOpenedToast(t: ExportFeedbackTranslate): ExportFeedbackToastState {
  return {
    message: t('fileViewer.exportPdfOpened'),
    details: t('fileViewer.exportPdfOpenedDetails'),
    tone: 'success',
  };
}

/**
 * Feedback for a finished `exportAsPdf()` call. The exporter can end in four
 * different ways, and each one has to be announced as what it is: the normal
 * browser export downloads the PDF, the desktop host saves it through its own
 * dialog, the last-resort fallback opens a print/export window, and a failure
 * produced nothing at all.
 *
 * The desktop ending returns `null` (clear the toast): the native Save dialog
 * is the user's feedback, and the `od:print-pdf` bridge resolves the same way
 * whether the user saved or cancelled, under whatever name they typed, so any
 * "Saved: <file>" line could be false.
 */
export function exportPdfOutcomeToast(
  t: ExportFeedbackTranslate,
  outcome: PdfExportOutcome,
  filename: string,
): ExportFeedbackToastState | null {
  if (outcome === 'download') return exportDownloadStartedToast(t, filename);
  if (outcome === 'desktop') return null;
  if (outcome === 'print-window') return exportPdfOpenedToast(t);
  return {
    message: t('fileViewer.exportFailedTitle'),
    details: t('fileViewer.exportFailedDescription'),
    tone: 'error',
  };
}
