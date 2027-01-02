// The hero row of the remix panel: the look's own hero, two ready-made ones, an upload, and "draw one
// with AI". Ready-made and uploaded heroes swap in at once without an account. Drawing uses the account's
// image models (motion/game/heroDrawing.ts) and the same account rules as media generation: when sign-in
// or an upgrade stands in the way it shows the Super Agent's own card, then draws once that card resumes.
import { useCallback, useEffect, useInsertionEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Popover } from '../components/ui/Popover';
import { useI18n } from '../i18n/I18n';
import { addHeroToLibrary, heroDataUrl, heroPreviewUrl, lookFor, useRemixState, type GameSkinSelection, type GameSkinTemplate } from '../motion/game/gameSkins';
import { drawHero, heroPrompt, HeroDrawError } from '../motion/game/heroDrawing';
import { reportGameRemixClick, reportGameRemixResult } from '../motion/game/gameTracking';
import { detectMonetizationGateFromError } from '../motion/monetization/monetizationGateBus';
import { newCampaignEntryId } from '../motion/campaignAttribution';
import { openEntitlementModal, useCloudWebMode } from '../motion/entitlementModalBus';
import { captureChatSubmission } from '../motion/chatOwner';
import { captureGenerationScope } from '../motion/generationOwner';
import { getPrivateStorageEpoch, getPrivateSwrIdentity, isVerifyingPrivateOwner, subscribePrivateStorageInvalidation, waitForPrivateOwnerVerification } from '../motion/swrCache';
import type { GameCard } from '../../../shared/game-contract';
import type { SuperAgentActionCard } from '../../../shared/super-agent';
import { RemixGateCard, remixDrawGate, type RemixGate } from './GameRemixGate';
import { RiCheckLine, RiCloseLine, RiErrorWarningLine, RiInformationLine, RiLoader4Line, RiSparklingFill, RiUpload2Line, RiUser3Line } from 'open-design-ui/icons';

/** Shown to the player as the usual wait for one drawing (gpt-image-2.6-flare, low quality). */
export const HERO_AI_SECONDS = 40;
/** How long the popover stays open after a drawing starts. */
export const HERO_POPOVER_AUTO_CLOSE_MS = 3000;
const EXAMPLES = ['A corgi driving a tiny excavator', 'A robot miner with a glowing helmet', 'A panda in a hot-air balloon'];
type Gate = RemixGate;
type Failure = 'failed' | 'timeout' | 'no_model' | 'concurrency';

