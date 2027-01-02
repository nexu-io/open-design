import { getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, isCurrentPrivateStorageEpoch, isVerifyingPrivateOwner, subscribePrivateStorageInvalidation, subscribePrivateSwrIdentity, waitForPrivateOwnerVerification } from '../motion/swrCache';
// "Draw a theme with AI" in the theme row of the remix panel. The player describes a theme in one sentence;
// the account's image models draw every picture the template swaps for a theme (motion/game/themeDrawing.ts),
// charged to the player's own account by the service. The account steps are the hero drawing's own
// (GameRemixGate). The game keeps running while the pictures are drawn; once they are all in, the new theme
// is kept among the player's themes and switched to.
import { useCallback, useEffect, useInsertionEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Popover } from '../components/ui/Popover';
import { useI18n } from '../i18n/I18n';
import { captureStorageScope } from '../gameHostBoundary/storage';
import type { AssetReference } from '../../../shared/asset-library';
import type { GameCard } from '../../../shared/game-contract';
import type { SuperAgentActionCard } from '../../../shared/super-agent';
import { AI_THEME_PREFIX, saveAiTheme, type GameSkinSelection, type GameSkinTemplate, type ThemeAiPart } from '../motion/game/gameSkins';
import { HeroDrawError } from '../motion/game/heroDrawing';
import { composeThemeThumb, drawTheme, THEME_AI_SECONDS, ThemeDrawError, themeName, type ThemeProgress } from '../motion/game/themeDrawing';
import { reportGameRemixClick, reportGameRemixResult } from '../motion/game/gameTracking';
import { detectMonetizationGateFromError } from '../motion/monetization/monetizationGateBus';
import { newCampaignEntryId } from '../motion/campaignAttribution';
import { openEntitlementModal, useCloudWebMode } from '../motion/entitlementModalBus';
import { RemixGateCard, remixDrawGate, type RemixGate } from './GameRemixGate';
import { RiCheckLine, RiCloseLine, RiErrorWarningLine, RiInformationLine, RiLoader4Line, RiRefreshLine, RiSparklingFill } from 'open-design-ui/icons';

/** How long the popover stays open after drawing starts; progress then shows in the panel. */
export const THEME_POPOVER_AUTO_CLOSE_MS = 3000;
const EXAMPLES = ['Cyberpunk night market', 'Candy volcano island', 'Ancient Egyptian tomb', 'Snowy North Pole workshop'];
const PART_LABEL: Record<ThemeAiPart['role'], string> = { scene: 'scene', sky: 'sky', hero: 'hero', prop: 'prop' };
type Failure = 'failed' | 'timeout' | 'no_model' | 'concurrency';

type Props = {
  gameId: string;
  template: GameSkinTemplate;
  selection: GameSkinSelection;
  onChange: (next: GameSkinSelection) => void;
  game: GameCard | null;
  onOpenAccount?: () => void;
  onOpenSettings?: (card: SuperAgentActionCard, target: 'account' | 'api_key') => void;
  /** In the cloud the conversation's Agent draws the theme into the game: the description is handed to it. */
  onAskAgent?: (description: string) => void;
};

// Keep the guest sign-in handoff until the account, workspace or game is left.
export function GameThemeAiPicker(props: Props) {
  const epoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateAccountLeaveEpoch, () => 0);
  return <ThemePicker key={`${epoch}:${props.gameId}`} {...props} />;
}

