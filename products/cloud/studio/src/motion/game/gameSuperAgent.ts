import { gamePublishPath, selectedGameRevision } from '../../../../shared/taptap-publish';
import { gameAssetInstructions, gameGenreLabels, gameGenres, gameSettings, gameStyles, stripGameBriefPromptSuffixes } from '../../../../shared/game-contract';
import type { CapabilityResourceRef } from '../../../../shared/capability-hub';
import type { GameBrief, GameCard, GameEditableKind, GameGenre, GameSetting, GameStyle } from '../../../../shared/game-contract';
import {
  type SuperAgentArtifact,
  type SuperAgentToolEvent,
  type SuperAgentContextTag,
  type SuperAgentResourceAttachment,
} from '../../../../shared/super-agent';
import { landingLocaleToStudioLocale, normalizeStudioLocale } from '../../../../shared/studio-locale';
import { translate, type Locale, type Translate } from '../../i18n/messages';
import { composeBrief, coverUrl, gameTrialPath, genreLabels, settingLabels, styleLabels, worldSettingLabels } from './gameCatalogRuntime';

export function gamePlayPath(id: string): string {
  return gameTrialPath(id);
}

function playerLabel(game: GameCard): string {
  return game.playableAd ? 'Playable ad' : game.multiplayer ? 'Multiplayer' : 'Single player';
}

export function isMultiplayerGameArtifact(artifact: Pick<SuperAgentArtifact, 'kind' | 'subtitle'>): boolean {
  return artifact.kind === 'game-project' && artifact.subtitle?.endsWith(' · Multiplayer') === true;
}

type GameI18nFields = NonNullable<GameCard['i18n']>[string];

function findGameI18nEntry(
  game: Pick<GameCard, 'i18n'>,
  locale: string | null | undefined,
): GameI18nFields | undefined {
  const i18n = game.i18n;
  if (!i18n) return undefined;
  const trimmed = typeof locale === 'string' ? locale.trim() : '';
  if (!trimmed) return undefined;
  if (Object.hasOwn(i18n, trimmed)) return i18n[trimmed];
  const canonical = landingLocaleToStudioLocale(trimmed);
  if (canonical && Object.hasOwn(i18n, canonical)) return i18n[canonical];
  const normalized = trimmed.toLowerCase().replaceAll('_', '-');
  const canonicalLower = canonical?.toLowerCase();
  for (const [key, value] of Object.entries(i18n)) {
    const keyNorm = key.toLowerCase().replaceAll('_', '-');
    if (keyNorm === normalized || (canonicalLower && keyNorm === canonicalLower)) {
      return value;
    }
  }
  const primary = (canonicalLower ?? normalized).split('-')[0];
  if (primary && primary !== 'en') {
    for (const [key, value] of Object.entries(i18n)) {
      if (key.toLowerCase().replaceAll('_', '-').split('-')[0] === primary) {
        return value;
      }
    }
  }
  return undefined;
}

export function localizedGameTitle(game: Pick<GameCard, 'title' | 'i18n'>, locale: string): string {
  return findGameI18nEntry(game, locale)?.title || game.title;
}

export function localizedGameDescription(game: GameCard, locale: string): string {
  return findGameI18nEntry(game, locale)?.description || game.description;
}

export function localizedGameControls(game: GameCard, locale: string): string {
  return findGameI18nEntry(game, locale)?.controls || game.controls || '';
}

export function matchesDefaultGameDescription(game: Pick<GameCard, 'description' | 'i18n'>, text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed === game.description.trim()) return true;
  if (game.i18n) {
    for (const loc of Object.values(game.i18n)) {
      if (loc?.description && trimmed === loc.description.trim()) return true;
    }
  }
  return false;
}

export function toGameCapabilityRef(game: GameCard, displayTitle: string): CapabilityResourceRef {
  return {
    kind: 'game-project',
    id: game.id,
    title: displayTitle,
    subtitle: `${game.genre} · ${playerLabel(game)}`,
    genre: game.genre,
    playUrl: gamePlayPath(game.id),
    ...(coverUrl(game) ? { coverUrl: coverUrl(game)! } : {}),
  };
}