export function GameHeroPicker({ gameId, template, selection, onChange, game, onOpenAccount, onOpenSettings, onAskAgent }: {
  /** The game whose bundle the hero pictures are read from. */
  gameId: string;
  template: GameSkinTemplate;
  selection: GameSkinSelection;
  onChange: (next: GameSkinSelection) => void;
  game: GameCard | null;
  /** Opens account settings; the fallback when `onOpenSettings` is not wired. */
  onOpenAccount?: () => void;
  /** The Super Agent's card settings handler: "use your own key" opens Model providers with the card's entry. */
  onOpenSettings?: (card: SuperAgentActionCard, target: 'account' | 'api_key') => void;
  /** In the cloud the conversation's Agent draws the hero into the game: the description is handed to it. */
  onAskAgent?: (description: string) => void;
}) {
  const { t } = useI18n();
  const cloudWeb = useCloudWebMode();
  const remix = useRemixState();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadFailed, setUploadFailed] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [drawing, setDrawing] = useState<'idle' | 'checking' | 'busy'>('idle');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [justDrawn, setJustDrawn] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const startedAtRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  // The account step standing between the player and the drawing; the description stays in `prompt` meanwhile.
  const [gate, setGate] = useState<Gate | null>(null);
  const [gateRound, setGateRound] = useState(0);
  // The latest pick, so a slow upload or drawing only changes the hero and keeps everything chosen meanwhile.
  const latest = useRef({ selection, onChange, gameId });
  latest.current = { selection, onChange, gameId };
  // `forGame`: a result that arrives after the player moved to another game is dropped.
  const setHero = useCallback((hero: string | undefined, forGame?: string) => {
    const { selection: current, onChange: change, gameId: shown } = latest.current;
    if (forGame && forGame !== shown) return;
    change({ skinId: current.skinId, params: current.params, ...(hero ? { hero } : {}) });
  }, []);

  const look = lookFor(template, selection.skinId, remix.aiThemes, gameId);
  const skin = template.skins.find(item => item.id === selection.skinId);
  const library = remix.heroLibrary[template.id] ?? [];
  const ai = template.heroAi;

  // Where a late result lands: the popover opens again only if it closed by itself; a player who closed it
  // gets one line in the panel instead (`missed`), cleared the next time the popover opens.
  const autoClosedRef = useRef(false);
  const openRef = useRef(aiOpen);
  openRef.current = aiOpen;
  const [missed, setMissed] = useState(false);
  const changeOpen = useCallback((next: boolean) => {
    autoClosedRef.current = false;
    setAiOpen(next);
  }, []);
  useEffect(() => { if (aiOpen) setMissed(false); }, [aiOpen]);

  // Each game gets its own drawings: moving to another game stops the one under way and forgets its card or
  // error, so nothing from it shows up later, here or after coming back.
  const runRef = useRef(0);
  useEffect(() => () => {
    // Activity hides the picker while the owner is checked. Hiding it for another page still stops the run.
    if (isVerifyingPrivateOwner()) return;
    runRef.current++;
    abortRef.current?.abort();
    setDrawing('idle');
  }, []);
  // Unlike other effects, insertion cleanup still runs when a hidden picker is removed.
  useInsertionEffect(() => () => {
    runRef.current++;
    abortRef.current?.abort();
  }, []);
  const shownGameRef = useRef(gameId);
  const verifyRun = useRef<(() => Promise<boolean>) | null>(null);
  const stopRun = useCallback(() => {
    runRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    verifyRun.current = null;
    setDrawing('idle');
    setGate(null);
    setFailure(null);
    setMissed(false);
    setJustDrawn(false);
  }, []);
  useEffect(() => {
    if (shownGameRef.current === gameId) return;
    shownGameRef.current = gameId;
    stopRun();
  }, [gameId, stopRun]);
  // A drawing belongs to the account that asked for it.
  useEffect(() => subscribePrivateStorageInvalidation(leaving => {
    if (leaving || !getPrivateSwrIdentity() || !verifyRun.current) return stopRun();
    const run = runRef.current;
    void verifyRun.current().then(current => {
      if (!current && run === runRef.current) stopRun();
    });
  }), [stopRun]);
  // Once a drawing is under way the popover gets out of the way by itself; progress and the result show in the panel.
  useEffect(() => {
    if (drawing !== 'busy' || !aiOpen) return;
    const timer = window.setTimeout(() => {
      autoClosedRef.current = true;
      setAiOpen(false);
    }, HERO_POPOVER_AUTO_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [aiOpen, drawing]);
  useEffect(() => {
    if (drawing !== 'busy') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [drawing]);

  const reveal = useCallback(() => {
    if (openRef.current) return;
    if (autoClosedRef.current) changeOpen(true);
    else setMissed(true);
  }, [changeOpen]);
  const showGate = useCallback((next: Gate) => {
    setDrawing('idle');
    setGateRound(v => v + 1);
    setGate(next);
    reveal();
  }, [reveal]);
  const showFailure = useCallback((next: Failure) => {
    setDrawing('idle');
    setFailure(next);
    reveal();
  }, [reveal]);

  const start = useCallback(async (sentence: string) => {
    setGate(null);
    setFailure(null);
    setJustDrawn(false);
    setMissed(false);
    autoClosedRef.current = false;
    setDrawing('checking');
    const submission = captureChatSubmission();
    // A result for a game the player has since left (even if they came back) is dropped, and only the current
    // run may change the drawing state: an old run ending must not clear a newer one's progress.
    const askedFor = gameId;
    const run = ++runRef.current;
    const stale = () => runRef.current !== run;
    const { hasLeft, isCurrent, verified } = captureGenerationScope(submission);
    const controller = new AbortController();
    abortRef.current = controller;
    let verification: Promise<boolean> | undefined;
    const verify = () => verification ??= verified(controller.signal);
    verifyRun.current = verify;
    let setup: Awaited<ReturnType<typeof remixDrawGate>>;
    try {
      setup = await remixDrawGate().catch(async error => {
        // Initial verification can invalidate the catalog read. Only retry eligibility.
        if (error?.name !== 'AbortError' || !(await verify()) || stale()) throw error;
        return remixDrawGate();
      });
    } catch { if (!stale()) showFailure('failed'); return; }
    if (verification && !(await verification)) return;
    if (stale()) return;
    if (setup.gate) {
      if (setup.gate === 'sign_in' && cloudWeb) {
        setDrawing('idle');
        openEntitlementModal({
          mode: 'guest',
          hookId: 'studio_generate',
          entryId: newCampaignEntryId(),
          preferPopup: true,
          attribution: { studioId: 'game', modality: 'image' },
        });
        return;
      }
      showGate(setup.gate);
      return;
    }
    if (!setup.model) { showFailure('no_model'); return; }
    const model = setup.model;
    const active = () => !stale() && !controller.signal.aborted && isCurrent();
    if (submission) submission.canDispatch = active;
    const lookName = look.ai ? look.ai.prompt : t(look.name);
    startedAtRef.current = Date.now();
    setNow(Date.now());
    setDrawing('busy');
    try {
      const result = await drawHero(model, heroPrompt(sentence, lookName, { view: template.heroAi?.view, subject: template.heroAi?.subject }), { signal: controller.signal, title: sentence.slice(0, 60), submission });
      // Keep the decoded picture and the busy state until the storage listener finishes checking the owner.
      if (verification && !(await verification)) return;
      // A session check can start during bitmap decoding without changing the storage epoch.
      if (!stale() && !hasLeft() && isVerifyingPrivateOwner()) {
        await waitForPrivateOwnerVerification(getPrivateStorageEpoch(), controller.signal);
      }
      if (!active()) return;
      addHeroToLibrary(template.id, result.hero, 'ai');
      setHero(result.hero, askedFor);
      setJustDrawn(true);
      reportGameRemixResult('hero_ai_generate', game, result.durationMs, 'success', result.model);
    } catch (error) {
      const reason = error instanceof HeroDrawError ? error.reason : 'failed';
      const stopped = reason === 'cancelled' || controller.signal.aborted;
      reportGameRemixResult('hero_ai_generate', game, Date.now() - startedAtRef.current, stopped ? 'unavailable' : 'failure', model.id);
      // The submit request does not take the stop signal, so a refusal can still come back after Stop.
      if (stopped || stale()) return;
      // A balance refusal shows the Super Agent's top-up card (the plan itself already passed the check above);
      // too many drawings at once is a plain notice, there is nothing to buy.
      const refusal = detectMonetizationGateFromError(error as { status?: number; code?: string; message?: string });
      // Only the OpenDesign account can be topped up here; a balance refusal from the player's own provider key is a plain failure.
      if (refusal?.kind === 'balance' && model.provider === 'account') { showGate('top_up'); return; }
      if (refusal?.kind === 'concurrency') { showFailure('concurrency'); return; }
      showFailure(reason === 'timeout' ? 'timeout' : 'failed');
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        verifyRun.current = null;
      }
      if (!stale()) setDrawing(current => (current === 'busy' ? 'idle' : current));
    }
  }, [game, gameId, look.ai, look.name, setHero, showFailure, showGate, t, template.heroAi?.subject, template.heroAi?.view, template.id]);

  const failureText = failure && t(failure === 'timeout' ? 'This is taking too long. Try again in a moment.'
    : failure === 'no_model' ? 'No image model is available. Check your account or model settings.'
      : failure === 'concurrency' ? 'Another drawing is still running. Try again when it finishes.'
        : 'Could not draw this hero. Try again.');

  const options: Array<{ key: string; hero?: string; label: string; kind: 'default' | 'preset' | 'upload' | 'ai' }> = [
    { key: 'default', label: t('Original hero'), kind: 'default' },
    ...(skin?.heroes ?? []).map(item => ({ key: item.id, hero: item.src, label: t(item.name), kind: 'preset' as const })),
    ...library.map(item => ({ key: item.id, hero: item.src, label: t(item.kind === 'ai' ? 'Drawn with AI' : 'Your picture'), kind: item.kind })),
  ];
  if (selection.hero && !options.some(item => item.hero === selection.hero)) {
    options.push({ key: 'saved-hero', hero: selection.hero, label: t('Your picture'), kind: 'upload' });
  }

  // A game whose replaceable picture is not a hero names it ("Put your own block in" / 换成我的方块).
  const sectionTitle = template.heroNoun ? t('Put your own {noun} in', { noun: t(template.heroNoun) }) : t('Put your own hero in');

  return (
    <section className="om-remix-section" data-testid="remix-hero">
      <header>
        <RiUser3Line size={15} />
        <strong>{sectionTitle}</strong>
      </header>
      <p className="om-remix-hint">{template.heroNoun
        ? t('Tap a {noun} and it swaps in right away. Upload your own, or have one drawn.', { noun: t(template.heroNoun) })
        : t('Tap a hero and it swaps in right away. Upload your own, or have one drawn.')}</p>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        data-testid="remix-hero-file"
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          setUploadFailed(false);
          const askedFor = gameId;
          void heroDataUrl(file).then(hero => {
            reportGameRemixClick('swap_hero', game ?? gameId, 'picture');
            addHeroToLibrary(template.id, hero, 'upload');
            setHero(hero, askedFor);
          }).catch(() => setUploadFailed(true));
        }}
      />
      <div className="om-remix-heroes" role="radiogroup" aria-label={sectionTitle}>
        {options.map((option, index) => {
          const active = (selection.hero ?? undefined) === option.hero;
          const publication = gameId === template.id ? template.templatePublicationId : undefined;
          const src = option.hero ? heroPreviewUrl(gameId, option.hero, publication) : look.hero ? heroPreviewUrl(gameId, look.hero, publication) : null;
          return (
            <Button
              key={option.key}
              variant="plain"
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={option.label}
              title={option.label}
              className="om-remix-hero"
              data-active={active || undefined}
              data-hero={option.key}
              data-kind={option.kind}
              onClick={() => {
                if (active) return;
                reportGameRemixClick('hero_option', game ?? gameId, option.kind, index + 1);
                setHero(option.hero);
              }}
            >
              {src ? <img src={src} alt="" decoding="async" /> : <RiUser3Line size={18} />}
            </Button>
          );
        })}
        <Button variant="plain" type="button" className="om-remix-hero" data-action="upload" data-testid="remix-hero-upload" aria-label={t('Upload a picture')} title={t('Upload a picture')} onClick={() => fileRef.current?.click()}>
          <RiUpload2Line size={18} />
          <small>{t('Upload')}</small>
        </Button>
        {ai && (
          <Popover
            open={aiOpen}
            onOpenChange={next => {
              if (next && !aiOpen) reportGameRemixClick('hero_ai_open', game ?? gameId);
              changeOpen(next);
            }}
            side="left"
            align="start"
            aria-label={t('Draw with AI')}
            className="om-remix-hero-popover"
            trigger={(
            <Button
              variant="plain"
              type="button"
              className="om-remix-hero"
              data-action="ai"
              data-active={aiOpen || undefined}
              data-testid="remix-hero-ai"
              aria-expanded={aiOpen}
              aria-label={t('Draw with AI')}
              title={t('Draw with AI')}
            >
              <RiSparklingFill size={18} />
              <small>{t('Draw with AI')}</small>
            </Button>
            )}
          >
            <div className="om-remix-hero-ai" data-testid="remix-hero-ai-panel">
              <div className="om-remix-hero-ai-head">
                <strong>{t('Draw with AI')}</strong>
                <Button variant="plain" className="om-nav-item" aria-label={t('Close')} data-testid="remix-hero-ai-close" onClick={() => changeOpen(false)}><RiCloseLine size={16} /></Button>
              </div>
              {gate ? (
                <div className="om-remix-hero-gate" data-testid="remix-hero-gate" data-gate={gate}>
                  <blockquote>{prompt.trim()}</blockquote>
                  {/* The Super Agent's own cards: same copy, same sign-in / plans / top-up flow, same tracking. */}
                  <RemixGateCard
                    key={`${gate}:${gateRound}`}
                    gate={gate}
                    cardId={`game-remix-hero-${gate}`}
                    handoffKey={`game-remix-hero:${gameId}:${gate}:${gateRound}`}
                    onResume={() => {
                      reportGameRemixResult('hero_ai_sign_in', game);
                      void start(prompt.trim());
                    }}
                    onOpenSettings={onOpenSettings}
                    onOpenAccount={onOpenAccount}
                    copy={gate === 'sign_in'
                      ? { title: t('Sign in to draw your hero with AI'), description: t('Drawing uses your account credits. It starts by itself once you are signed in.') }
                      : { description: t(gate === 'upgrade_go'
                        ? 'The Go plan does not include AI hero drawing. Upgrade to Plus and your hero is drawn right after.'
                        : 'The Free plan does not include AI hero drawing. Upgrade to Plus and your hero is drawn right after.') }}
                  />
                  <Button variant="plain" type="button" className="om-remix-link" data-testid="remix-hero-keep-current" onClick={() => { reportGameRemixClick('hero_ai_keep_current', game ?? gameId); setGate(null); changeOpen(false); }}>
                    <span>{t('Carry on with the pictures I have')}</span>
                  </Button>
                </div>
              ) : drawing !== 'idle' ? (
                <div className="om-remix-hero-progress" data-testid="remix-hero-drawing" role="status">
                  <p className="om-remix-notice">
                    <RiLoader4Line size={14} />
                    <span>{drawing === 'checking' ? t('Checking…') : t('Drawing your hero. About {seconds} seconds; keep playing meanwhile.', { seconds: HERO_AI_SECONDS })}</span>
                  </p>
                  {drawing === 'busy' && <p className="om-remix-hint">{t('Waited {seconds} s', { seconds: Math.max(0, Math.round((now - startedAtRef.current) / 1000)) })}</p>}
                  <Button variant="plain" type="button" className="om-remix-link" data-testid="remix-hero-cancel" onClick={stopRun}>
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
                    maxLength={120}
                    placeholder={t('Describe your hero')}
                    aria-label={t('Describe your hero')}
                    data-testid="remix-hero-prompt"
                    onChange={event => setPrompt(event.target.value)}
                  />
                  <div className="om-remix-chips">
                    {EXAMPLES.map(example => (
                      <Button key={example} variant="plain" type="button" className="om-remix-chip" data-testid="remix-hero-example" onClick={() => setPrompt(t(example))}>
                        {t(example)}
                      </Button>
                    ))}
                  </div>
                  <Button size="sm"
                    variant="ghost"
                    className="om-button h-auto om-remix-primary"
                    data-primary
                    data-testid="remix-hero-generate"
                    disabled={!prompt.trim()}
                    onClick={() => {
                      reportGameRemixClick('hero_ai_generate', game ?? gameId);
                      if (onAskAgent) {
                        onAskAgent(prompt.trim());
                        setPrompt('');
                        changeOpen(false);
                        return;
                      }
                      void start(prompt.trim());
                    }}
                  >
                    <RiSparklingFill size={15} /><span>{t('Draw my hero')}</span>
                  </Button>
                  <p className="om-remix-hint">{onAskAgent
                    ? t('The Agent draws it in this game\'s conversation with your account\'s AI credits.')
                    : t('About {seconds} seconds each. Needs sign-in and a plan with AI media.', { seconds: HERO_AI_SECONDS })}</p>
                  {failure && (
                    <p className="om-remix-notice" data-tone="error" role="alert" data-testid="remix-hero-failed">
                      {failureText}
                    </p>
                  )}
                </>
              )}
            </div>
          </Popover>
        )}
      </div>
      {uploadFailed && <p className="om-remix-notice" data-tone="error" role="alert">{t('Could not read this picture. Try a PNG or JPG.')}</p>}

      {drawing === 'busy' && !aiOpen && (
        <p className="om-remix-notice" data-testid="remix-hero-drawing-inline" role="status">
          <RiLoader4Line size={14} />
          <span>{t('Drawing your hero. About {seconds} seconds; keep playing meanwhile.', { seconds: HERO_AI_SECONDS })}</span>
        </p>
      )}
      {missed && !aiOpen && (gate || failure) && (
        <p className="om-remix-notice" data-tone={failure ? 'error' : undefined} role="alert" data-testid="remix-hero-missed">
          {failure ? <RiErrorWarningLine size={14} /> : <RiInformationLine size={14} />}
          <span>{failure ? failureText : t('One more step before your hero is drawn. Open Draw with AI to continue.')}</span>
        </p>
      )}
      {justDrawn && (
        <p className="om-remix-notice" data-tone="success" data-testid="remix-hero-drawn">
          <RiCheckLine size={14} />
          <span>{t('Your new hero is in the game and stays among your heroes.')}</span>
        </p>
      )}
    </section>
  );
}
