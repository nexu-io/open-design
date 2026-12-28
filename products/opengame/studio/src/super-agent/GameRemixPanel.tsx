// The remix side panel beside a game: pick a prebuilt look, drag numbers, drop in a hero picture,
// make it mine, then hand the copy to the Agent. See motion/game/gameSkins.ts for what the service does not store yet.
import { useMemo, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Slider } from 'open-design-ui/slider';
import { RemixIcon } from '../icons/RemixIcons';
import { useI18n } from '../i18n/I18n';
import {
  aiThemesFor, allParams, changedParams, clearAgentEdit, defaultSelection, formatParamValue, gamePlayFileUrl, lookFor, paramValue,
  startAgentEdit, useRemixState, type AiTheme, type GameAgentEdit, type GameRemixEvent, type GameSkinSelection, type GameSkinTemplate,
} from '../motion/game/gameSkins';
import { reportGameRemixClick } from '../motion/game/gameTracking';
import type { MechanicMetadata } from '../../../shared/game-mechanic-contract';
import type { GameCard } from '../../../shared/game-contract';
import type { SuperAgentActionCard } from '../../../shared/super-agent';
import { GameReplayGuard, useGameReplayGuard } from './GameReplayGuard';
import { GameHeroPicker } from './GameHeroPicker';
import { GameThemeAiPicker } from './GameThemeAiPicker';
import './gameRemixPanel.css';
import { RiArrowRightUpLine, RiCheckLine, RiCheckboxCircleFill, RiLoader4Line, RiLoginBoxLine, RiRefreshLine, RiShareForwardLine, RiSparklingFill } from 'open-design-ui/icons';

/** Typical length of one Agent edit turn on a copy: median 403 s over 277 turns (PostHog, 2026-12-01 to 12-02). */
export const AGENT_EDIT_MINUTES = 7;

const SUGGESTIONS: Record<string, string[]> = {
  'gold-miner': [
    'Add a moving mouse that costs time when you catch it',
    'Add a double-hook power-up that fires two hooks at once',
    'After every 3 levels add a night level where only the area near the hook is visible',
  ],
  default: [
    'Add a 60-second countdown and a best-score board',
    'Make every level harder and add a boss level at the end',
    'Add a power-up that appears every 20 seconds',
  ],
};

/** Ready-made gameplay requests for a template, or the general three. */
export const remixSuggestions = (templateId?: string | null) => SUGGESTIONS[templateId ?? ''] ?? SUGGESTIONS.default;

export const clock = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

/**
 * Direct "1-click reskin" entry button on a template tile (matches the adjacent Remix pill without an icon).
 * Clicking opens the game template detail view directly with the reskin panel open.
 */
export function GameSkinStrip({ template, onOpen }: { template: GameSkinTemplate; onOpen: () => void }) {
  const { t } = useI18n();
  if (template.skins.length < 2) return null;
  const label = t('1-click reskin');
  return (
    <div className="om-remix-strip">
      <Button
        variant="plain"
        type="button"
        className="om-sa-game-tile-remix om-remix-strip-toggle"
        data-testid="remix-strip-open"
        title={t('{count} themes', { count: template.skins.length })}
        aria-label={label}
        onClick={event => {
          event.stopPropagation();
          onOpen();
        }}
      >
        <span>{label}</span>
      </Button>
    </div>
  );
}

function Section({ icon, title, hint, children, testId }: { icon: string; title: string; hint?: string; children: ReactNode; testId?: string }) {
  return (
    <section className="om-remix-section" data-testid={testId}>
      <header>
        <RemixIcon name={icon} size={15} />
        <strong>{title}</strong>
      </header>
      {hint && <p className="om-remix-hint">{hint}</p>}
      {children}
    </section>
  );
}

/** The edits that never wait for an Agent: look, hero picture, numbers. */
/** Where AI drawing goes in the cloud: the request for the conversation's Agent, by what is drawn. */
type DrawRequests = { theme: (description: string) => void; hero: (description: string) => void };