function ThemePicker({ gameId, template, selection, onChange, game, onOpenAccount, onOpenSettings, onAskAgent }: Props) {
  const checkingOwner = useSyncExternalStore(subscribePrivateSwrIdentity, isVerifyingPrivateOwner, () => false);
  const { t } = useI18n();
  const cloudWeb = useCloudWebMode();
  const parts = template.themeAi?.parts ?? [];
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [drawing, setDrawing] = useState<'idle' | 'checking' | 'busy'>('idle');
  const [progress, setProgress] = useState<ThemeProgress | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [gate, setGate] = useState<RemixGate | null>(null);
  // Unique per attempt, also across remounts, so the card's hand-off never resumes an earlier attempt's key.
  const [gateRound, setGateRound] = useState('');
  const [justDrawn, setJustDrawn] = useState<string | null>(null);
  const [notStored, setNotStored] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const startedAtRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  // Pictures already drawn for this description: a retry only draws the missing ones.
  const partialRef = useRef<{ prompt: string; assets: Record<string, string>; reference?: AssetReference; saved?: Record<string, AssetReference>; unsaved?: Record<string, string>; running?: Record<string, string> } | null>(null);
  // The latest pick, so the finished theme keeps the hero and numbers chosen while it was drawn.
  const latest = useRef({ selection, onChange, gameId });
  latest.current = { selection, onChange, gameId };

  const runRef = useRef(0);
  const stopRun = useCallback(() => {
    runRef.current++;
    abortRef.current?.abort();
    partialRef.current = null;
  }, []);
  // Activity disconnects passive effects during verification. A real departure must still abort a hidden run.
  useInsertionEffect(() => {
    const unsubscribe = subscribePrivateStorageInvalidation(leaving => { if (leaving) stopRun(); });
    return () => { unsubscribe(); stopRun(); };
  }, [stopRun]);
  useEffect(() => () => {
    if (isVerifyingPrivateOwner()) return;
    stopRun();
    setDrawing('idle');
    setProgress(null);
  }, [stopRun]);
  useEffect(() => {
    if (drawing !== 'busy' || !open) return;
    const timer = window.setTimeout(() => setOpen(false), THEME_POPOVER_AUTO_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [drawing, open]);
  useEffect(() => {
    if (drawing !== 'busy') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [drawing]);

  const start = useCallback(async (sentence: string) => {
    if (isVerifyingPrivateOwner()) return;
    setGate(null);
    setFailure(null);
    setJustDrawn(null);
    setDrawing('checking');
    const askedFor = gameId;
    const run = ++runRef.current;
    const scope = captureStorageScope();
    const storageEpoch = getPrivateStorageEpoch();
    const stale = () => runRef.current !== run || !isCurrentPrivateStorageEpoch(storageEpoch);
    const controller = new AbortController();
    abortRef.current = controller;
    let setup: Awaited<ReturnType<typeof remixDrawGate>>;
    try { setup = await remixDrawGate(); } catch {
      if (runRef.current === run) { setDrawing('idle'); setFailure('failed'); }
      return;
    }
    if (isVerifyingPrivateOwner()) await waitForPrivateOwnerVerification(storageEpoch, controller.signal);
    if (stale()) return;
    if (setup.gate) {
      setDrawing('idle');
      if (setup.gate === 'sign_in' && cloudWeb) {
        openEntitlementModal({
          mode: 'guest',
          hookId: 'studio_generate',
          entryId: newCampaignEntryId(),
          preferPopup: true,
          attribution: { studioId: 'game', modality: 'image' },
        });
        return;
      }
      setGateRound(`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
      setGate(setup.gate);
      setOpen(true);
      return;
    }
    if (!setup.model) { setDrawing('idle'); setFailure('no_model'); return; }
    const model = setup.model;
    if (partialRef.current?.prompt !== sentence) partialRef.current = { prompt: sentence, assets: {} };
    const partial = partialRef.current;
    startedAtRef.current = Date.now();
    setNow(Date.now());
    setProgress({ done: Object.keys(partial.assets).length, total: parts.length, drawing: [] });
    setDrawing('busy');
    try {
      const result = await drawTheme(model, parts, sentence, {
        signal: controller.signal, have: partial.assets, reference: partial.reference, saved: partial.saved, unsaved: partial.unsaved, running: partial.running,
        onProgress: next => { if (!stale()) setProgress(next); },
      });
      if (isVerifyingPrivateOwner()) await waitForPrivateOwnerVerification(storageEpoch, controller.signal);
      if (controller.signal.aborted || stale()) return;
      partialRef.current = null;
      const id = `${AI_THEME_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const thumb = await composeThemeThumb(parts, result.assets);
      if (isVerifyingPrivateOwner()) await waitForPrivateOwnerVerification(storageEpoch, controller.signal);
      if (controller.signal.aborted || stale() || (scope && !scope.current())) return;
      const save = () => saveAiTheme({ id, templateId: template.id, name: themeName(sentence), prompt: sentence, assets: result.assets, ...(thumb ? { thumb, thumbFrom: 'pictures' as const } : {}), createdAt: Date.now() });
      const stored = scope ? await scope.commit(save) : save();
      if (controller.signal.aborted || stale() || (scope && !scope.current())) return;
      setNotStored(!stored);
      const { selection: current, onChange: change, gameId: shown } = latest.current;
      if (shown === askedFor) change({ ...current, skinId: id });
      setJustDrawn(themeName(sentence));
      reportGameRemixResult('theme_ai_generate', game, Date.now() - startedAtRef.current, 'success', model.id);
    } catch (error) {
      if (isVerifyingPrivateOwner()) await waitForPrivateOwnerVerification(storageEpoch, controller.signal);
      const cause = error instanceof ThemeDrawError ? error.cause : error;
      // Keep what was drawn: the retry starts from it.
      if (error instanceof ThemeDrawError && partialRef.current === partial) {
        partial.assets = error.assets;
        if (error.reference) partial.reference = error.reference;
        partial.saved = error.saved;
        partial.unsaved = error.unsaved;
        partial.running = error.running;
        if (!stale()) setProgress({ done: Object.keys(error.assets).length, total: parts.length, drawing: [] });
      }
      const reason = cause instanceof HeroDrawError ? cause.reason : 'failed';
      const stopped = reason === 'cancelled' || controller.signal.aborted;
      reportGameRemixResult('theme_ai_generate', game, Date.now() - startedAtRef.current, stopped ? 'unavailable' : 'failure', model.id);
      if (stale()) return;
      if (stopped) { setProgress(null); return; }
      const refusal = detectMonetizationGateFromError(cause as { status?: number; code?: string; message?: string });
      // Only the OpenDesign account can be topped up here; a balance refusal from the player's own provider key is a plain failure.
      if (refusal?.kind === 'balance' && model.provider === 'account') {
        setGateRound(`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
        setGate('top_up');
        setOpen(true);
        return;
      }
      setFailure(refusal?.kind === 'concurrency' ? 'concurrency' : reason === 'timeout' ? 'timeout' : 'failed');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (!stale()) setDrawing(current => (current === 'busy' ? 'idle' : current));
    }
  }, [game, gameId, parts, template.id]);

  if (checkingOwner) return null;

  const drawn = progress ? progress.done : 0;
  const failureText = failure && t(failure === 'timeout' ? 'This is taking too long. Try again in a moment.'
    : failure === 'no_model' ? 'No image model is available. Check your account or model settings.'
      : failure === 'concurrency' ? 'Another picture is still being drawn. Try again when it finishes.'
        : 'Could not draw the whole theme.');
  const kept = failure && drawn > 0 ? t('{done} of {total} pictures are drawn and kept; a retry only draws the rest.', { done: drawn, total: parts.length }) : '';
  const nowDrawing = progress?.drawing.map(asset => t(PART_LABEL[parts.find(part => part.asset === asset)?.role ?? 'scene'])).join(t(', '));
  const progressLine = progress
    ? t('Drawing picture {n} of {total}{what}. Keep playing meanwhile.', {
      n: Math.min(progress.total, progress.done + 1), total: progress.total, what: nowDrawing ? ` · ${nowDrawing}` : '',
    })
    : '';
  const waited = t('Waited {seconds} s', { seconds: Math.max(0, Math.round((now - startedAtRef.current) / 1000)) });
  const retry = () => {
    if (!partialRef.current) return;
    reportGameRemixClick('theme_ai_generate', game ?? gameId, 'retry');
    void start(partialRef.current.prompt);
  };

  return (
    <>
      <Popover
        open={open}
        onOpenChange={next => {
          if (next && !open) reportGameRemixClick('theme_ai_open', game ?? gameId);
          setOpen(next);
        }}
        side="left"
        align="start"
        aria-label={t('Draw a theme with AI')}
        className="om-remix-hero-popover"
        trigger={(
          <Button
            variant="plain"
            type="button"
            className="om-remix-skin"
            data-action="ai"
            data-active={open || undefined}
            data-busy={drawing === 'busy' || undefined}
            data-testid="remix-theme-ai"
            aria-expanded={open}
            aria-label={t('Draw a theme with AI')}
            title={t('Draw a theme with AI')}
          >
            <span className="om-remix-skin-thumb" data-ai>
              {drawing === 'busy' ? <RiLoader4Line size={20} /> : <RiSparklingFill size={20} />}
              {drawing === 'busy' && progress && <small>{`${drawn}/${progress.total}`}</small>}
            </span>
            <span className="om-remix-skin-name">{t('Draw with AI')}</span>
          </Button>
        )}
      >
        <div className="om-remix-hero-ai" data-testid="remix-theme-ai-panel">
          <div className="om-remix-hero-ai-head">
            <strong>{t('Draw a theme with AI')}</strong>
            <Button variant="plain" className="om-nav-item" aria-label={t('Close')} data-testid="remix-theme-ai-close" onClick={() => setOpen(false)}><RiCloseLine size={16} /></Button>
          </div>
          {gate ? (
            <div className="om-remix-hero-gate" data-testid="remix-theme-gate" data-gate={gate}>
              <blockquote>{(partialRef.current?.prompt ?? prompt).trim()}</blockquote>
              <RemixGateCard
                key={`${gate}:${gateRound}`}
                gate={gate}
                cardId={`game-remix-theme-${gate}`}
                handoffKey={`game-remix-theme:${gameId}:${gate}:${gateRound}`}
                onResume={() => {
                  reportGameRemixResult('theme_ai_sign_in', game);
                  void start((partialRef.current?.prompt ?? prompt).trim());
                }}
                onOpenSettings={onOpenSettings}
                onOpenAccount={onOpenAccount}
                copy={gate === 'sign_in'
                  ? { title: t('Sign in to draw a theme with AI'), description: t('Drawing uses your account credits. It starts by itself once you are signed in.') }
                  : { description: t(gate === 'upgrade_go'
                    ? 'The Go plan does not include AI theme drawing. Upgrade to Plus and your theme is drawn right after.'
                    : 'The Free plan does not include AI theme drawing. Upgrade to Plus and your theme is drawn right after.') }}
              />
              <Button variant="plain" type="button" className="om-remix-link" data-testid="remix-theme-keep-current" onClick={() => { reportGameRemixClick('theme_ai_keep_current', game ?? gameId); setGate(null); setOpen(false); }}>
                <span>{t('Carry on with the themes I have')}</span>
              </Button>
            </div>
          ) : drawing === 'busy' ? (
            <div className="om-remix-hero-progress" data-testid="remix-theme-drawing" role="status">
              <p className="om-remix-notice"><RiLoader4Line size={14} /><span>{progressLine}</span></p>
              <p className="om-remix-hint">{waited}</p>
              <Button variant="plain" type="button" className="om-remix-link" data-testid="remix-theme-cancel" onClick={() => abortRef.current?.abort()}>
                <span>{t('Stop drawing')}</span>
              </Button>
            </div>
          ) : (
            <>
              <Input
                type="text"
                className="h-auto w-full overflow-visible rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
                inputClassName="px-0"
                value={prompt}
                maxLength={80}
                placeholder={t('Describe a theme, e.g. cyberpunk night market')}
                aria-label={t('Describe a theme')}
                data-testid="remix-theme-prompt"
                onChange={event => setPrompt(event.target.value)}
              />
              <div className="om-remix-chips">
                {EXAMPLES.map(example => (
                  <Button key={example} variant="plain" type="button" className="om-remix-chip" data-testid="remix-theme-example" onClick={() => setPrompt(t(example))}>
                    {t(example)}
                  </Button>
                ))}
              </div>
              <Button size="sm"
                variant="ghost"
                className="om-button h-auto om-remix-primary"
                data-primary
                data-testid="remix-theme-generate"
                disabled={!prompt.trim() || drawing !== 'idle'}
                onClick={() => {
                  reportGameRemixClick('theme_ai_generate', game ?? gameId);
                  if (onAskAgent) {
                    onAskAgent(prompt.trim());
                    setPrompt('');
                    setOpen(false);
                    return;
                  }
                  void start(prompt.trim());
                }}
              >
                <RiSparklingFill size={15} /><span>{t('Draw this theme')}</span>
              </Button>
              <p className="om-remix-hint" data-testid="remix-theme-cost">
                {onAskAgent
                  ? t('The Agent draws {count} pictures ({parts}) in this game\'s conversation with your account\'s AI credits.', { count: parts.length, parts: parts.map(part => t(PART_LABEL[part.role])).join(t(', ')) })
                  : t('Uses your account\'s AI credits: {count} pictures ({parts}), about {seconds} seconds. Needs sign-in and a plan with AI media.', { count: parts.length, parts: parts.map(part => t(PART_LABEL[part.role])).join(t(', ')), seconds: THEME_AI_SECONDS })}
              </p>
              {failure && (
                <div className="om-remix-notice" data-tone="error" role="alert" data-testid="remix-theme-failed">
                  <span>{[failureText, kept].filter(Boolean).join(' ')}</span>
                  {partialRef.current && (
                    <Button variant="plain" type="button" className="om-remix-link" data-testid="remix-theme-retry-popover" onClick={retry}>
                      <RiRefreshLine size={13} /><span>{t('Retry')}</span>
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </Popover>
      {/* Progress, failures and the result also show in the panel, so a closed popover never hides them. */}
      {drawing === 'busy' && !open && (
        <p className="om-remix-notice om-remix-skins-note" data-testid="remix-theme-drawing-inline" role="status">
          <RiLoader4Line size={14} />
          <span>{progressLine} {waited}</span>
        </p>
      )}
      {failure && drawing === 'idle' && !open && (
        <div className="om-remix-notice om-remix-skins-note" data-tone="error" role="alert" data-testid="remix-theme-failed-inline">
          <RiErrorWarningLine size={14} />
          <span>{[failureText, kept].filter(Boolean).join(' ')}</span>
          {partialRef.current && (
            <Button variant="plain" type="button" className="om-remix-link" data-testid="remix-theme-retry" onClick={retry}>
              <RiRefreshLine size={13} /><span>{t('Retry')}</span>
            </Button>
          )}
        </div>
      )}
      {gate && !open && (
        <p className="om-remix-notice om-remix-skins-note" role="alert" data-testid="remix-theme-missed">
          <RiInformationLine size={14} />
          <span>{t('One more step before your theme is drawn. Open Draw with AI to continue.')}</span>
        </p>
      )}
      {justDrawn && drawing === 'idle' && !failure && (
        <p className="om-remix-notice om-remix-skins-note" data-tone="success" data-testid="remix-theme-drawn">
          <RiCheckLine size={14} />
          <span>{t('“{name}” is in the game and stays among your themes.', { name: justDrawn })}</span>
        </p>
      )}
      {justDrawn && notStored && (
        <p className="om-remix-notice om-remix-skins-note" data-tone="error" role="alert" data-testid="remix-theme-not-stored">
          <RiErrorWarningLine size={14} />
          <span>{t('This browser is out of room for more themes, so this one lasts until you close the page.')}</span>
        </p>
      )}
    </>
  );
}