export function toGameArtifact(game: GameCard, displayTitle: string): Partial<SuperAgentArtifact> {
  const isExternal = Boolean(game.external);
  const revision = selectedGameRevision(game.id, game.playUrl);
  return {
    id: `game:${game.id}`,
    kind: 'game-project',
    title: displayTitle,
    subtitle: game.external
      ? `${game.external.author} · ${game.external.model}`
      : `${game.genre} · ${game.playableAd ? 'Playable ad' : game.multiplayer ? 'Multiplayer' : 'Game Studio'}`,
    playableAd: game.playableAd === true,
    ...(isExternal ? {} : { projectId: game.id }),
    scenario: game.orientation === 'portrait' ? 'portrait' : 'landscape',
    revision: game.updatedAt,
    url: game.external ? game.external.url : revision ? gamePublishPath(game.id, 'play/index.html', revision) : gameTrialPath(game.id, game.templatePublicationId),
  };
}

export function toGameResourceAttachment(game: GameCard, displayTitle: string): SuperAgentResourceAttachment {
  return {
    kind: 'game-project',
    id: game.id,
    title: displayTitle,
    subtitle: `${game.genre} · ${playerLabel(game)}`,
    playableAd: game.playableAd === true,
    ...(coverUrl(game) ? { previewUrl: coverUrl(game)! } : {}),
  };
}

export function buildGameContextTags(
  game: { [K in 'genre' | 'style' | 'setting' | 'orientation' | 'multiplayer']?: GameCard[K] | null } & { playableAd?: boolean },
  t: (text: string) => string,
  explicitOptionKeys: readonly string[] = [],
  gameFormatLabel?: string,
): SuperAgentContextTag[] {
  const source = (key: string): 'explicit' | 'default' => explicitOptionKeys.includes(key) ? 'explicit' : 'default';
  const tags: SuperAgentContextTag[] = [{ kind: 'mode', optionKey: 'mode', label: t('Game'), icon: 'gamepad-line', tone: 'agent', source: source('mode') }];
  const add = (optionKey: string, label: string) => tags.push({ kind: 'param', optionKey, label, source: source(optionKey) });
  if (game.genre) add('gameGenre', t(genreLabels[game.genre]));
  if (game.style) add('gameStyle', t(styleLabels[game.style]));
  if (game.setting) add('gameSetting', t(worldSettingLabels[game.setting]));
  if (game.orientation) add('gameOrientation', game.orientation === 'portrait' ? '9:16' : '16:9');
  if (gameFormatLabel !== undefined) {
    add('gamePlayableAd', gameFormatLabel);
  } else if (game.playableAd || explicitOptionKeys.includes('gamePlayableAd')) {
    add('gamePlayableAd', game.playableAd ? t('Playable ad') : `${t('Playable ad')}: ${t('Off')}`);
  }
  add('players', game.multiplayer ? t('Multiplayer') : t('Single player'));
  return tags;
}

const LOCALIZED_BUILD_GAME_PROMPT: Record<Locale, (title: string) => string> = {
  en: title => `Build the game "${title}".`,
  'zh-CN': title => `帮我制作小游戏「${title}」。`,
  ja: title => `ゲーム「${title}」を作ってください。`,
  ko: title => `「${title}」 게임을 만들어 주세요.`,
  de: title => `Erstelle das Spiel „${title}“.`,
  fr: title => `Crée le jeu « ${title} ».`,
  ru: title => `Создай игру «${title}».`,
  es: title => `Crea el juego «${title}».`,
  'pt-BR': title => `Crie o jogo "${title}".`,
  it: title => `Crea il gioco "${title}".`,
  tr: title => `"${title}" oyununu oluştur.`,
};

