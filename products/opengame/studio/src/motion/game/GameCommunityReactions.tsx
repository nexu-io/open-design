import { Button } from 'open-design-ui/button';
import { useEffect, useRef, useState } from 'react';
import {
  COMMUNITY_REACTIONS,
  communityReactionBase,
  formatCommunityCount,
  readCommunityReactions,
  writeCommunityReactions,
  type CommunityFeedItem,
  type CommunityReactionId,
} from './gameCommunityFeedData';
import { canChangeCommunityMarks, communityServerReactions, saveReaction, useCommunityServer } from './gameCommunityServer';
import { useV2RouteContext } from '../../router/V2RouteContext';
import { reportCommunityReaction } from './gameTracking';
import { RiAddLine } from 'open-design-ui/icons';

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/**
 * Emoji reactions on a post. Counts start from a seeded share of the Like count (see `communityReactionBase`) plus
 * the reactions recorded on this Studio server; until the server answers, only this reader's own adds one.
 *
 * `compact` (feed cards) shows the top three emoji stacked with one total; a click opens the full set;
 * the post detail shows the full row.
 */
export function GameCommunityReactions({ item, t, locale = 'en', signedIn, onRequireSignIn, compact = false }: {
  item: CommunityFeedItem; t: Translate; locale?: string;
  signedIn?: boolean; onRequireSignIn?: () => void; compact?: boolean;
}) {
  const base = communityReactionBase(item);
  const [mine, setMine] = useState<CommunityReactionId[]>(() => readCommunityReactions()[item.id] ?? []);
  const [pickerOpen, setPickerOpen] = useState(false);
  // The reaction just added by this reader, replayed as a short pop (count bumps the key so a repeat plays again).
  const [burst, setBurst] = useState<{ id: CommunityReactionId; count: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const server = useCommunityServer();
  const routeCtx = useV2RouteContext({ page: 'explore', scene: 'community', studio: 'none', workType: 'none' });
  // The server may bring back reactions made on another device or roll back a rejected write.
  useEffect(() => {
    const stored = readCommunityReactions()[item.id] ?? [];
    setMine(current => (current.length === stored.length && current.every((id, index) => id === stored[index]) ? current : stored));
  }, [server.version, item.id]);
  const serverCounts = communityServerReactions(item.id);

  useEffect(() => {
    if (!pickerOpen) return;
    const close = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setPickerOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setPickerOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, [pickerOpen]);

  const count = (id: CommunityReactionId) => (base[id] ?? 0) + (serverCounts ? serverCounts[id] ?? 0 : mine.includes(id) ? 1 : 0);
  const react = (id: CommunityReactionId) => {
    if (signedIn === false || !canChangeCommunityMarks()) { onRequireSignIn?.(); return; }
    const stored = readCommunityReactions();
    const current = new Set(stored[item.id] ?? []);
    const on = !current.has(id);
    if (on) current.add(id); else current.delete(id);
    writeCommunityReactions({ ...stored, [item.id]: [...current] });
    setMine([...current]);
    if (on) setBurst(previous => ({ id, count: (previous?.count ?? 0) + 1 }));
    void saveReaction(item.id, id, on);
    reportCommunityReaction(item, id, on, routeCtx);
  };

  const reactionButton = (reaction: typeof COMMUNITY_REACTIONS[number], onPick?: () => void) => (
    <Button
      key={reaction.id}
      variant="plain"
      type="button"
      className="om-game-community-reaction"
      aria-pressed={mine.includes(reaction.id)}
      aria-label={t(reaction.label)}
      title={t(reaction.label)}
      data-reaction={reaction.id}
      onClick={() => { react(reaction.id); onPick?.(); }}
    >
      <span key={burst?.id === reaction.id ? burst.count : 0} className={burst?.id === reaction.id ? 'om-game-community-pop' : undefined} aria-hidden="true">{reaction.emoji}</span>
      {count(reaction.id) > 0 && <span className="om-game-community-reaction-count">{formatCommunityCount(count(reaction.id), locale)}</span>}
    </Button>
  );

  if (!compact) {
    return (
      <div className="om-game-community-reactions" role="group" aria-label={t('React')}>
        {COMMUNITY_REACTIONS.map(reaction => reactionButton(reaction))}
      </div>
    );
  }

  // Cards: the three most-used emoji stacked together with one total beside them; a click opens all six.
  const top = COMMUNITY_REACTIONS.filter(reaction => count(reaction.id) > 0).sort((a, b) => count(b.id) - count(a.id)).slice(0, 3);
  const total = COMMUNITY_REACTIONS.reduce((sum, reaction) => sum + count(reaction.id), 0);
  return (
    <div ref={rootRef} className="om-game-community-reactions" data-compact role="group" aria-label={t('React')}>
      <Button
        variant="plain"
        type="button"
        className="om-game-community-reaction om-game-community-reaction-summary"
        aria-label={t('Add a reaction')}
        title={t('Add a reaction')}
        aria-expanded={pickerOpen}
        aria-haspopup="true"
        aria-pressed={mine.length > 0}
        data-reaction-add
        onClick={() => setPickerOpen(open => !open)}
      >
        <span key={burst?.count ?? 0} className={burst ? 'om-game-community-reaction-stack om-game-community-pop' : 'om-game-community-reaction-stack'} aria-hidden="true">
          {top.length > 0 ? top.map(reaction => <span key={reaction.id}>{reaction.emoji}</span>) : <span>🙂</span>}
        </span>
        {total > 0 ? <span className="om-game-community-reaction-count" data-reaction-total>{formatCommunityCount(total, locale)}</span> : <RiAddLine size={11} />}
      </Button>
      {pickerOpen && (
        <div className="om-game-community-reaction-picker" role="group" aria-label={t('Add a reaction')} data-reaction-picker>
          {COMMUNITY_REACTIONS.map(reaction => reactionButton(reaction, () => setPickerOpen(false)))}
        </div>
      )}
    </div>
  );
}
