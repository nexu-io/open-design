import { isDesignScenario } from '../../../shared/design-project';
import type { LocalAgent } from '../../../shared/local-agents';
import { type SuperAgentArtifact, type SuperAgentDesignModuleId, type SuperAgentEngine, type SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { type StudioPromptStarter } from './studioPromptStarters';
import { findStarterBundledGame } from '../motion/game/starterBundledGames';
import { type SuperAgentCreationModeId } from './ModeResourceShowcase';
import { DEFAULT_MODE_COMPOSER_OPTIONS, designScenarioOptionsPatch, type ModeComposerOptions } from './ModeComposerControls';

const PRIMARY_PROJECT_ARTIFACT_KINDS = new Set<SuperAgentArtifact['kind']>([
  'game-project',
  'design-project',
  'motion-project',
]);

/**
 * Selects the primary deliverable for follow-up composer copy.
 * Prioritizes primary project deliverables over supporting generated media,
 * falling back to media/other deliverables when no primary project exists.
 */
export function selectPrimaryDeliverableArtifact(
  artifacts: readonly SuperAgentArtifact[],
): SuperAgentArtifact | undefined {
  for (let i = artifacts.length - 1; i >= 0; i -= 1) {
    if (PRIMARY_PROJECT_ARTIFACT_KINDS.has(artifacts[i].kind)) {
      return artifacts[i];
    }
  }
  for (let i = artifacts.length - 1; i >= 0; i -= 1) {
    const kind = artifacts[i].kind;
    if (kind !== 'workspace-file' && kind !== 'web' && kind !== 'model-catalog') {
      return artifacts[i];
    }
  }
  return undefined;
}

export function resolveCreationModeEntry(
  mode: SuperAgentCreationModeId | null,
  designModule?: SuperAgentDesignModuleId | null,
): { modeId: SuperAgentCreationModeId | null; optionsPatch?: Partial<ModeComposerOptions> } {
  if (mode === 'design') {
    if (designModule && isDesignScenario(designModule)) {
      return { modeId: 'design', optionsPatch: { ...designScenarioOptionsPatch(designModule), designSceneExplicit: true } };
    }
    if (designModule === 'image') {
      return { modeId: 'design', optionsPatch: { designFormat: 'image', imageScene: 'text-to-image', designSceneExplicit: true } };
    }
    return { modeId: 'design', optionsPatch: { designFormat: 'image', imageScene: 'text-to-image', designSceneExplicit: false } };
  }
  if (mode === 'website') {
    return { modeId: 'design', optionsPatch: { ...designScenarioOptionsPatch('prototype'), designSceneExplicit: true } };
  }
  if (mode === 'deck') {
    return { modeId: 'design', optionsPatch: { ...designScenarioOptionsPatch('deck'), designSceneExplicit: true } };
  }
  if (mode === 'document') {
    return { modeId: 'design', optionsPatch: { ...designScenarioOptionsPatch('document'), designSceneExplicit: true } };
  }
  if ((mode as string) === 'poster') {
    return { modeId: 'design', optionsPatch: { ...designScenarioOptionsPatch('poster'), designSceneExplicit: true } };
  }
  if (mode === 'image') {
    return { modeId: 'design', optionsPatch: { designFormat: 'image', imageScene: 'text-to-image', designSceneExplicit: true } };
  }
  if (mode === 'motion') {
    return { modeId: 'motion', optionsPatch: { motionEngine: DEFAULT_MODE_COMPOSER_OPTIONS.motionEngine } };
  }
  if (mode === 'media') {
    return { modeId: 'media', optionsPatch: { mediaSubMode: DEFAULT_MODE_COMPOSER_OPTIONS.mediaSubMode } };
  }
  if (mode === 'audio') {
    return {
      modeId: 'audio',
      optionsPatch: {
        audioType: DEFAULT_MODE_COMPOSER_OPTIONS.audioType,
        audioModelId: DEFAULT_MODE_COMPOSER_OPTIONS.audioModelId,
      },
    };
  }
  return { modeId: mode };
}

// A Design project starts from one template. Keep independent files and references in order.
export function keepLatestDesignTemplate(items: SuperAgentResourceAttachment[]) {
  const latest = items.findLastIndex(item => item.kind === 'design-template');
  if (latest <= 0) return items;
  return items.filter((item, index) => item.kind !== 'design-template' || index === latest);
}

export function gameStarterOptions(card: StudioPromptStarter) {
  if (!card.gameTemplateId) return null;
  const game = findStarterBundledGame(card.gameTemplateId);
  if (!game) return null;
  return {
    gameTemplate: { ...game, cover: card.coverUrl || game.cover },
    gameGenre: game.genre,
    gameOrientation: game.orientation ?? 'portrait',
  } satisfies Partial<ModeComposerOptions>;
}

/**
 * True when the selected Agent runtime/engine is ready enough to pre-scaffold a workspace project
 * before starting Turn 1. When an engine is offline, uninstalled, or known signed-out, skip
 * pre-scaffolding so Studio does not create zombie empty drafts or emit false game_create_result events.
 */
export function canPreScaffoldForEngine(input: {
  runtimeOnline: boolean;
  agents: readonly Pick<LocalAgent, 'id' | 'installed' | 'auth'>[];
  engine: SuperAgentEngine;
}): boolean {
  if (!input.runtimeOnline) return false;
  if (input.agents.length === 0) return true;
  const selected = input.agents.find(item => item.id === input.engine);
  if (!selected) return false;
  if (!selected.installed) return false;
  if (selected.auth === 'signed-out') return false;
  return true;
}