function LightEdits({ gameId, template, selection, onChange, onPreview, game, account, askAgent, mechanic }: {
  account?: GameRemixAccount;
  askAgent?: DrawRequests;
  mechanic: MechanicMetadata | null;
  gameId: string;
  template: GameSkinTemplate;
  selection: GameSkinSelection;
  onChange: (next: GameSkinSelection) => void;
  /** A slider step while dragging: shown in the game, not stored. Falls back to onChange. */
  onPreview?: (next: GameSkinSelection) => void;
  game: GameCard | null;
}) {
  const { t, locale } = useI18n();
  const remix = useRemixState();
  const drawnThemes = template.themeAi ? aiThemesFor(template.id, remix.aiThemes, gameId) : [];
  const changedCount = Object.keys(changedParams(template, selection)).length;
  const zh = locale.startsWith('zh');
  const values = allParams(template, selection);
  return (
    <>
      {(template.skins.length > 1 || template.themeAi) && (
        <Section icon="palette-line" title={t('Pick a theme')} hint={t('Swaps the background, scene and hero as a set.')} testId="remix-skins">
          <div className="om-remix-skins" role="radiogroup" aria-label={t('Pick a theme')}>
            {template.skins.map((skin, index) => (
              <Button
                key={skin.id}
                variant="plain"
                type="button"
                role="radio"
                aria-checked={selection.skinId === skin.id}
                className="om-remix-skin"
                data-active={selection.skinId === skin.id || undefined}
                data-skin={skin.id}
                onClick={() => {
                  if (selection.skinId === skin.id) return;
                  reportGameRemixClick('skin_option', game ?? gameId, skin.id, index + 1);
                  onChange({ ...selection, skinId: skin.id });
                }}
              >
                <span className="om-remix-skin-thumb">
                  {/* Thumbnails are the template's own pictures, so a copy made before a thumbnail changed still shows them. */}
                  <img src={gamePlayFileUrl(template.id, skin.thumb, template.templatePublicationId)} alt="" decoding="async" />
                </span>
                <span className="om-remix-skin-name">{t(skin.name)}</span>
                {index === 0 && <small>{t('Original version')}</small>}
              </Button>
            ))}
            {drawnThemes.map(theme => (
              <Button
                key={theme.id}
                variant="plain"
                type="button"
                role="radio"
                aria-checked={selection.skinId === theme.id}
                className="om-remix-skin"
                data-active={selection.skinId === theme.id || undefined}
                data-skin={theme.id}
                data-kind="ai"
                title={theme.prompt}
                onClick={() => {
                  if (selection.skinId === theme.id) return;
                  reportGameRemixClick('skin_option', game ?? gameId, 'ai');
                  onChange({ ...selection, skinId: theme.id });
                }}
              >
                <span className="om-remix-skin-thumb">
                  {theme.thumb ? <img src={theme.thumb} alt="" decoding="async" /> : <RiSparklingFill size={18} />}
                </span>
                <span className="om-remix-skin-name">{theme.name}</span>
                <small>{t('Drawn with AI')}</small>
              </Button>
            ))}
            {template.themeAi && (
              <GameThemeAiPicker
                gameId={gameId}
                template={template}
                selection={selection}
                onChange={onChange}
                game={game}
                onOpenAccount={account?.onSignIn}
                onOpenSettings={account?.onOpenCardSettings}
                onAskAgent={askAgent?.theme}
              />
            )}
          </div>
        </Section>
      )}
      {template.heroAsset && (
        <GameHeroPicker
          gameId={gameId}
          template={template}
          selection={selection}
          onChange={onChange}
          game={game}
          onOpenAccount={account?.onSignIn}
          onOpenSettings={account?.onOpenCardSettings}
          onAskAgent={askAgent?.hero}
        />
      )}
      {template.params.length > 0 && (
        <Section icon="equalizer-line" title={t('Tune the numbers')} hint={mechanic ? (zh ? mechanic.coreLoopZh : mechanic.coreLoop) : t('Drag while you play. The game follows without restarting.')} testId="remix-params">
          {mechanic && (
            <div className="om-remix-presets" role="group" aria-label={t('Difficulty presets')}>
              {(['chill', 'standard', 'hardcore'] as const).map(id => {
                const preset = mechanic.presets[id];
                const params = { ...mechanic.safeDefaults, ...preset.parameters };
                const active = Object.entries(params).every(([key, value]) => values[key] === value);
                return (
                  <Button key={id} type="button" variant="plain" aria-pressed={active}
                    title={zh ? preset.descriptionZh : preset.description}
                    onClick={() => { if (!active) onChange({ ...selection, params }); }}>
                    {zh ? preset.labelZh : preset.label}
                  </Button>
                );
              })}
            </div>
          )}
          <div className="om-remix-params">
            {template.params.map(param => {
              const value = paramValue(param, selection);
              return (
                <div key={param.id} className="om-remix-param" data-param={param.id} data-changed={value !== param.default || undefined}>
                  <span className="om-remix-param-head">
                    <span>{t(param.label)}</span>
                    <output>{formatParamValue(param, value)}</output>
                  </span>
                  <Slider
                    label={t(param.label)}
                    min={param.min}
                    max={param.max}
                    step={param.step}
                    value={value}
                    // Every step reaches the running game; the report is sent once, when the thumb is let go.
                    onPreview={next => (onPreview ?? onChange)({ ...selection, params: { ...selection.params, [param.id]: next } })}
                    onCommit={next => onChange({ ...selection, params: { ...selection.params, [param.id]: next } })}
                    onTrack={() => reportGameRemixClick('param_slider', game ?? gameId, param.id)}
                  />
                </div>
              );
            })}
          </div>
          {changedCount > 0 && (
            <Button
              variant="plain"
              type="button"
              className="om-remix-link"
              data-testid="remix-reset-params"
              onClick={() => {
                reportGameRemixClick('reset_params', game ?? gameId);
                onChange({ ...selection, params: {} });
              }}
            >
              <RiRefreshLine size={13} />
              <span>{t('Back to default numbers')}</span>
            </Button>
          )}
        </Section>
      )}
    </>
  );
}

