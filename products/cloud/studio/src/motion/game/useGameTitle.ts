import type { GameCard } from '../../../../shared/game-contract';
import { useI18n } from '../../i18n/I18n';
import { genreLabels, settingLabels, styleLabels } from './gameCatalogRuntime';

/** Localized display title for a game card (shared by Game Studio and Assets library). */
export function useGameTitle() {
  const { t, locale } = useI18n();
  return (game: GameCard) => game.i18n?.[locale]?.title ? game.i18n[locale]!.title!
    : game.source === 'mine' && /^Make an original game in the spirit of "([^"]+)"/.test(game.title) ? t('Remix', undefined, 'game') + ' · ' + /"([^"]+)"/.exec(game.title)![1]
    : game.source === 'mine' && /\b(style|setting)\b|with multiplayer/.test(game.title)
    ? [game.setting && t(settingLabels[game.setting]), game.style && t(styleLabels[game.style]), t(genreLabels[game.genre]), game.multiplayer && t('Multiplayer')].filter(Boolean).join(' · ')
    : game.title;
}
