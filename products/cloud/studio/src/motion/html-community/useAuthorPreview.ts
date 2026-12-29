import type { HtmlCommunityItem } from '../../../../shared/html-community';
import { useToast } from '../../hooks/useToast';
import { useI18n } from '../../i18n/I18n';
import { htmlCommunityClient } from './htmlCommunityClient';

/** An uploaded private work has no public address. A submitted link has no uploaded files and keeps its own. */
export function isPrivateUpload(item: HtmlCommunityItem | null) {
  return item?.visibility === 'private' && item.deploymentMode === 'cloud' && item.id.startsWith('sub-')
    && Boolean(item.snapshotRevision && item.entryPath && item.preflight?.fileCount);
}

export function useAuthorPreview(item: HtmlCommunityItem | null) {
  const { t } = useI18n();
  const { toasts, dismissToast, showToast } = useToast();
  const privateWork = isPrivateUpload(item);

  async function open() {
    if (!item || !privateWork) return;
    // Reserve the tab during the click. Never put the preview URL in markup or clipboard state.
    const tab = window.open('about:blank', '_blank');
    if (!tab) {
      showToast(t('Allow pop-ups and try again.'), 'error', 'feedback');
      return;
    }
    try {
      tab.opener = null;
      const { url } = await htmlCommunityClient.createAuthorPreview(item.id);
      tab.location.replace(url);
    } catch {
      tab.close();
      showToast(t('Private preview unavailable.'), 'error', 'feedback');
    }
  }

  return { open: privateWork ? open : null, feedback: { toasts, dismissToast } };
}