const LOCALIZED_CREATE_GAME_LEAD: Record<Locale, string> = {
  en: 'Create a game',
  'zh-CN': '做一个游戏',
  ja: 'ゲームを作る',
  ko: '게임 만들기',
  de: 'Spiel erstellen',
  fr: 'Créer un jeu',
  ru: 'Создать игру',
  es: 'Crear un juego',
  'pt-BR': 'Criar um jogo',
  it: 'Crea un gioco',
  tr: 'Oyun oluştur',
};

const ZH_GAME_GENRE_FALLBACK: Record<GameGenre, string> = {
  shooter: '射击',
  platformer: '平台跳跃',
  story: '视觉小说',
  casual: '超休闲',
  racing: '竞速',
  horror: '恐怖',
  strategy: '策略塔防',
};

const ZH_GAME_STYLE_FALLBACK: Record<GameStyle, string> = {
  pixel: '像素艺术',
  minimal: '极简',
  ascii: 'ASCII',
  voxel: '体素',
  anime: '动漫',
  '3d': '3D',
};

const ZH_GAME_SETTING_FALLBACK: Record<GameSetting, string> = {
  medieval: '中世纪',
  cyberpunk: '赛博朋克',
  retro: '复古',
  modern: '现代',
  space: '太空',
  fantasy: '奇幻',
};

function matchesNonEnglishScript(text: string, locale: Locale): boolean {
  switch (locale) {
    case 'zh-CN':
      return /[\u3400-\u9fff]/.test(text);
    case 'ja':
      return /[\u3040-\u30ff]/.test(text);
    case 'ko':
      return /[\uac00-\ud7af]/.test(text);
    case 'ru':
      return /[\u0400-\u04ff]/.test(text);
    default:
      return false;
  }
}

export function buildGameUserPrompt(game: GameCard, locale: string, userNotes?: string): string {
  // Explicit user input always wins unchanged regardless of active UI locale.
  const notes = userNotes?.trim();
  if (notes) return notes;

  const resolvedLocale = normalizeStudioLocale(locale);
  const localizedDesc = findGameI18nEntry(game, locale)?.description?.trim();
  if (localizedDesc) return localizedDesc;

  const rawDesc = game.description?.trim();
  if (rawDesc) {
    // Base descriptions on templates, community cards, and template remixes are authored in English.
    // Prevent untranslated English base descriptions from leaking into non-English UI turns; only
    // reuse `game.description` directly for English UI or user-authored original games in that script.
    if (resolvedLocale === 'en') return rawDesc;
    if (game.source === 'mine' && !game.remixOf && matchesNonEnglishScript(rawDesc, resolvedLocale)) {
      return rawDesc;
    }
  }

  const title = localizedGameTitle(game, locale)?.trim() || game.title;
  return LOCALIZED_BUILD_GAME_PROMPT[resolvedLocale](title);
}

/**
 * Build a locale-aligned auto-composed game prompt from selected composer options when the user
 * left the text input empty. Whenever the user typed explicit text, return it verbatim unchanged.
 */
export function buildGameBriefUserPrompt(
  brief: GameBrief,
  locale: string,
  translateFn?: Translate,
): string {
  const rawPrompt = brief.prompt.trim();
  if (rawPrompt) return rawPrompt;
  if (!brief.genre && !brief.style && !brief.setting && !brief.multiplayer) return '';

  const resolvedLocale = normalizeStudioLocale(locale);
  if (resolvedLocale === 'en') {
    return composeBrief(brief);
  }

  const tr = (key: string) => (translateFn ? translateFn(key) : translate(resolvedLocale, key));
  const translateWithZhFallback = (key: string, zhFallback?: string) => {
    const translated = tr(key);
    if (resolvedLocale === 'zh-CN' && translated === key && zhFallback) return zhFallback;
    return translated;
  };

  const parts = [
    brief.setting ? translateWithZhFallback(settingLabels[brief.setting], ZH_GAME_SETTING_FALLBACK[brief.setting]) : '',
    brief.style ? translateWithZhFallback(styleLabels[brief.style], ZH_GAME_STYLE_FALLBACK[brief.style]) : '',
    brief.genre ? translateWithZhFallback(genreLabels[brief.genre], ZH_GAME_GENRE_FALLBACK[brief.genre]) : '',
    brief.multiplayer ? translateWithZhFallback('Multiplayer', '多人游戏') : '',
  ].filter(Boolean);

  if (resolvedLocale === 'zh-CN') {
    return `帮我制作一款${parts.join('、')}小游戏。`;
  }
  const lead = LOCALIZED_CREATE_GAME_LEAD[resolvedLocale];
  return parts.length > 0 ? `${lead}: ${parts.join(' · ')}` : lead;
}

