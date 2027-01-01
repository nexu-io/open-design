// Decides whether a game in the viewer gets the remix panel, and plays remix-aware games with the
// player's look, numbers and hero picture applied. A template that declares no looks, and any game
// that is not a remix copy, render unchanged.
import { getCachedCloudDisklessMode, getCloudAuthHint, useCloudAccountEpoch, useIsKnownCloudGuest, usePrivateCacheEpoch } from '../utils/cloudRuntime';
import { gameFetch, gameResourceUrl } from '../gameHostBoundary/api';
import { getPrivateCacheEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch } from '../motion/swrCache';
import { resolveGameCloudTarget } from './gamePublish/gamePublishEntry';
import { GameStageOverrideContext } from '../motion/game/gameStageOverride';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { getMotionSignedIn } from '../motion/trackingContext';
import { gameApi, isIsolatedGameFrame, resolveGameFrameUrl } from '../motion/game/gameCatalogRuntime';
import {
  allParams, baseSkinId, buildRemixCustomization, defaultSelection, flushPendingRemixSaves, hasPendingRemixSaves,
  getRemixState, hydrateGameCopyFromServer, isOriginalSelection, lookFor, persistGameCopy, playQuery, readRemixSpec, remixEditRevision,
  remixSaveAttempt, setAiThemeThumb, setPendingMakeMine, setSkinSelection, updateGameCopy,
  useRemixState, type GameRemixEvent, type GameSkinSelection, type GameSkinTemplate,
} from '../motion/game/gameSkins';
import { remixTemplateFor } from '../motion/game/gameSkinTemplates';
import { REMIX_HOST_QUERY_PARAM } from '../../../shared/game-remix-inject';
import { partFit } from '../motion/game/themeDrawing';
import { reportGameRemixClick, reportGameRemixResult, reportGameRemixShown } from '../motion/game/gameTracking';
import type { GameCard, GameCustomization } from '../../../shared/game-contract';
import type { SuperAgentActionCard, SuperAgentArtifact } from '../../../shared/super-agent';
import { GameRemixPanel } from './GameRemixPanel';
import { useGameReplayGuard } from './GameReplayGuard';
import { RiErrorWarningLine, RiLoader4Line } from 'open-design-ui/icons';

export type GameRemixOverrides = GameCustomization;

/**
 * Plays a remix-aware game. The look and the numbers at load time travel in the URL; later number and
 * hero changes are posted to the running game, so it never restarts for them.
 */
