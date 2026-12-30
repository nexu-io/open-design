import type { Translate } from '../i18n/manifest';
import { isWorkflowAppAuthError, ScriptImportError, WorkflowAppHttpError } from './workflowAppsClient';

export function scriptImportErrorMessage(error: unknown, file: string, t: Translate): string {
  if (error instanceof ScriptImportError) {
    switch (error.code) {
      case 'too_large':
        return t('File "{file}" exceeds the 8 MB limit.', { file });
      case 'expanded_too_large':
        return t('The uncompressed content of "{file}" exceeds 32 MB.', { file });
      case 'legacy_doc':
        return t('Save "{file}" as a DOCX or TXT file before importing it.', { file });
      case 'empty':
        return t('No readable script text found in "{file}".', { file });
      case 'unsupported_compression':
        return t('This browser cannot decompress "{file}". Please import a TXT file instead.', { file });
      case 'invalid_docx':
        return t('Could not parse DOCX "{file}". Check that the file is valid and try again.', { file });
    }
  }
  // File reads and native decompression can also reject with browser-specific diagnostics.
  return t('Could not read "{file}". Check the file and try again.', { file });
}

export function workflowRequestErrorMessage(error: unknown, t: Translate): string {
  if (isWorkflowAppAuthError(error)) return t('Your session has expired. Sign in again to continue.');
  if (error instanceof WorkflowAppHttpError) {
    if (error.status === 403) return t('You do not have permission to perform this action.');
    if (error.code === 'VERSION_CONFLICT' || error.status === 409) {
      return t('The run has changed. Refresh the queue to see its current status.');
    }
    if (error.status === 404) return t('The requested workflow or run was not found.');
    if (error.reason === 'image_reference_limit') return t('Remove references or choose an image model that supports them.');
    if (error.reason === 'review_image_model' || error.reason === 'scene_image_model') return t('Select an available image model.');
    if (error.reason === 'scene_aspect_ratio') return t('Choose an image model supporting the requested aspect ratio.');
    if (error.code === 'INVALID_ARGUMENT') return t('Check your input and try again.');
    if (error.code === 'QUOTA_EXCEEDED') return t('The workspace quota has been reached.');
  }
  // The standard error toast localizes recognized causes and logs unknown diagnostics.
  return error instanceof Error ? error.message : String(error);
}
