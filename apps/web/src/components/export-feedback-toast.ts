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
//   - PDF copy must NOT claim a saved file — the export hands the user a
//     print/export window, so the toast says exactly that;
//   - a cancelled native save clears the toast silently (the caller
//     handles that by setting its toast state back to null).
//
// Failure presentation is intentionally NOT unified here: the ZIP paths
// in PreviewModal/ExamplesTab already surface failures with `alert()`
// and that behavior is codified in their tests; changing it is a
// separate follow-up.

import type { Dict } from '../i18n/types';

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