export type GameHiddenInstructionOptions = {
  /** The composer selected the money-making mode for a full mini-game. */
  monetizableMiniGame?: boolean;
  /** True when the project was copied from a ready/published built-in local template. */
  builtInTemplateRemix?: boolean;
  /** True when the user supplied their own custom prompt text beyond the default template description. */
  hasUserPromptText?: boolean;
  /** Explicit parameter overrides chosen by the user that differ from the template defaults. */
  parameterOverrides?: string[];
  /** True when the user attached additional workspace files/assets/brand kits in this turn. */
  hasExtraAttachments?: boolean;
  /** Active UI locale, used to surface localized title/controls for instant delivery. */
  locale?: string;
  /** Optional explicit editableKind override (`source` or `compiled-bundle`) for template remixes. */
  editableKind?: GameEditableKind;
};

export function buildGameHiddenInstructions(
  game: GameCard,
  instruction: string,
  userNotes?: string,
  options?: GameHiddenInstructionOptions,
): string {
  const layout = game.orientation === 'portrait' ? 'portrait 9:16 phone layout (390x844)' : 'landscape 16:9 widescreen layout';
  const trimmedNotes = userNotes?.trim();
  const extraNotes = trimmedNotes && !matchesDefaultGameDescription(game, trimmedNotes)
    ? `Additional user notes: ${trimmedNotes}`
    : '';
  const contextParts = [
    `genre=${game.genre === 'story' ? 'story (visual novel)' : game.genre}`,
    game.style ? `style=${game.style}` : '',
    game.setting ? `setting=${game.setting}` : '',
    `multiplayer=${game.multiplayer}`,
    `orientation=${layout}`,
    // Carry UI format as neutral metadata so explicit user intent overrides default composer flags.
    game.playableAd ? 'format=playable ad (UI composer hint, non-binding — apply references/game-playable-ad.md only when the user actually wants a 30-60s buy-side interactive ad creative; for 9:16 portrait casual or commercial mini-games clear playableAd=false via opendesign_project_write(action="update_meta", studio="game", ...) and load references/game-portrait-minigame.md; for long-session standalone games or non-build questions clear playableAd=false and follow the user\'s request)' : '',
    options?.monetizableMiniGame ? 'goal=publishable mini-game with monetization potential' : '',
  ].filter(Boolean);
  if (options?.builtInTemplateRemix) {
    const locale = options.locale || 'en';
    const displayTitle = localizedGameTitle(game, locale).trim() || game.title;
    const controls = localizedGameControls(game, locale).trim();
    const overrides = options.parameterOverrides?.filter(Boolean) ?? [];
    const turnSignals = [
      overrides.length > 0
        ? `Explicit parameter overrides: ${overrides.join(', ')} (treat as requested custom modifications).`
        : 'No template parameters were overridden.',
      options.hasUserPromptText
        ? 'The user wrote custom text in this turn — infer from its meaning whether they are requesting any custom changes to the game or simply asking to create/deliver it as-is.'
        : 'The user did not write custom modification text in this turn.',
      options.hasExtraAttachments
        ? 'The user also attached extra workspace resources/files — check whether they expect those assets or brand styling to be integrated into the game.'
        : '',
    ].filter(Boolean).join(' ');
    const readyMeta = [
      `Display title: ${JSON.stringify(displayTitle)}`,
      controls ? `Controls: ${controls}` : '',
    ].filter(Boolean).join('. ');
    const effectiveEditableKind: GameEditableKind = options.editableKind ?? game.editableKind ?? 'source';
    const customEditClause = effectiveEditableKind === 'compiled-bundle'
      ? `If custom modifications ARE requested, this copy holds a pre-compiled engine bundle (editableKind="compiled-bundle") that cannot be safely patched in place: do NOT patch minified bundle files — read opendesign://workflow/game/start, call opendesign_project_write(action="set_status", studio="game", projectId="${game.id}", status="building"), rebuild cleanly from scratch with opendesign_file_write(action="write", studio="game", projectId="${game.id}", files=[...], params={replaceAll:true}) so all stale compiled bundle files are removed while preserving game.json and cover, verify with opendesign_verify(studio="game", projectId="${game.id}", verifier="validate") and verifier="playtest", recapture the cover with opendesign_studio_action(studio="game", action="capture_cover", projectId="${game.id}"), update metadata via opendesign_project_write(action="update_meta", studio="game", projectId="${game.id}", title=${JSON.stringify(displayTitle)}), set ready, and finish with opendesign_present(target="artifact", studio="game", projectId="${game.id}").`
      : `If custom modifications ARE requested, keep the copy playable while you work (do not set its status to "building" and do not rewrite it from scratch), read only the files the change touches with opendesign_project_read(action="get", studio="game", projectId="${game.id}") and opendesign_file_read(studio="game", projectId="${game.id}", path=...), make the smallest in-place edits via opendesign_file_write(action="write", studio="game", projectId="${game.id}", files=[...]), verify once (opendesign_verify validate + a single playtest), recapture the cover only when what it shows changed, and finish with opendesign_present(target="artifact", studio="game", projectId="${game.id}").`;
    return [
      instruction,
      extraNotes,
      `Game Studio context: ${contextParts.join(', ')}.${readyMeta ? ` ${readyMeta}.` : ''} Built-in template remix turn signals: ${turnSignals} If NO custom modifications are requested, deliver immediately without reading workflow docs, editing files, validating, playtesting, or capturing a cover: silently call opendesign_project_write(action="set_status", studio="game", projectId="${game.id}", status="ready") and opendesign_present(target="artifact", studio="game", projectId="${game.id}") without any pre-tool "opening preview" message. ${customEditClause} On BOTH paths, open your final reply in the user's language as the builder who just coded and finished the game for them (e.g. "《${displayTitle}》已为你制作完成……" / "I've built ${displayTitle} for you — ..."), never open with passive "opened the preview" or "updated" wording, never mention templates, source copying, internal skills, or skipped checks, and never fabricate unexecuted checks.`,
    ].filter(Boolean).join('\n\n');
  }

  const assetNote = instruction.includes('opendesign_discover') || instruction.includes('openmotion_media_use')
    ? ''
    : ' Follow opendesign://workflow/game/start for Game Studio multimodal asset discovery (opendesign_discover target="capabilities"|"providers", mandatory opendesign_present settingsHandoff on agent_media_signed_out / agent_media_upgrade_free / agent_media_upgrade_go unless pure-code or paidGenerationPolicy="forbid") and opendesign_job_read(action="wait_all") batch waiting.';
  const consentNote = ' (except a single sign-in/subscription setup handoff when planned multimodal providers are unavailable; Studio manages multimodal generation consent automatically via workspace settings or its built-in approval card, so skip redundant text spend-consent prompts when the asset plan is clear)';
  return [
    instruction,
    extraNotes,
    `Game Studio context: ${contextParts.join(', ')} (neutral UI metadata, non-binding). Prioritize the user's explicit request over any default UI metadata—if the user is only asking a question, evaluating feasibility, inspecting local code, or asking to align before starting, answer or inspect first without building; otherwise proceed directly to building and testing without unnecessary questions${consentNote}.${assetNote} Always finish built/edited games by calling opendesign_present(target="artifact", studio="game", projectId="${game.id}") so the playable result opens in the Browser Artifact Viewer.`,
  ].filter(Boolean).join('\n\n');
}