export function GameRemixFrame({ gameId, title, template, selection, revision, selectedRevision, reloadKey, audio, autoStart, paused, onEvent, ownHeroFile }: {
  /** The Agent redrew the hero in this game's own files: a drawn theme's hero is not posted over it. */
  ownHeroFile?: boolean;
  /** Freezes the round, e.g. while the Agent works on this copy, so the clock does not run out meanwhile. */
  paused?: boolean;
  /** Skip the game's own start screen: the player was already playing or just changed something in the panel. */
  autoStart?: boolean;
  /** The Studio's sound setting, passed on to the game like the ordinary preview does. */
  audio?: { muted: boolean; volume: number };
  /** The game whose own files are played: the template during a trial, the copy afterwards. */
  gameId: string;
  title: string;
  template: GameSkinTemplate;
  selection: GameSkinSelection;
  revision: string;
  selectedRevision?: string;
  reloadKey: number;
  onEvent?: (event: GameRemixEvent, sinceLoadMs: number) => void;
}) {
  const { t } = useI18n();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const remix = useRemixState();
  const [retry, setRetry] = useState(0);
  // A drawn theme plays on the original look's files with its pictures swapped in live, so it never reloads the game.
  const accountEpoch = usePrivateCacheEpoch();
  const privatePreviewEpoch = gameId === template.id ? 0 : accountEpoch;
  const cloudGuest = useIsKnownCloudGuest();
  const privatePreviewBlocked = gameId !== template.id && cloudGuest;
  const loadKey = `${privatePreviewEpoch}|${gameId}|${baseSkinId(template, selection.skinId)}|${revision}|${selectedRevision}|${template.templatePublicationId}|${reloadKey}|${retry}`;
  const path = useMemo(() => {
    const query = playQuery(template, selection);
    return gameResourceUrl(`/motion-api/games/${encodeURIComponent(gameId)}/play/index.html?${query ? `${query}&` : ''}${getCachedCloudDisklessMode() ? 'updatedAt' : 'rev'}=${encodeURIComponent(revision || String(reloadKey))}&r=${reloadKey}.${retry}&omViewportGuard=1&audioBridge=1&${REMIX_HOST_QUERY_PARAM}=1`);
    // Numbers changed after load are posted to the running game instead of reloading it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey]);
  const [frame, setFrame] = useState<{ key: string; url: string | null; failed?: boolean }>({ key: '', url: null });
  const loadedAtRef = useRef(0);

  useEffect(() => {
    if (privatePreviewBlocked) return;
    let live = true;
    loadedAtRef.current = performance.now();
    const options = {
      kind: (gameId === template.id ? 'template' : 'project') as 'template' | 'project',
      templatePublicationId: gameId === template.id ? template.templatePublicationId : undefined,
      cacheVersion: revision || undefined,
      revision: selectedRevision,
      forceRefresh: retry > 0,
    };
    const resolved = getCachedCloudDisklessMode() || template.templatePublicationId
      ? resolveGameFrameUrl(gameId, path, options)
      : gameFetch(path).then(res => res.ok ? resolveGameFrameUrl(gameId, path) : Promise.reject(new Error(String(res.status))));
    resolved
      .then(url => { if (live) setFrame({ key: loadKey, url }); })
      .catch(error => {
        if (!live) return;
        if (gameId === template.id && error?.name === 'AbortError' && accountEpoch !== getPrivateCacheEpoch()) {
          setRetry(value => value + 1);
          return;
        }
        setFrame({ key: loadKey, url: null, failed: true });
      });
    return () => { live = false; };
  }, [gameId, loadKey, path, retry, revision, selectedRevision, template.id, template.templatePublicationId, privatePreviewBlocked]);

  const post = useCallback((message: Record<string, unknown>) => {
    try { iframeRef.current?.contentWindow?.postMessage(message, '*'); } catch { /* frame is gone */ }
  }, []);
  const params = allParams(template, selection);
  const paramsKey = JSON.stringify(params);
  const look = lookFor(template, selection.skinId, remix.aiThemes, gameId);
  const themeAssets = useMemo(() => {
    const assets = look.ai?.assets ?? look.images;
    if (!assets || !ownHeroFile || !template.heroAsset) return assets;
    const { [template.heroAsset]: _hero, ...rest } = assets;
    return rest;
  }, [look.ai?.assets, look.images, ownHeroFile, template.heroAsset]);
  const heroFit = partFit(template.themeAi?.parts.find(part => part.asset === template.heroAsset));
  const liveRef = useRef({ params, hero: selection.hero, heroAsset: template.heroAsset, themeAssets, onEvent, audio, autoStart, paused });
  liveRef.current = { params, hero: selection.hero, heroAsset: template.heroAsset, themeAssets, onEvent, audio, autoStart, paused };
  /** Every picture of the drawn theme, then the player's own hero on top of the theme's. */
  const postTheme = useCallback(() => {
    const current = liveRef.current;
    for (const [name, src] of Object.entries(current.themeAssets ?? {})) {
      const fit = partFit(template.themeAi?.parts.find(part => part.asset === name));
      if (name !== current.heroAsset || !current.hero) post({ type: 'og-asset', name, src, fit });
    }
    if (current.hero && current.heroAsset) post({ type: 'og-asset', name: current.heroAsset, src: current.hero, fit: heroFit });
  }, [heroFit, post, template.themeAi]);
  useEffect(() => { post({ type: paused ? 'og-pause' : 'og-resume' }); }, [paused, post]);
  const postAudio = useCallback(() => {
    const current = liveRef.current.audio;
    if (current) post({ type: 'om:preview-audio', muted: current.muted, volume: current.volume });
  }, [post]);
  useEffect(() => { postAudio(); }, [audio?.muted, audio?.volume, postAudio]);

  useEffect(() => { post({ type: 'og-tune', params: liveRef.current.params }); }, [paramsKey, post]);
  // Going back to the look's own hero posts that file again (freshly, in case the Agent redrew it), so
  // the game keeps running either way. A drawn theme's hero is a data URL and is posted as it is.
  const ownHero = ownHeroFile ? template.skins[0]?.hero ?? (template.heroAsset ? `assets/${template.heroAsset}.png` : undefined) : look.hero;
  const hadHeroRef = useRef(Boolean(selection.hero));
  useEffect(() => {
    if (!template.heroAsset) return;
    if (selection.hero) post({ type: 'og-asset', name: template.heroAsset, src: selection.hero, fit: heroFit });
    else if (hadHeroRef.current && ownHero) post({ type: 'og-asset', name: template.heroAsset, fit: heroFit, src: ownHero.startsWith('data:') ? ownHero : `${ownHero}?t=${Date.now()}` });
    hadHeroRef.current = Boolean(selection.hero);
  }, [heroFit, ownHero, post, selection.hero, template.heroAsset]);
  // Moving onto a drawn theme posts its pictures; moving off one (onto the original, which needs no reload)
  // puts the original files back.
  const shownThemeRef = useRef<Record<string, string> | undefined>(undefined);
  useEffect(() => {
    const previous = shownThemeRef.current;
    shownThemeRef.current = themeAssets;
    if (themeAssets) { postTheme(); return; }
    if (!previous) return;
    for (const name of Object.keys(previous)) {
      if (name === template.heroAsset && selection.hero) continue;
      const part = template.themeAi?.parts.find(item => item.asset === name);
      post({ type: 'og-asset', name, src: `${part?.file ?? `assets/${name}.png`}?t=${Date.now()}`, fit: partFit(part) });
    }
    // The ready handler of a reloaded frame posts nothing for the original: only a live switch gets here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [themeAssets, postTheme]);
  // The theme's card shows a frame of the game playing it: asked for once its pictures are in.
  const themeId = look.ai?.id;
  const needsShot = Boolean(look.ai && look.ai.thumbFrom !== 'game');
  useEffect(() => {
    if (!themeId || !needsShot) return;
    const request = `${themeId}:${Date.now()}`;
    const onShot = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; id?: unknown; src?: unknown } | null;
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow || data?.type !== 'og-snapshot' || data.id !== request) return;
      if (typeof data.src === 'string' && data.src.startsWith('data:image/')) setAiThemeThumb(themeId, data.src);
    };
    window.addEventListener('message', onShot);
    // Long enough for the pictures to decode and a few frames to be drawn with them; asked again in case the
    // frame was still loading. A game without `og-snapshot` never answers and the stand-in thumbnail stays.
    const timers = [1500, 4000, 8000].map(delay => window.setTimeout(() => post({ type: 'og-snapshot', id: request, width: 320, height: 180 }), delay));
    return () => { timers.forEach(timer => window.clearTimeout(timer)); window.removeEventListener('message', onShot); };
  }, [needsShot, post, themeId, loadKey]);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as (GameRemixEvent & { type?: unknown }) | null;
      if (data?.type === 'om:audio-guard-ready') { postAudio(); return; }
      if (!data || data.type !== 'og-state' || typeof data.event !== 'string') return;
      if (data.event === 'ready') {
        // The game just started: hand it everything the player has set so far.
        const current = liveRef.current;
        post({ type: 'og-tune', params: current.params });
        postTheme();
        postAudio();
        if (current.paused) post({ type: 'og-pause' });
        // A reload caused by the player's own change should not park them on the start screen again.
        if (current.autoStart && data.mode === 'menu') post({ type: 'og-start' });
      }
      liveRef.current.onEvent?.(data, Math.round(performance.now() - loadedAtRef.current));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [post, postAudio, postTheme]);

  if (frame.key === loadKey && frame.failed) {
    return (
      <div className="om-remix-frame-state" role="alert">
        <RiErrorWarningLine size={22} />
        <p>{t('Could not load this theme.')}</p>
        <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => setRetry(v => v + 1)}>{t('Retry')}</Button>
      </div>
    );
  }
  if (privatePreviewBlocked || frame.key !== loadKey || !frame.url) {
    return <div className="om-remix-frame-state" aria-busy="true"><RiLoader4Line size={22} /></div>;
  }
  return (
    <iframe
      key={loadKey}
      ref={iframeRef}
      className="om-remix-frame"
      title={title}
      data-testid="game-skin-frame"
      data-skin={selection.skinId}
      src={frame.url}
      sandbox={`allow-scripts allow-forms allow-pointer-lock allow-popups allow-modals${isIsolatedGameFrame(frame.url) ? ' allow-same-origin' : ''}`}
      allow="fullscreen; gamepad; autoplay; clipboard-write"
    />
  );
}

