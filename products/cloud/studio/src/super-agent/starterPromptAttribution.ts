import { gameGenres, type GameGenre } from '../../../shared/game-contract';
import type { DesignScenarioId } from '../../../shared/design-project';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract';
import { DESIGN_DECK_ITEMS, type DesignDeckModuleId } from './DesignModuleDeck';
import { HOME_PLACEHOLDER_IDS } from './studioPromptStarters';

export interface StarterPromptTabAttributionInput {
  isHomeComposer: boolean;
  showDesignLandingTabs: boolean;
  showGameLandingTabs: boolean;
  defaultMotionPrompt: boolean;
  hasMotionTab: boolean;
  motionTabIndex: number;
  starterPlaceholderIndex: number;
  placeholderCount: number;
  studioId: string;
  designFormat?: string;
  designScenario: DesignScenarioId;
  gameGenre?: GameGenre | null;
}

export function resolveStarterPromptTabAttribution(
  input: StarterPromptTabAttributionInput,
): { optionValue: string; position: number } {
  const safePlaceholderIdx = input.hasMotionTab
    ? Math.max(0, input.motionTabIndex)
    : (input.placeholderCount > 0 && input.starterPlaceholderIndex >= 0
      ? input.starterPlaceholderIndex % input.placeholderCount
      : 0);

  if (input.isHomeComposer) {
    return {
      optionValue: HOME_PLACEHOLDER_IDS[safePlaceholderIdx] ?? `home_placeholder_${safePlaceholderIdx + 1}`,
      position: safePlaceholderIdx + 1,
    };
  }

  if (input.showDesignLandingTabs) {
    const moduleId: DesignDeckModuleId = input.designFormat === 'image' ? 'image' : input.designScenario;
    const moduleIdx = DESIGN_DECK_ITEMS.findIndex(item => item.id === moduleId);
    return {
      optionValue: `design_${sanitizeSnakeEnum(moduleId) ?? 'other'}`,
      position: moduleIdx >= 0 ? moduleIdx + 1 : 1,
    };
  }

  if (input.showGameLandingTabs && input.gameGenre) {
    const genreIdx = gameGenres.indexOf(input.gameGenre);
    return {
      optionValue: `game_${sanitizeSnakeEnum(input.gameGenre) ?? 'other'}`,
      position: genreIdx >= 0 ? genreIdx + 1 : 1,
    };
  }

  const studioKey = sanitizeSnakeEnum(input.studioId) ?? 'agent';
  return {
    optionValue: `${input.defaultMotionPrompt ? 'motion_default' : studioKey}_${safePlaceholderIdx + 1}`,
    position: safePlaceholderIdx + 1,
  };
}