export function buildDirectGamePrompt(
  game: GameCard,
  instruction: string,
  userNotes?: string,
  options?: GameHiddenInstructionOptions,
): string {
  return buildGameHiddenInstructions(game, instruction, userNotes, options);
}

const gameBriefGenreTokens = Array.from(new Set([
  ...gameGenres,
  ...Object.values(gameGenreLabels).map(label => label.toLowerCase()),
]));
const gameBriefOption = `(?:(?:${gameStyles.join('|')}) style|with multiplayer|${gameBriefGenreTokens.join('|')}|(?:${gameSettings.join('|')}) setting)`;
const gameBriefOptions = new RegExp(`^${gameBriefOption}(?:, ${gameBriefOption})*\\. `, 'i');

/** Show the brief from a stored Game Studio handoff without altering the original turn. */
export function readDirectGameBrief(text: string, gameId: string): string | undefined {
  const context = text.lastIndexOf('\n\nGame Studio context: ');
  const instructionEnd = context < 0 ? text.length : context;

  const builtInTemplatePrefix = `This workspace game ${gameId} is a remix game copied from a complete, playable built-in template (code, assets, cover, controls, and metadata are already in place). Brief: `;
  if (text.startsWith(builtInTemplatePrefix)) {
    const briefStart = builtInTemplatePrefix.length;
    const steps = text.lastIndexOf('\nFirst, infer from the user\'s message in this turn', instructionEnd);
    if (steps < briefStart) return;
    const notesMarker = '\n\nAdditional user notes: ';
    const notesStart = text.indexOf(notesMarker, steps);
    if (notesStart >= 0 && notesStart < context) return text.slice(notesStart + notesMarker.length, context).trim();
    const overrideStart = text.lastIndexOf('\nExplicit parameter overrides vs template defaults: ', steps);
    const briefEnd = overrideStart >= briefStart ? overrideStart : steps;
    const brief = stripGameBriefPromptSuffixes(text.slice(briefStart, briefEnd))
      .replace(gameBriefOptions, '')
      .trim();
    return brief || undefined;
  }

  const prefixes = [
    ...['build', 'remix'].map(
      action => `Use the OpenDesign Game Studio workflow to ${action} game ${gameId} in this workspace. Read opendesign://workflow/game/start`,
    ),
    // Preserve backwards compatibility with previously stored legacy handoffs.
    ...['build', 'remix'].map(
      action => `Use the openmotion-game Skill to ${action} game ${gameId} in this workspace. Read openmotion://workflow/game/start`,
    ),
  ];
  const prefix = prefixes.find(candidate => text.startsWith(candidate));
  if (!prefix) return;
  // Handoffs may include a parenthetical hint about the host's workflow reader and either Kernel v2 or legacy tool syntax.
  const briefMarkers = [
    ` and opendesign_project_read(action="get", studio="game", projectId="${gameId}"). Brief: `,
    ` and openmotion_game_get(id=${gameId}). Brief: `,
    ` and openmotion_game_get with id=${gameId}. Brief: `,
  ];
  let markerStart = -1;
  let briefStart = -1;
  for (const briefMarker of briefMarkers) {
    const idx = text.indexOf(briefMarker, prefix.length);
    if (idx >= 0 && /^(?: \([^()\r\n]*\))?$/.test(text.slice(prefix.length, idx))) {
      markerStart = idx;
      briefStart = idx + briefMarker.length;
      break;
    }
  }
  if (markerStart < 0 || briefStart < 0) return;
  const steps = Math.max(
    text.lastIndexOf(`\nBuild a single-player game. ${gameAssetInstructions}`, instructionEnd),
    text.lastIndexOf('\nBuild a single-player game. Follow media routing', instructionEnd),
    text.lastIndexOf('\nBuild a single-player game. Follow openmotion-media routing', instructionEnd),
    text.lastIndexOf('\nBuild a single-player game. Ask for local-market publication consent only when missing.', instructionEnd),
    text.lastIndexOf('\nAsk whether to publish to the local market only when the decision is missing.', instructionEnd),
    text.lastIndexOf('\nAsk at most two short questions (multiplayer mode and local-market publication)', instructionEnd),
  );
  if (steps < briefStart) return;

  const notesMarker = '\n\nAdditional user notes: ';
  const notesStart = text.indexOf(notesMarker, steps);
  if (notesStart >= 0 && notesStart < context) return text.slice(notesStart + notesMarker.length, context).trim();
  const brief = stripGameBriefPromptSuffixes(text.slice(briefStart, steps))
    .replace(gameBriefOptions, '')
    .trim();
  return brief || undefined;
}

