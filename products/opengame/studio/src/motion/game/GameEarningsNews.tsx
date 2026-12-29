import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import type { GameCard } from '../../../../shared/game-contract';
import { useI18n } from '../../i18n/I18n';
import {
  earningsForGame,
  formatEarningAmount,
  sampleEarningsEnabled,
  type GameEarningItem,
} from './gameEarnings';
import { reportGameNewsShown, reportGameNewsSourceClick } from './gameTracking';
import { RiExternalLinkLine, RiSparklingLine } from 'open-design-ui/icons';

const relationLabels: Record<GameEarningItem['relation'], string> = {
  original: 'Original game',
  similar: 'Same gameplay',
  opengame: 'Made with OpenGame',
};
const sourceTypeLabels: Record<GameEarningItem['sourceType'], string> = {
  primary: 'Official source',
  reported: 'Media report',
  estimate: 'Third-party estimate',
};
const qualifierTemplates: Record<GameEarningItem['qualifier'], string> = {
  exact: '',
  about: 'About {amount}',
  over: 'Over {amount}',
  per_day: 'About {amount}/day',
  per_month: '{amount}/month',
  per_year: '{amount}/year',
};

// Survives the info card closing and reopening, so each game is counted once per page load.
const reportedNewsGames = new Set<string>();

export type GameEarningsNewsProps = {
  game: GameCard;
  /** Scroll the block into view on mount (deep link `?info=news`). */
  focusOnMount?: boolean;
  onRemix?: () => void;
};

/** "Who earned how much" news for one game, shown inside the game info card. */
export function GameEarningsNews({ game, focusOnMount = false, onRemix }: GameEarningsNewsProps) {
  const { t, locale } = useI18n();
  const rootRef = useRef<HTMLElement>(null);
  const [sample] = useState(() => sampleEarningsEnabled());
  const items = useMemo(() => earningsForGame(game, { sample }), [game, sample]);
  const lang = locale === 'zh-CN' ? 'zh-CN' : 'en';

  useEffect(() => {
    if (focusOnMount) rootRef.current?.scrollIntoView?.({ block: 'start' });
  }, [focusOnMount]);

  // One exposure per game per page load, once at least half of the block is visible.
  useEffect(() => {
    const node = rootRef.current;
    if (!node || reportedNewsGames.has(game.id)) return;
    const report = () => {
      if (reportedNewsGames.has(game.id)) return;
      reportedNewsGames.add(game.id);
      reportGameNewsShown(game, items.length, items.some(item => item.sample));
    };
    if (typeof IntersectionObserver === 'undefined') {
      report();
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= 0.5)) {
        report();
        observer.disconnect();
      }
    }, { threshold: 0.5 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [game, items]);

  return (
    <section ref={rootRef} className="om-gf-news" aria-label={t('Earnings news')} data-game-news>
      <div className="om-gf-news-head">
        <span className="om-gf-info-controls-label">{t('Earnings news')}</span>
        {items.length > 0 && <span className="om-gf-news-count">{items.length}</span>}
      </div>

      {items.length === 0 ? (
        <p className="om-gf-news-empty">{t('No verifiable earnings news for this game yet. Only reports with a public source are shown.')}</p>
      ) : (
        <ol className="om-gf-news-list">
          {items.map((item, index) => (
            <li key={item.id} className="om-gf-news-item" data-sample={item.sample || undefined}>
              <div className="om-gf-news-chips">
                {item.sample && <span className="om-gf-news-tag" data-tone="sample">{t('Sample data')}</span>}
                <span className="om-gf-news-tag">{t(relationLabels[item.relation])}</span>
                {!item.sample && (
                  <span className="om-gf-news-tag" data-tone={item.sourceType === 'estimate' ? 'estimate' : undefined}>
                    {t(sourceTypeLabels[item.sourceType])}
                  </span>
                )}
              </div>
              <p className="om-gf-news-headline">{item.headline[lang]}</p>
              <dl className="om-gf-news-meta">
                <div>
                  <dt>{t('Earned')}</dt>
                  <dd className="om-gf-news-amount">
                    {item.qualifier === 'exact' ? formatEarningAmount(item, locale) : t(qualifierTemplates[item.qualifier], { amount: formatEarningAmount(item, locale) })}
                  </dd>
                </div>
                <div>
                  <dt>{t('Who')}</dt>
                  <dd>{item.entity}</dd>
                </div>
                <div>
                  <dt>{t('Time period')}</dt>
                  <dd>{item.period[lang]}</dd>
                </div>
                <div>
                  <dt>{t('Platform')}</dt>
                  <dd>{item.platform}</dd>
                </div>
              </dl>
              <a
                className="om-gf-news-source"
                href={item.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => reportGameNewsSourceClick(game, item, index)}
              >
                <RiExternalLinkLine size={12} />
                <span>{t('Source · {name} · {date}', { name: item.sourceName, date: item.publishedAt })}</span>
              </a>
            </li>
          ))}
        </ol>
      )}

      {items.length > 0 && (
        <p className="om-gf-news-note">
          {t('Public reports about the original game or the same gameplay. Not OpenGame earnings and not a promise of income.')}
        </p>
      )}

      {onRemix && (
        <Button variant="plain" type="button" className="om-gf-news-remix" onClick={onRemix}>
          <RiSparklingLine size={14} />
          <span>{t('Remix this game')}</span>
        </Button>
      )}
    </section>
  );
}
