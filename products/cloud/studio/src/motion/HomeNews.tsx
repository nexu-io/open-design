import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n/I18n';
import { exploreCommunityCards, communityCover } from './game/gameCommunityExplore';
import { clearCommunityEntryTarget, requestCommunityPost } from './game/gameCommunityFeedData';
import { loadCommunityServer, useCommunityServer } from './game/gameCommunityServer';
import { useCommunityText } from './game/gameCommunityText';
import { send, slugField } from './reporting';
import './homeLanding.css';

/** Community news at the end of the home page; each item opens its post. */
export function NewsColumn({ onOpen, onViewAll }: { onOpen: () => void; onViewAll: () => void }) {
  const { t, locale } = useI18n();
  const text = useCommunityText(locale);
  const server = useCommunityServer();
  const sectionRef = useRef<HTMLElement | null>(null);
  const [nearView, setNearView] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (nearView) return;
    const node = sectionRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setNearView(true);
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setNearView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [nearView]);
  useEffect(() => {
    if (!nearView) return;
    void loadCommunityServer();
  }, [nearView]);
  const cards = useMemo(() => exploreCommunityCards(undefined, 60, 6), [server.version]);
  return (
    <section ref={sectionRef} className="om-home-card om-home-news" aria-labelledby="om-home-news-title">
      <header><h2 id="om-home-news-title">{t('News')}</h2>
        <Button variant="plain" type="button" className="om-home-link" onClick={() => { clearCommunityEntryTarget(); onViewAll(); }}>{t('View all')}</Button>
      </header>
      <ol>
        {cards.map(({ item, rank }) => (
          <li key={item.id}>
            <Button variant="plain" type="button" className="om-home-news-item" onClick={() => {
              send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'open_post', position: rank, ...slugField('news_item_id', item.id), news_type: item.type, news_source_type: item.sourceType });
              requestCommunityPost(item.id);
              onOpen();
            }}>
              {communityCover(item) && <img src={communityCover(item)!} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />}
              <span><strong>{text.title(item)}</strong><small className="om-muted">{text.sourceName(item)}</small></span>
            </Button>
          </li>
        ))}
      </ol>
    </section>
  );
}