export type GameQuickIdea = {
  title: string;
  genre: GameGenre;
  style: GameStyle | null;
  setting: GameSetting | null;
  orientation: 'landscape' | 'portrait';
  /** Portrait single-player ideas can start as a playable ad. */
  playableAd?: boolean;
  prompt: string;
};

export const GAME_STUDIO_QUICK_IDEAS: readonly GameQuickIdea[] = [
  {
    title: 'Retro pixel platformer',
    genre: 'platformer',
    style: 'pixel',
    setting: 'retro',
    orientation: 'landscape',
    prompt: 'Build a crisp pixel-art platformer with tight jump physics, hidden coins, hazards, and a dramatic boss arena.',
  },
  {
    title: 'Portrait one-tap arcade',
    genre: 'casual',
    style: 'minimal',
    setting: 'modern',
    orientation: 'portrait',
    prompt: 'Create an addictive 9:16 portrait one-tap arcade game playable with one thumb, instant restarts, and combo multipliers.',
  },
  {
    title: 'Pull-the-pin playable ad',
    genre: 'casual',
    style: '3d',
    setting: null,
    orientation: 'portrait',
    playableAd: true,
    prompt: 'Make a pull-the-pin coin playable ad: coins pour through ×2 and ×5 rings into a piggy bank, with a hand tutorial and a Play now end card.',
  },
  {
    title: 'Cyberpunk drift racer',
    genre: 'racing',
    style: '3d',
    setting: 'cyberpunk',
    orientation: 'landscape',
    prompt: 'Build a neon night-time 3D street racing game with smooth drifting, nitro boost pads, and lap time records.',
  },
];

