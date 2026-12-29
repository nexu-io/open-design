import type { HtmlCommunityItem } from '../../../../shared/html-community';
import { useToast } from '../../hooks/useToast';
import { useI18n } from '../../i18n/I18n';
import { htmlCommunityClient } from './htmlCommunityClient';

export function useAuthorPreview(item: HtmlCommunityItem | null) {
  const { t } = useI18n();
  const { toasts, dismissToast, showToast } = useToast();
  // A submitted link has no uploaded files. It keeps its own address.
  const uploaded = Boolean(item?.snapshotRevision && item.entryPath && item.preflight?.fileCount);
  const privateWork = uploaded && item?.visibility === 'private' && item.deploymentMode === 'cloud' && item.id.startsWith('sub-');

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