export function selectionSummary(template: GameSkinTemplate | null, selection: GameSkinSelection | null, t: (key: string, vars?: Record<string, string | number>) => string, themes?: Record<string, AiTheme>, copyId?: string): string {
  if (!template || !selection) return '';
  const look = lookFor(template, selection.skinId, themes, copyId);
  const count = Object.keys(changedParams(template, selection)).length;
  return [
    template.skins.length > 1 || look.ai ? t('{skin} theme', { skin: look.ai ? look.name : t(look.name) }) : '',
    selection.hero ? t('your own hero') : '',
    count > 0 ? t('{count} numbers changed', { count }) : '',
  ].filter(Boolean).join(' · ');
}

/** Who is playing, for the steps that need an account. */
export type GameRemixAccount = {
  signedIn: boolean;
  onSignIn?: () => void;
  /** The Super Agent's card settings handler ("use your own key" opens Model providers). */
  onOpenCardSettings?: (card: SuperAgentActionCard, target: 'account' | 'api_key') => void;
};

export type GameRemixPanelProps = {
  account?: GameRemixAccount;
  mode: 'trial' | 'copy';
  game: GameCard | null;
  /** The game whose bundle the look thumbnails are read from. */
  gameId: string;
  title: string;
  /** Null for templates without prebuilt looks: a copy still gets the Agent actions, a trial gets no panel. */
  template: GameSkinTemplate | null;
  selection: GameSkinSelection | null;
  onChangeSelection: (next: GameSkinSelection) => void;
  /** A slider step while dragging: the game follows it, nothing is stored until the thumb is let go. */
  onPreviewSelection?: (next: GameSkinSelection) => void;
  /** The level the player just cleared in the game beside the panel. */
  cleared?: GameRemixEvent | null;
  /** The host shares the panel result with its sign-in resume action. */
  replayGuard?: ReturnType<typeof useGameReplayGuard>;
  // trial
  resumedAfterSignIn?: boolean;
  makeMineState?: 'idle' | 'busy' | 'error' | 'needs-sign-in';
  /** Keeps the trial as the player's own copy; `firstPrompt` is then sent to the copy's Agent. */
  onMakeMine?: (firstPrompt?: string) => void;
  /** AI drawing is done by the conversation's Agent (the cloud) instead of in the browser. */
  drawWithAgent?: boolean;
  // copy
  compare?: 'mine' | 'original';
  onCompare?: (side: 'mine' | 'original') => void;
  canCompare?: boolean;
  onSendPrompt?: (prompt: string) => void | Promise<unknown>;
  onShare?: () => void;
};

