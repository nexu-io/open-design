import { Button } from 'open-design-ui/button';
import { useI18n } from '../../i18n/I18n';
import type { GameSearchFallbackKind } from './gameSearch';
import './gameSearchRecovery.css';
import { RiSparklingLine } from 'open-design-ui/icons';

export function GameSearchRecovery({
  fallbackKind,
  query,
  topics,
  showAllCategories = false,
  onCreateWithAi,
  onShowAllCategories,
  onClear,
  onPickTopic,
}: {
  fallbackKind: GameSearchFallbackKind;
  query: string;
  topics: readonly string[];
  showAllCategories?: boolean;
  onCreateWithAi: () => void;
  onShowAllCategories?: () => void;
  onClear: () => void;
  onPickTopic: (topic: string) => void;
}) {
  const { t } = useI18n();
  const trimmed = query.trim();

  return (
    <div className="om-game-search-fallback">
      <p className="om-game-search-fallback-text">
        {fallbackKind === 'cross-category'
          ? t('Found matching games in all categories for "{query}"', { query: trimmed })
          : fallbackKind === 'similar'
            ? t('No exact match for "{query}". Try similar games below or build it with AI.', { query: trimmed })
            : t('No exact match for "{query}". Try these popular games or build it with AI.', { query: trimmed })}
      </p>
      <div className="om-game-search-fallback-actions">
        <Button
          variant="primary"
          size="xs"
          type="button"
          onClick={onCreateWithAi}
        >
          <RiSparklingLine size={14} />
          <span>{t('Create "{query}" with AI', { query: trimmed })}</span>
        </Button>
        {showAllCategories && onShowAllCategories && (
          <Button
            variant="plain"
            type="button"
            className="om-game-search-tonal-btn"
            onClick={onShowAllCategories}
          >
            {t('Show all categories')}
          </Button>
        )}
        <Button
          variant="ghost"
          size="xs"
          type="button"
          onClick={onClear}
        >
          {t('Clear')}
        </Button>
      </div>
      <div className="om-game-search-topics">
        <span className="om-eyebrow">{t('Try popular topics')}</span>
        <div className="om-game-search-topic-list">
          {topics.map(topic => (
            <Button
              key={topic}
              variant="plain"
              type="button"
              className="om-game-search-topic-chip"
              onClick={() => onPickTopic(topic)}
            >
              {topic}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
