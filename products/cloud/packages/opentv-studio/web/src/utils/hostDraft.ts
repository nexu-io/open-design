import { useEffect } from 'react';
import type { TvStudioDraftMessage } from '../../../../../packages/opentv-contracts';
import { isStudioEmbed } from './studioEmbed';

/** Tell the Studio shell whether this page holds unsent content, so signing out can ask first. */
export function useHostDraft(source: TvStudioDraftMessage['source'], unsent: boolean, unsentAfterUnmount = false) {
  useEffect(() => reportHostDraft(source, unsent), [source, unsent]);
  useEffect(() => () => reportHostDraft(source, unsentAfterUnmount), [source, unsentAfterUnmount]);
}

function reportHostDraft(source: TvStudioDraftMessage['source'], unsent: boolean) {
  if (!isStudioEmbed() || window.self === window.top) return;
  const message: TvStudioDraftMessage = { type: 'opentv:draft', source, unsent };
  window.parent.postMessage(message, window.location.origin);
}