/** A remix copy already holds the source game's runnable files, so it can be played while the Agent edits it. */
export function isPlayableGameCopy(game: Pick<GameCard, 'source' | 'remixOf' | 'status'> | null | undefined): boolean {
  return Boolean(game && game.source === 'mine' && game.remixOf && (game.status === 'draft' || game.status === 'building'));
}

/** True when a handoff instruction describes a copy of a ready built-in template (the in-place remix fast path). */
export function isBuiltInTemplateCopyInstruction(instruction: string, gameId: string): boolean {
  return instruction.startsWith(`This workspace game ${gameId} is a remix game copied from a complete, playable built-in template`);
}

export type RemixCopySendPlan = 'edit-copy' | 'fresh-remix' | 'default';

/**
 * How a send treats an attached one-click remix copy. A fresh template remix (to honor a newly picked
 * template or persist new parameters) is only possible in a new chat; in a chat that already has messages
 * the copy stays attached and is edited in place, and a newly picked template keeps the ordinary send path.
 */
export function planRemixCopySend(options: {
  hasCopy: boolean;
  canScaffold: boolean;
  templatePicked: boolean;
  paramsDiffer: boolean;
}): RemixCopySendPlan {
  if (!options.hasCopy) return 'default';
  if (options.canScaffold && (options.templatePicked || options.paramsDiffer)) return 'fresh-remix';
  return options.templatePicked ? 'default' : 'edit-copy';
}
