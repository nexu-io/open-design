import { useState } from 'react';
import type { HtmlCommunityItem } from '../../../../shared/html-community';
import { useI18n } from '../../i18n/I18n';
import { htmlCommunityClient } from './htmlCommunityClient';

export function useAuthorPreview(item: HtmlCommunityItem | null) {
  const { t } = useI18n();
  const [failure, setFailure] = useState<{ id: string; blocked: boolean } | null>(null);
  const privateWork = item?.visibility === 'private' && item.deploymentMode === 'cloud' && item.id.startsWith('sub-');

  async function open() {
    if (!item || !privateWork) return;
    setFailure(null);
    // Reserve the tab during the click. Never put a signed URL in markup or clipboard state.
    const tab = window.open('about:blank', '_blank');
    if (!tab) {
      setFailure({ id: item.id, blocked: true });
      return;
    }
    try {
      tab.opener = null;
      const { url } = await htmlCommunityClient.createAuthorPreview(item.id);
      tab.location.replace(url);
    } catch {
      tab.close();
      setFailure({ id: item.id, blocked: false });
    }
  }

  return {
    open: privateWork ? open : null,
    error: privateWork && failure?.id === item.id
      ? failure.blocked ? t('Allow pop-ups and try again.') : t('Private preview unavailable.')
      : null,
  };
}
