import { Button } from 'open-design-ui/button';
import { gameGenres, type GameGenre } from '../../../shared/game-contract';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract';
import { useI18n } from '../i18n/I18n';
import { genreLabels } from '../motion/game/gameCatalogRuntime';
import { trackV2ElementClicked } from '../motion/trackingV2';
import { useV2RouteContext } from '../router/V2RouteContext';

/**
 * Minimal architectural line-and-accent glyphs for Game Studio.
 * Matches Design Studio & Motion Studio's 24x24 / 1.6px optical stroke language:
 * monochrome at rest, highlighting a single balanced focal element via `--scene-icon-accent` when selected.
 */
function GameGenreArtwork({ genre }: { genre: GameGenre }) {
  const accent = 'var(--scene-icon-accent, currentColor)';
  return (
    <svg
      width="100%"
      height="100%"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {genre === 'shooter' && (
        <>
          <circle cx="12" cy="12" r="7.2" />
          <path d="M12 2.6v3.1M12 18.3v3.1M2.6 12h3.1M18.3 12h3.1" opacity="0.72" />
          <circle cx="12" cy="12" r="2.2" fill={accent} stroke="none" />
        </>
      )}
      {genre === 'platformer' && (
        <>
          <path d="M3.2 18.6h6.4M13.6 14.2h7.2" />
          <path d="M6.6 14.8c1.1-4 4.3-5.8 7.6-4.2" opacity="0.72" />
          <rect x="14.2" y="4.8" width="4.8" height="4.8" rx="1.3" fill={accent} stroke="none" />
        </>
      )}
      {genre === 'story' && (
        <>
          <path d="M12 6.8c-2.2-1.5-5.1-1.9-8-.9v11.9c2.9-1 5.8-.6 8 .9 2.2-1.5 5.1-1.9 8-.9V5.9c-2.9-1-5.8-.6-8 .9Z" />
          <line x1="12" y1="6.8" x2="12" y2="18.7" opacity="0.72" />
          <path d="M15.4 5.5v5.6l1.7-1.4 1.7 1.4V5.5Z" fill={accent} stroke="none" />
        </>
      )}
      {genre === 'casual' && (
        <>
          <rect x="4" y="4.2" width="6.4" height="6.4" rx="1.8" />
          <rect x="4" y="13.4" width="6.4" height="6.4" rx="1.8" opacity="0.72" />
          <rect x="13.4" y="13.4" width="6.4" height="6.4" rx="1.8" />
          <rect
            x="13.9"
            y="4.1"
            width="5.8"
            height="5.8"
            rx="1.6"
            transform="rotate(14 16.8 7)"
            fill={accent}
            stroke="none"
          />
        </>
      )}
      {genre === 'racing' && (
        <>
          <path d="M4.6 16.8a8.2 8.2 0 1 1 14.8 0" />
          <line x1="6.8" y1="19.2" x2="17.2" y2="19.2" opacity="0.72" />
          <path d="M12 14.6 16.5 9.2" stroke={accent} />
          <circle cx="12" cy="14.6" r="1.9" fill={accent} stroke="none" />
        </>
      )}
      {genre === 'horror' && (
        <>
          <path d="M5.6 19.4V11a6.4 6.4 0 0 1 12.8 0v8.4l-2.1-1.6-2.2 1.6-2.1-1.6-2.1 1.6-2.2-1.6-2.1 1.6Z" />
          <circle cx="9.7" cy="11.2" r="1.3" fill={accent} stroke="none" />
          <circle cx="14.3" cy="11.2" r="1.3" fill={accent} stroke="none" />
        </>
      )}
      {genre === 'strategy' && (
        <>
          <path d="M6.4 19.6h11.2M7.8 19.6l.9-8.6h6.6l.9 8.6M7 11h10V6.2h-2.3v2.1h-1.6V6.2h-2.2v2.1H9.3V6.2H7V11Z" />
          <path d="M10.2 19.6v-3.5a1.8 1.8 0 0 1 3.6 0v3.5Z" fill={accent} stroke="none" />
        </>
      )}
    </svg>
  );
}

export function GameGenreDeck({
  selectedGenre,
  onSelectGenre,
  showSweep = false,
}: {
  selectedGenre: GameGenre | null;
  onSelectGenre: (genre: GameGenre) => void;
  showSweep?: boolean;
}) {
  const { t } = useI18n();
  const routeCtx = useV2RouteContext();

  return (
    <div
      className="om-sa-game-genre-strip om-sa-game-deck"
      data-sweep={showSweep || undefined}
      role="group"
      aria-label={t('Genre')}
    >
      {gameGenres.map((id, index) => {
        const selected = selectedGenre === id;
        const label = t(genreLabels[id]);
        return (
          <Button
            key={id}
            variant="plain"
            type="button"
            className="om-sa-game-genre-card"
            data-genre={id}
            title={label}
            aria-pressed={selected}
            data-active={selected || undefined}
            onClick={() => {
              if (!routeCtx.suppressed) {
                trackV2ElementClicked(
                  {
                    page: routeCtx.page,
                    ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                    area: 'game_studio',
                    element: selected ? 'game_genre_clear' : 'game_genre_select',
                    option_value: sanitizeSnakeEnum(id) ?? 'other',
                    position: index + 1,
                  },
                  { studio: 'game', workType: 'game' },
                );
              }
              onSelectGenre(id);
            }}
          >
            <span className="om-sa-game-genre-art" aria-hidden="true">
              <GameGenreArtwork genre={id} />
            </span>
            <span className="om-sa-game-genre-name">{label}</span>
          </Button>
        );
      })}
    </div>
  );
}
