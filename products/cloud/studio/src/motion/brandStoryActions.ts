import type { GalleryTemplate } from '../../../shared/catalog';
import type { IntegrationInfo } from '../../../shared/integration';
import { templatePrompt } from '../../../shared/integration-template';
import { withTemplateAttribution } from '../../../shared/template-prompts';
import type { Locale, useI18n } from '../i18n/I18n';
import { copyTextWithMethod } from '../utils/clipboard';
import { templateSubmissionPrompt } from './templateContribution';
import * as tracking from './templateLibraryTracking';
import type { ActionView } from './templateLibraryTracking';

type Notify = (message: string, kind: 'info' | 'error') => unknown;

export async function copyBrandInstruction(template: GalleryTemplate, submit: boolean, locale: Locale, t: ReturnType<typeof useI18n>['t'],
  notify: Notify, loadIntegration: () => Promise<IntegrationInfo>, view?: ActionView): Promise<string | null> {
  const attemptId = tracking.newTrackingId();
  tracking.reportUseClicked(template, submit ? 'recreate_submit' : 'recreate', view, attemptId);
  let text: string;
  try {
    const connection = await loadIntegration();
    const instruction = templatePrompt(connection, 'codex', template, locale);
    text = withTemplateAttribution(submit ? templateSubmissionPrompt(instruction) : instruction, template.id, attemptId, 'editor', locale);
  } catch {
    notify(t('Could not load the instruction.'), 'error');
    tracking.reportCopyResult(template, 'failed', attemptId, submit, view); return null;
  }
  let copyTimeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const method = await Promise.race([
      copyTextWithMethod(text),
      new Promise<never>((_, reject) => { copyTimeout = setTimeout(() => reject(new Error('Clipboard permission timed out')), 8000); }),
    ]);
    if (!method) throw new Error('Clipboard copy failed');
    notify(t(submit ? 'Contribution instruction copied. Paste into your Agent to prepare a reusable template and contribution PR.' : 'Copied. Paste into your Agent, add your materials and requirements, then send.'), 'info');
    tracking.reportCopyResult(template, 'clipboard_written', attemptId, submit, view, method); return null;
  } catch {
    notify(t('Copy failed. Select the instruction below to copy manually, or try again.'), 'error');
    tracking.reportCopyResult(template, 'manual_fallback_shown', attemptId, submit, view); return text;
  } finally { clearTimeout(copyTimeout); }
}

export async function downloadMotionGuide(template: GalleryTemplate, notify: Notify, view?: ActionView) {
  if (!template?.motionDocumentUrl) return;
  const attemptId = tracking.newTrackingId();
  tracking.reportDownloadClicked(template, 'download_guide', attemptId, view);
  let errorCode = 'FETCH_ERROR';
  try {
    const response = await fetch(template.motionDocumentUrl, { credentials: 'omit' });
    if (!response.ok) { errorCode = `HTTP_${response.status}`; throw new Error(`Download HTTP ${response.status}`); }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a'); link.href = url; link.download = 'motion.md'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    tracking.reportDownloadResult(template, attemptId, 'browser_save_requested', undefined, view);
  } catch { notify('Download failed. Please try again.', 'error'); tracking.reportDownloadResult(template, attemptId, 'fetch_failed', errorCode, view); }
}
