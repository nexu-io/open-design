import { useEffect, useRef } from 'react';
import type { TvStudioDraftMessage } from '../../../../../packages/opentv-contracts';
import { isStudioEmbed } from './studioEmbed';

/** Tell the Studio shell whether this page holds unsent content, so signing out can ask first. */
export function useHostDraft(source: TvStudioDraftMessage['source'], unsent: boolean, unsentAfterUnmount = false) {
  useEffect(() => reportHostDraft(source, unsent), [source, unsent]);
  // Read on unmount only. As a dependency, a change would report the old value while the page is still open.
  const afterUnmount = useRef(unsentAfterUnmount);
  afterUnmount.current = unsentAfterUnmount;
  useEffect(() => () => reportHostDraft(source, afterUnmount.current), [source]);
}

function reportHostDraft(source: TvStudioDraftMessage['source'], unsent: boolean) {
  if (!isStudioEmbed() || window.self === window.top) return;
  const message: TvStudioDraftMessage = { type: 'opentv:draft', source, unsent };
  window.parent.postMessage(message, window.location.origin);
}