export function GameRemixPanel(props: GameRemixPanelProps) {
  const { t } = useI18n();
  const { mode, game, gameId, template, selection, title, cleared } = props;
  const remix = useRemixState();
  const effective = selection ?? (template ? defaultSelection(template) : null);
  const standaloneGuard = useGameReplayGuard(!props.replayGuard && template ? gameId : null, template && effective ? allParams(template, effective) : {});
  const guard = props.replayGuard ?? standaloneGuard;
  const guardSection = effective && <GameReplayGuard guard={guard} onRestore={params => props.onChangeSelection({ ...effective, params })} />;
  const guardHint = guard.report && !guard.report.ok ? (
    <p className="om-remix-hint om-remix-warn">{t('Gameplay may be broken. Restore safe defaults before continuing.')}</p>
  ) : null;
  const summary = selectionSummary(template, effective, t, remix.aiThemes, gameId);
  const [subject, setSubject] = useState('');
  const suggestions = useMemo(() => remixSuggestions(template?.id ?? game?.remixOf), [game?.remixOf, template?.id]);

  const send = (prompt: string, kind: GameAgentEdit['kind']) => {
    if (!props.onSendPrompt) return;
    startAgentEdit(gameId, { prompt, kind });
    // A request that never left gives the panel back instead of waiting on a turn that does not exist.
    void Promise.resolve(props.onSendPrompt(prompt)).then(sent => { if (sent === false) clearAgentEdit(gameId); }, () => clearAgentEdit(gameId));
  };
  // A trial has no conversation yet: drawing first keeps it as the player's copy, then asks that copy's Agent.
  const ask = (prompt: string) => (mode === 'trial' ? props.onMakeMine?.(prompt) : send(prompt, 'draw'));
  const askAgent: DrawRequests | undefined = props.drawWithAgent && (mode === 'trial' ? props.onMakeMine : props.onSendPrompt) ? {
    theme: description => ask(t('Draw a new theme for this game with AI: {theme}', { theme: description })),
    hero: description => ask(t('Draw a new hero for this game with AI: {hero}', { hero: description })),
  } : undefined;

  const hasScoreGoal = Boolean(
    cleared
    && typeof cleared.score === 'number' && Number.isFinite(cleared.score)
    && typeof cleared.goal === 'number' && Number.isFinite(cleared.goal),
  );
  const clearedCard = cleared ? (
    <div className="om-remix-cleared" data-testid="remix-cleared" role="status">
      <strong><RiSparklingFill size={16} />{t('Level {level} cleared!', { level: cleared.level ?? 1 })}</strong>
      {hasScoreGoal && (
        <p>{t('You made {score} against a goal of {goal}.', { score: `$${cleared.score}`, goal: `$${cleared.goal}` })}</p>
      )}
      {mode === 'copy' && (
        <>
          {guardHint}
          <Button size="sm" variant="ghost" className="om-button h-auto" data-primary disabled={guard.blocked} onClick={() => { reportGameRemixClick('share_copy', game ?? gameId, 'cleared'); props.onShare?.(); }}>
            <RiShareForwardLine size={14} /><span>{t('Send to a friend')}</span>
          </Button>
        </>
      )}
    </div>
  ) : null;

  if (mode === 'trial') {
    if (!template || !effective) return null;
    const state = props.makeMineState ?? 'idle';
    return (
      <aside className="om-remix-panel" data-mode="trial" data-testid="game-remix-panel" aria-label={t('Make it yours')}>
        <div className="om-remix-head">
          <strong>{t('Make it yours')}</strong>
          <p>{t('Change the theme, the hero or the numbers first, then keep it as your own game.')}</p>
        </div>
        {clearedCard}
        {props.resumedAfterSignIn && (
          <p className="om-remix-notice" data-tone="success" data-testid="remix-resumed">
            <RiCheckLine size={14} />
            <span>{t('Signed in. Your pick is still here: {summary}', { summary: summary || t('Original version') })}</span>
          </p>
        )}
        <LightEdits mechanic={guard.metadata} gameId={gameId} template={template} selection={effective} game={game} account={props.account} onChange={props.onChangeSelection} askAgent={askAgent} onPreview={props.onPreviewSelection} />
        {guardSection}
        <div className="om-remix-cta">
          {state === 'needs-sign-in' ? (
            <div className="om-remix-gate" data-testid="remix-sign-in-gate" role="group" aria-label={t('Sign in to keep this game')}>
              <strong>{t('Sign in to keep this game')}</strong>
              <p>{t('Your pick is saved: {summary}', { summary: summary || t('Original version') })}</p>
              <Button size="sm" variant="ghost" className="om-button h-auto om-remix-primary" data-primary onClick={props.account?.onSignIn}>
                <RiLoginBoxLine size={15} />
                <span>{t('Sign in')}</span>
              </Button>
            </div>
          ) : (
            <>
              {guardHint}
              <Button size="sm"
                variant="ghost"
                className="om-button h-auto om-remix-primary"
                data-primary
                data-testid="remix-make-mine"
                data-busy={state === 'busy' || undefined}
                disabled={state === 'busy' || guard.blocked}
                onClick={() => props.onMakeMine?.()}
              >
                {state === 'busy' ? <RiLoader4Line size={15} /> : <RiSparklingFill size={15} />}
                <span>{state === 'busy' ? t('Making your copy…') : t('Make this my game')}</span>
              </Button>
              {state === 'error'
                ? <p className="om-remix-notice" data-tone="error" role="alert">{t('Could not make your copy. Try again.')}</p>
                : <p className="om-remix-hint">{t('Keeps this theme, hero and these numbers as your own game. About 3 seconds.')}</p>}
            </>
          )}
        </div>
      </aside>
    );
  }

  // ---- copy ----
  const compare = props.compare ?? 'mine';
  return (
    <aside className="om-remix-panel" data-mode="copy" data-testid="game-remix-panel" aria-label={t('This one is yours')}>
      <div className="om-remix-head" data-tone="success">
        <strong><RiCheckboxCircleFill size={16} />{t('This one is yours')}</strong>
        <p>{[title, summary].filter(Boolean).join(' · ')}</p>
        {props.canCompare && (
          <div className="om-remix-compare" role="radiogroup" aria-label={t('Compare with the original')}>
            {(['original', 'mine'] as const).map(side => (
              <Button
                key={side}
                variant="plain"
                type="button"
                role="radio"
                aria-checked={compare === side}
                data-active={compare === side || undefined}
                data-side={side}
                onClick={() => {
                  if (compare === side) return;
                  reportGameRemixClick('compare_toggle', game ?? gameId, side);
                  props.onCompare?.(side);
                }}
              >
                {t(side === 'mine' ? 'My version' : 'Original version')}
              </Button>
            ))}
          </div>
        )}
      </div>
      {clearedCard}
      {template && effective && (
        <div className="om-remix-group" data-testid="remix-light-edits">
          <p className="om-remix-eyebrow">{t('Keep tweaking, no waiting')}</p>
          <LightEdits mechanic={guard.metadata} gameId={gameId} template={template} selection={effective} game={game} account={props.account} onChange={props.onChangeSelection} askAgent={askAgent} onPreview={props.onPreviewSelection} />
        </div>
      )}
      {guardSection}
      <Section
        icon="sparkling-line"
        title={t('Ask the Agent for bigger changes')}
        hint={t('Tap one and it is sent right away. About {minutes} minutes each; the conversation on the left shows the progress.', { minutes: AGENT_EDIT_MINUTES })}
        testId="remix-suggestions"
      >
        <div className="om-remix-suggestions">
          {suggestions.map((item, index) => (
            <Button
              key={item}
              variant="plain"
              type="button"
              className="om-remix-suggestion"
              data-testid="remix-suggestion"
              onClick={() => {
                reportGameRemixClick('agent_suggestion', game ?? gameId, undefined, index + 1);
                send(t(item), 'gameplay');
              }}
            >
              <span>{t(item)}</span>
              <RiArrowRightUpLine size={14} />
            </Button>
          ))}
        </div>
        <div className="om-remix-swap">
          <Input
            type="text"
            className="h-auto w-full overflow-visible rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
            inputClassName="px-0"
            value={subject}
            maxLength={80}
            placeholder={t('Or redraw the hero, e.g. my orange cat')}
            aria-label={t('Who should the hero be?')}
            onChange={event => setSubject(event.target.value)}
          />
          <Button size="sm"
            variant="ghost"
            className="om-button h-auto"
            data-testid="remix-swap-send"
            disabled={!subject.trim()}
            onClick={() => {
              reportGameRemixClick('swap_hero', game ?? gameId, 'text');
              send(t('Replace the main character with {subject}. Keep the art style and the gameplay the same.', { subject: subject.trim() }), 'swap');
            }}
          >
            <RiSparklingFill size={14} /><span>{t('Hand to the Agent')}</span>
          </Button>
        </div>
      </Section>
      {guardHint}
      <Button size="sm" variant="ghost" className="om-button h-auto om-remix-share" data-testid="remix-share" disabled={guard.blocked} onClick={() => { reportGameRemixClick('share_copy', game ?? gameId, 'panel'); props.onShare?.(); }}>
        <RiShareForwardLine size={15} /><span>{t('Send to a friend')}</span>
      </Button>
    </aside>
  );
}