/** Matches the stylesheet's breakpoint where the panel stacks under the game. */
const REMIX_STACKED_QUERY = '(max-width: 900px)';
const REMIX_STACKED_PANE_WIDTH = 820;

export function GameRemixHost({
  artifact, isTrial, previewing, annotating, gameMeta, templateGame: trialTemplateGame, templateCatalog, orientation, canRemix, reloadKey, audio, feedRail,
  onMakeMine, onSendPrompt, onShare, onSignIn, onOpenCardSettings, onNotify, children,
}: {
  artifact: SuperAgentArtifact;
  gameMeta?: GameCard | null;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  isTrial: boolean;
  /** False while the code or trailer view is on screen. */
  previewing: boolean;
  /** The annotation overlay belongs to the ordinary game view, so that view takes over while it is on. */
  annotating?: boolean;
  /** The template card when the game on screen is a built-in template trial. */
  templateGame?: GameCard;
  /** Built-in template cards, so a remix copy's panel and reports are attributed to the template it came from. */
  templateCatalog?: readonly GameCard[];
  orientation?: GameCard['orientation'];
  canRemix: boolean;
  reloadKey: number;
  audio?: { muted: boolean; volume: number };
  /** True when the game view is the feed stage with its side rail; the remix picture then goes inside it. */
  feedRail?: boolean;
  /** Copies the trial with these choices; `firstPrompt` is then sent to the new copy's conversation. */
  onMakeMine?: (overrides: GameRemixOverrides, firstPrompt?: string) => void | Promise<GameCard | null | void>;
  onSendPrompt?: (prompt: string) => void | Promise<unknown>;
  onShare?: () => void;
  onSignIn?: () => void;
  onOpenCardSettings?: (card: SuperAgentActionCard, target: 'account' | 'api_key') => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const remix = useRemixState();
  const gameId = artifact.projectId || (artifact.id.startsWith('game:') ? artifact.id.slice('game:'.length).split('@')[0] : '');
  const cloud = getCachedCloudDisklessMode();
  const accountEpoch = useCloudAccountEpoch();
  const scope = cloud ? getPrivateSwrIdentity() : null;
  const selectedRevision = resolveGameCloudTarget(artifact)?.revision;
  const metadata = !isTrial && gameMeta?.source === 'mine' && gameMeta.id === gameId ? gameMeta : null;
  const ownedShelfId = cloud && metadata?.remixOf && getCloudAuthHint() !== 'guest' ? metadata.shelfProjectId : undefined;
  // The Agent saved its drawing to the copy's remix settings: read them again once its turn is over.
  const drawnAt = remix.agentEdits[gameId]?.kind === 'draw' ? remix.agentEdits[gameId]?.finishedAt : undefined;
  // Refreshing the same workspace must not unmount the picker while it is drawing.
  const openKey = JSON.stringify([scope, scope ? getPrivateStorageEpoch() : accountEpoch, gameId, ownedShelfId, selectedRevision, reloadKey, drawnAt]);
  const [loaded, setLoaded] = useState<{ key: string; game: GameCard } | null>(null);
  const feedbackRef = useRef({ onNotify, t });
  feedbackRef.current = { onNotify, t };

  useEffect(() => {
    setLoaded(current => current?.key === openKey ? current : null);
    if (!ownedShelfId) return;
    let active = true;
    const storageEpoch = getPrivateStorageEpoch();
    const isCurrent = () => active && isCurrentPrivateStorageEpoch(storageEpoch) && scope === getPrivateSwrIdentity() && getCloudAuthHint() !== 'guest';
    const open = async () => {
      if (hasPendingRemixSaves(gameId)) await flushPendingRemixSaves(gameId).catch(() => undefined);
      if (!isCurrent()) return;
      const attempt = remixSaveAttempt(gameId);
      const game = await gameApi.remixState(gameId);
      if (!isCurrent() || game.source !== 'mine' || game.id !== gameId || game.shelfProjectId !== ownedShelfId || !game.shelfRevision) return;
      // Historical deliveries remain playable. Only this editor's own saves may advance a selected revision.
      if (selectedRevision && remixEditRevision(gameId, selectedRevision) !== game.shelfRevision) return;
      hydrateGameCopyFromServer(game, { openedAfter: attempt });
      setLoaded({ key: openKey, game });
    };
    void open().catch(error => {
      if (isCurrent()) feedbackRef.current.onNotify?.(error instanceof Error ? error.message : feedbackRef.current.t('Could not load game files'), 'error');
    });
    return () => { active = false; };
  }, [accountEpoch, gameId, openKey, ownedShelfId, scope, selectedRevision]);

  const shelfGame = loaded?.key === openKey ? loaded.game : null;
  const ownedGame = cloud ? shelfGame : metadata;
  const copy = ownedGame ? remix.copies[gameId] : undefined;
  const template = useMemo(() => {
    if (isTrial && trialTemplateGame) return readRemixSpec(trialTemplateGame);
    if (ownedGame?.remixOf && ownedGame.remix) {
      return readRemixSpec({ ...ownedGame, id: ownedGame.remixOf, templatePublicationId: ownedGame.remixOfPublicationId });
    }
    return cloud ? null : remixTemplateFor(isTrial ? gameId : copy?.templateId);
  }, [cloud, copy?.templateId, gameId, isTrial, ownedGame, trialTemplateGame]);
  const templateGame = trialTemplateGame ?? (cloud ? ownedGame : templateCatalog?.find(card => card.id === template?.id));
  const mode: 'trial' | 'copy' | null = !previewing || !gameId ? null
    : isTrial ? (template && canRemix ? 'trial' : null)
      : copy && (!cloud || template) ? 'copy' : null;

  const storedSelection: GameSkinSelection | null = !template ? null
    : mode === 'copy' ? { skinId: copy!.skinId, params: copy!.params, ...(copy!.hero ? { hero: copy!.hero } : {}) }
      : remix.selections[template.id] ?? defaultSelection(template);
  // While a slider is being dragged the game follows the thumb from this in-memory value; nothing is
  // stored until the thumb is let go (the slider's commit), so a drag is not one storage write per step.
  const [preview, setPreview] = useState<{ gameId: string; selection: GameSkinSelection } | null>(null);
  const selection = preview && preview.gameId === gameId && storedSelection ? preview.selection : storedSelection;
  const replayGuard = useGameReplayGuard(mode && template ? gameId : null, template && selection ? allParams(template, selection) : {});
  const replayBlocked = replayGuard.blocked;
  const [compare, setCompare] = useState<'mine' | 'original'>('mine');
  const [cleared, setCleared] = useState<GameRemixEvent | null>(null);
  const [makeState, setMakeState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [resumed, setResumed] = useState(false);
  // Wide panes: game, then this panel, then the feed's side rail at the far right. Narrow windows or split
  // panes (the panel stacks under the game) leave the rail where the feed puts it, docked beside the game.
  const [layoutEl, setLayoutEl] = useState<HTMLDivElement | null>(null);
  const [railSlot, setRailSlot] = useState<HTMLDivElement | null>(null);
  const [stacked, setStacked] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(REMIX_STACKED_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia?.(REMIX_STACKED_QUERY);
    const compute = () => {
      const paneWidth = layoutEl?.getBoundingClientRect().width ?? 0;
      const paneNarrow = paneWidth > 0 && paneWidth <= REMIX_STACKED_PANE_WIDTH;
      setStacked(Boolean(query?.matches) || paneNarrow);
    };
    compute();
    query?.addEventListener('change', compute);
    let observer: ResizeObserver | null = null;
    if (layoutEl && typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(compute);
      observer.observe(layoutEl);
    }
    return () => {
      query?.removeEventListener('change', compute);
      observer?.disconnect();
    };
  }, [layoutEl]);
  // DEV ONLY: `?remixSignedOut=1` on a dev server shows the signed-out path without signing out for real.
  const forcedSignedOut = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('remixSignedOut');
  const signedIn = !forcedSignedOut && (getCachedCloudDisklessMode() ? getCloudAuthHint() === 'authenticated' : getMotionSignedIn() === true);
  const pendingHere = mode === 'trial' && template ? remix.pendingMakeMine === template.id : false;

  // Once the player has changed something, the remix frame stays for this game, so going back to the
  // defaults is one more live change instead of a restart.
  const [engagedFor, setEngagedFor] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  useEffect(() => { setCompare('mine'); setMakeState('idle'); setResumed(false); setCleared(null); setPanelOpen(true); }, [gameId]);
  useEffect(() => {
    const request = remix.panelOpenRequest;
    if (request?.gameId === gameId && request.publicationId === template?.templatePublicationId) setPanelOpen(true);
  }, [gameId, remix.panelOpenRequest, template?.templatePublicationId]);
  useEffect(() => {
    if ((pendingHere && !signedIn) || resumed) setPanelOpen(true);
  }, [pendingHere, resumed, signedIn]);
  useEffect(() => { setCleared(null); }, [selection?.skinId, compare]);

  // Once the copy is handed to the Agent, the conversation carries every prompt and the panel steps aside.
  // A finished drawing is part of the remix settings, so the panel comes back to show it.
  const handedToAgent = mode === 'copy' && Boolean(remix.agentEdits[gameId]) && drawnAt === undefined;
  const inFeed = Boolean(feedRail) && mode === 'trial';
  const showPanel = !handedToAgent && (!inFeed || panelOpen);
  const panelVisible = Boolean(showPanel && (mode === 'copy' || (mode === 'trial' && template && selection)));
  const shownRef = useRef<string | null>(null);
  useEffect(() => {
    if (!panelVisible || shownRef.current === `${mode}:${gameId}`) return;
    shownRef.current = `${mode}:${gameId}`;
    reportGameRemixShown(templateGame ?? gameId);
  }, [gameId, mode, panelVisible, templateGame]);

  const backfilled = useRef(new Set<string>());
  useEffect(() => {
    if (cloud || !metadata) return;
    if (metadata.remixState || !copy) {
      hydrateGameCopyFromServer(metadata);
    } else if (copy && template && !backfilled.current.has(gameId) && !isOriginalSelection(template, copy)) {
      backfilled.current.add(gameId);
      void persistGameCopy(metadata, buildRemixCustomization(template, copy, { agentHero: copy.agentHero, copyId: gameId }))
        .catch(error => feedbackRef.current.onNotify?.(error.message, 'error'));
    }
  }, [cloud, copy, gameId, metadata, template]);

  // `firstPrompt`: a request for the copy's Agent (AI drawing from the trial); across sign-in it waits with the pick.
  const runMakeMine = useCallback(async (firstPrompt?: string) => {
    if (!template || !selection || !onMakeMine || replayBlocked) return;
    setMakeState('busy');
    setPendingMakeMine(null);
    try {
      const created = await onMakeMine(buildRemixCustomization(template, selection), firstPrompt);
      setMakeState(created === null ? 'error' : 'idle');
    } catch {
      setMakeState('error');
    }
  }, [onMakeMine, replayBlocked, selection, template]);

  // Sign-in finished while "make it mine" was waiting: continue with the same look and numbers.
  useEffect(() => {
    if (!pendingHere || makeState === 'busy' || replayBlocked || replayGuard.discovering) return;
    if (signedIn) {
      setResumed(true);
      void runMakeMine(remix.pendingFirstPrompt ?? undefined);
      return;
    }
    const timer = window.setInterval(() => {
      if (!forcedSignedOut && (getCachedCloudDisklessMode() ? getCloudAuthHint() === 'authenticated' : getMotionSignedIn() === true)) {
        window.clearInterval(timer);
        setResumed(true);
        void runMakeMine(getRemixState().pendingFirstPrompt ?? undefined);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [forcedSignedOut, makeState, pendingHere, remix.pendingFirstPrompt, replayBlocked, replayGuard.discovering, runMakeMine, signedIn]);

  const touchedNow = Boolean(mode && template && selection && !isOriginalSelection(template, selection));
  useEffect(() => { if (touchedNow) setEngagedFor(gameId); }, [gameId, touchedNow]);

  const heldRevision = useRef({ key: '', revision: '' });
  // Set once the player starts a round or changes anything in the panel; from then on reloads skip the start screen.
  const inPlayRef = useRef(false);
  const readyReportedRef = useRef<string | null>(null);
  const handleEvent = useCallback((event: GameRemixEvent, sinceLoadMs: number) => {
    if (event.event === 'ready') {
      const key = `${gameId}:${selection?.skinId}`;
      if (readyReportedRef.current !== key) {
        readyReportedRef.current = key;
        reportGameRemixResult('remix_ready', templateGame ?? gameId, sinceLoadMs);
      }
    } else if (event.event === 'level_clear') {
      reportGameRemixResult('level_clear', templateGame ?? gameId);
      setCleared(event);
    } else if (event.event === 'level_start') {
      inPlayRef.current = true;
      setCleared(null);
    }
  }, [gameId, selection?.skinId, templateGame]);

  // A copy handed off with no theme or number changed still plays in the ordinary preview, which the remix
  // frame's og-pause does not reach: hold that very game (same iframe, round kept) while the turn runs.
  const stageRef = useRef<HTMLDivElement>(null);
  // Same conditions as below (the hook has to run before the early return).
  const holdOrdinary = (() => {
    if (mode !== 'copy') return false;
    const edit = remix.agentEdits[gameId];
    if (!edit || edit.finishedAt) return false;
    const changed = Boolean(template && selection && !isOriginalSelection(template, selection)) || engagedFor === gameId;
    return !(template && selection && !annotating && changed);
  })();
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !holdOrdinary) return;
    const path = `/games/${encodeURIComponent(gameId)}/play/`;
    const frames = () => [...stage.querySelectorAll('iframe')].filter(frame => (frame.getAttribute('src') ?? '').includes(path));
    const tell = (type: 'og-pause' | 'og-resume') => frames().forEach(frame => { try { frame.contentWindow?.postMessage({ type }, '*'); } catch { /* gone */ } });
    tell('og-pause');
    // The game reloads (or loads late): hold it again once it is there.
    const onLoad = (event: Event) => { if (frames().includes(event.target as HTMLIFrameElement)) (event.target as HTMLIFrameElement).contentWindow?.postMessage({ type: 'og-pause' }, '*'); };
    stage.addEventListener('load', onLoad, true);
    return () => { stage.removeEventListener('load', onLoad, true); tell('og-resume'); };
  }, [gameId, holdOrdinary]);

  if (!mode) return <>{children}</>;

  const agentWorking = handedToAgent && !remix.agentEdits[gameId]?.finishedAt;
  // The comparison belongs to the panel; without the panel the copy itself is always what plays.
  const showOriginal = mode === 'copy' && !handedToAgent && compare === 'original' && Boolean(template);
  const touched = Boolean(template && selection && !isOriginalSelection(template, selection));
  const engaged = touched || engagedFor === gameId;
  // Until the player changes something, the ordinary game view stays (with its feed controls and tools);
  // the first change swaps in the remix frame, which then follows every later change without a reload.
  const remixFrame = Boolean(template && selection && !annotating && (showOriginal || engaged));
  // Like the ordinary preview, a new revision from the Agent waits for the player's own reload, so a
  // game in progress is never torn down under them.
  const latestRevision = artifact.playableRevision || artifact.revision || '';
  const revisionKey = `${gameId}|${reloadKey}`;
  if (heldRevision.current.key !== revisionKey) heldRevision.current = { key: revisionKey, revision: latestRevision };
  const revision = heldRevision.current.revision;

  // In the trial the feed stage keeps its side rail and only its picture is swapped for the remix frame.
  const frameNode = remixFrame && template && selection ? (
      <GameRemixFrame
        // The original side of the comparison plays the template's own untouched files.
        gameId={showOriginal ? template.id : gameId}
        title={artifact.title}
        template={template}
        selection={showOriginal ? defaultSelection(template) : selection}
        revision={showOriginal ? '' : revision}
        selectedRevision={showOriginal ? undefined : ownedGame?.shelfRevision || selectedRevision}
        reloadKey={reloadKey}
        audio={audio}
        autoStart={inPlayRef.current}
        paused={agentWorking}
        onEvent={showOriginal ? undefined : handleEvent}
        ownHeroFile={!showOriginal && mode === 'copy' && Boolean(copy?.agentHero)}
      />
  ) : null;

  const handleMakeMine = (firstPrompt?: string) => {
    if (!template || makeState === 'busy' || replayBlocked) return;
    reportGameRemixClick('make_mine', templateGame ?? gameId, selection?.skinId);
    if (!signedIn) {
      setPendingMakeMine(template.id, firstPrompt);
      return;
    }
    void runMakeMine(firstPrompt);
  };

  const reskinToggle = inFeed && template && !handedToAgent
    ? { open: panelOpen, onToggle: () => setPanelOpen(open => !open) }
    : undefined;

  return (
    <div ref={setLayoutEl} className="om-remix-layout" data-testid="game-remix-layout" data-mode={mode}>
      <div ref={stageRef} className="om-remix-stage" data-skinned={(remixFrame && !inFeed) || undefined} data-orientation={template?.orientation ?? orientation ?? 'landscape'}>
        {/* Always wrapped, so the feed stage is not remounted when the remix picture takes over. */}
        {frameNode && !inFeed ? frameNode : (
          <GameStageOverrideContext.Provider value={inFeed ? { stage: frameNode, railTarget: stacked ? null : railSlot, reskin: reskinToggle } : null}>{children}</GameStageOverrideContext.Provider>
        )}
        {mode === 'copy' && template && !handedToAgent && !annotating && (
          <span className="om-remix-stage-tag" data-testid="remix-stage-tag">{t(compare === 'original' ? 'Original version' : 'My version')}</span>
        )}
      </div>
      {showPanel && (
        <GameRemixPanel
          mode={mode}
          game={templateGame ?? null}
          gameId={gameId}
          title={artifact.title}
          template={template}
          selection={selection}
          replayGuard={replayGuard}
          cleared={cleared}
          onPreviewSelection={next => { inPlayRef.current = true; setCompare('mine'); setPreview({ gameId, selection: next }); }}
          onChangeSelection={next => {
            setPreview(null);
            if (!template) return;
            inPlayRef.current = true;
            setCompare('mine');
            if (mode === 'copy' && ownedGame) {
              const agentHero = Boolean(copy?.agentHero && copy.skinId === next.skinId && !next.hero);
              backfilled.current.add(gameId);
              const customization = buildRemixCustomization(template, next, { agentHero, copyId: gameId });
              updateGameCopy(gameId, next);
              void persistGameCopy(ownedGame, customization)
                .catch(error => onNotify?.(error.message, 'error'));
            } else {
              setSkinSelection(template.id, next);
            }
          }}
          resumedAfterSignIn={resumed && makeState !== 'error'}
          makeMineState={pendingHere && !signedIn ? 'needs-sign-in' : makeState}
          onMakeMine={handleMakeMine}
          drawWithAgent={cloud}
          account={{ signedIn, onSignIn, onOpenCardSettings }}
          compare={compare}
          onCompare={side => { inPlayRef.current = true; setCompare(side); }}
          canCompare={Boolean(template)}
          onSendPrompt={onSendPrompt}
          onShare={onShare}
        />
      )}
      {inFeed && !stacked && <div ref={setRailSlot} className="om-remix-rail-slot" data-testid="remix-rail-slot" />}
    </div>
  );
}
