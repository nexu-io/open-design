import {
  forwardRef, useCallback, useEffect, useEffectEvent, useImperativeHandle, useMemo, useRef, useState,
  type CSSProperties,
} from 'react';
import { Button } from 'open-design-ui/button';
import { Slider } from 'open-design-ui/slider';
import RiPlayFill from 'open-design-ui/icons/play-fill';
import RiPauseFill from 'open-design-ui/icons/pause-fill';
import RiVolumeMuteFill from 'open-design-ui/icons/volume-mute-fill';
import RiVolumeUpFill from 'open-design-ui/icons/volume-up-fill';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiArrowGoBackLine from 'open-design-ui/icons/arrow-go-back-line';
import RiGitBranchLine from 'open-design-ui/icons/git-branch-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiShareForwardLine from 'open-design-ui/icons/share-forward-line';
import { getInteractivePlayerCopy } from '@/i18n/interactive-player';
import { getInteractiveShareCopy } from '@/i18n/interactive-share';
import { createPlaySession, getSpoilerSafeTree, getStoryEdges, getVisibleChoices, restoreSave, serializeSave, stepPlaySession } from '@shared/interactive-engine';
import type { InteractiveStoryDocument, PlayAction, PlaySessionState, StoryVariableMap } from '@shared/interactive-types';
import { storyMediaUrl } from '@/api/interactive';
import { SelectDropdown } from '@/components/common/SelectDropdown';
import type { Preferences } from '@/store/preferences';
import { useAppStore } from '@/store/useAppStore';
import { PlayerStoryTreeModal } from './PlayerStoryTreeModal';
import { PlayableDecisionOverlay } from './PlayableDecisionOverlay';
import { LazyStyle } from '../common/LazyStyle';
import interactiveCss from './interactive.css?inline';

export interface InteractivePlayerProps {
  story: InteractiveStoryDocument;
  mode: 'player' | 'author_debug';
  initialStartNodeId?: string;
  initialVariables?: StoryVariableMap;
  sessionKey?: string;
  onSessionChange?: (session: PlaySessionState) => void;
  onExit?: () => void;
  onShare?: () => void;
  locale: 'zh-CN' | 'en-US';
}

export interface InteractivePlayerHandle {
  rewind: (nodeId: string) => void;
}

const row: CSSProperties = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--od-space-8)' };
const fill: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' };
const overlay: CSSProperties = { ...fill, display: 'grid', justifyItems: 'center', alignContent: 'safe center',
  background: 'var(--otv-stage-hud-bg)', color: 'var(--otv-stage-hud-text)', textAlign: 'center',
  gap: 'var(--od-space-12)', padding: 'var(--od-space-16)', overflow: 'auto', boxSizing: 'border-box' };
const bottomDockOverlay: CSSProperties = { position: 'absolute', inset: 'auto 0 0 0', maxHeight: '100%',
  display: 'grid', justifyItems: 'center', alignContent: 'safe end',
  background: 'linear-gradient(to top, var(--otv-stage-hud-bg) 0%, var(--otv-media-scrim) 58%, transparent 100%)',
  color: 'var(--otv-stage-hud-text)', textAlign: 'center', gap: 'var(--od-space-8)',
  padding: 'var(--od-space-32) var(--od-space-16) var(--od-space-16)', overflow: 'auto', boxSizing: 'border-box' };

function readSave(preferences: Preferences, storyId: string) {
  return preferences.get(`homeDraft.interactive.${storyId}`);
}

function loadPlayer({ story, mode, initialStartNodeId, initialVariables }: InteractivePlayerProps, preferences: Preferences) {
  const fresh = createPlaySession(story, { startNodeId: initialStartNodeId, initialVariables, autoStart: mode === 'author_debug' });
  if (mode === 'player') {
    try {
      const raw = readSave(preferences, story.id);
      if (raw) {
        const result = restoreSave(story, JSON.parse(raw));
        if (result.ok && result.session) return { session: result.session, resumed: true };
        return { session: fresh, issue: result.reason };
      }
    } catch {
      return { session: fresh, issue: 'invalid_format' };
    }
  }
  return { session: fresh };
}

function useFrameClock(running: boolean, identity: string, advance: (elapsed: number) => void) {
  const tick = useEffectEvent(advance);
  useEffect(() => {
    if (!running) return;
    let previous = performance.now();
    let frame = requestAnimationFrame(update);
    function update(now: number) {
      if (!document.hidden) tick(Math.max(0, now - previous));
      previous = now;
      frame = requestAnimationFrame(update);
    }
    return () => cancelAnimationFrame(frame);
  }, [running, identity]);
}

const PlayerSession = forwardRef<InteractivePlayerHandle, InteractivePlayerProps>(function PlayerSession(props, ref) {
  const { story, mode, onSessionChange, onExit, onShare, locale } = props;
  const copy = getInteractivePlayerCopy(locale);
  const shareCopy = getInteractiveShareCopy(locale);
  const preferences = useAppStore(state => state.preferences);
  const [initial] = useState(() => loadPlayer(props, preferences));
  const [session, setSession] = useState(initial.session);
  const current = useRef(session);
  const [resumed, setResumed] = useState(!!initial.resumed);
  const [saveError, setSaveError] = useState(false);
  const preservePrevious = useRef(!!initial.issue);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  const [tree, setTree] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [autoMuted, setAutoMuted] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [readyVisit, setReadyVisit] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [taps, setTaps] = useState(0);
  const tapsRef = useRef(0);
  const [elapsed, setElapsed] = useState(0);
  const timer = useRef(0);
  const [tailTimeMs, setTailTimeMs] = useState<number | null>(null);
  const tailTimeRef = useRef<number | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const node = story.nodes.find(item => item.id === session.currentNodeId);
  const { currentTimeMs, status } = session;
  const visit = `${session.currentNodeId}@${session.nodeSnapshots[session.currentNodeId]?.enteredAtSeq}`;
  const prompt = node?.events.find(event => event.id === session.activePromptEventId);
  const qte = status === 'awaiting_qte' ? prompt?.qte : undefined;
  const choices = useMemo(() => status === 'awaiting_choice' && node ? getVisibleChoices(node, session.variables) : [],
    [status, node, session.variables]);
  const effectiveBranchMode = node?.branchInteraction?.mode ?? story.defaultBranchMode ?? 'drama_buttons';
  const playable = choices.length > 0 && effectiveBranchMode !== 'drama_buttons';
  const deadline = qte?.windowMs ?? (choices.length ? node?.choiceTrigger?.countdownMs : undefined);
  const decision = `${visit}:${status}:${session.activePromptEventId}:${session.qteRetriesUsed ?? 0}`;
  const active = !paused && !hidden && !tree && !mediaError;
  const mediaUrl = storyMediaUrl(story.projectId, node?.media.assetPath, node?.media.url) || node?.media.url;
  const audioUrl = storyMediaUrl(story.projectId, node?.media.audioPath, node?.media.audioUrl) || node?.media.audioUrl;
  const isVideo = node?.media.kind === 'video' && !!mediaUrl;
  const clipReady = status === 'title' || !isVideo || readyVisit === visit;
  const prefetch = useMemo(() => {
    const videos = new Set<string>();
    const audios = new Set<string>();
    if (!node) return { videos: [] as string[], audios: [] as string[] };
    const addNode = (targetId: string | null | undefined, allowSelf = false) => {
      if (!targetId || (!allowSelf && targetId === node.id)) return false;
      const target = story.nodes.find(item => item.id === targetId)?.media;
      if (!target) return false;
      let added = false;
      if (target.kind === 'video') {
        const url = storyMediaUrl(story.projectId, target.assetPath, target.url) || target.url;
        if (url && (allowSelf || url !== mediaUrl)) { videos.add(url); added = true; }
      }
      const nextAudio = storyMediaUrl(story.projectId, target.audioPath, target.audioUrl) || target.audioUrl;
      if (nextAudio && (allowSelf || nextAudio !== audioUrl)) { audios.add(nextAudio); added = true; }
      return added;
    };
    if (status === 'title') {
      addNode(node.id, true);
      return { videos: [...videos], audios: [...audios] };
    }
    if (!clipReady) return { videos: [] as string[], audios: [] as string[] };
    const prioritized: string[] = [];
    const pushId = (id?: string | null) => { if (id && id !== node.id && !prioritized.includes(id)) prioritized.push(id); };
    pushId(node.nextNodeId);
    const visible = getVisibleChoices(node, session.variables);
    for (const item of visible) if (item.enabled) pushId(item.choice.targetNodeId);
    for (const edge of getStoryEdges(node)) pushId(edge.targetNodeId);
    for (const targetId of prioritized) {
      addNode(targetId);
      if (videos.size >= 4) break;
    }
    if (prioritized.length === 1 && videos.size < 4) {
      const nextNode = story.nodes.find(item => item.id === prioritized[0]);
      if (nextNode?.nextNodeId) addNode(nextNode.nextNodeId);
    }
    return { videos: [...videos], audios: [...audios] };
  }, [story, node, mediaUrl, audioUrl, status, clipReady, session.variables]);
  const duration = node?.media.durationMs ?? 0;
  const trimStart = (node?.media.trimStartMs ?? 0) / 1000;
  const displayTimeMs = status === 'awaiting_choice' && tailTimeMs !== null ? Math.min(duration, Math.max(currentTimeMs, tailTimeMs)) : currentTimeMs;
  const videoStartTime = trimStart + (status === 'ended' ? Math.max(0, duration - 1) : displayTimeMs) / 1000;
  const audioStartTime = displayTimeMs / 1000;
  const continueDuringChoice = status === 'awaiting_choice' && node?.choiceTrigger?.pauseOnPrompt === false && displayTimeMs < duration;
  const playing = active && ((status === 'playing' && !(prompt?.hotspot && prompt.pauseClip)) || continueDuringChoice);

  const persist = useCallback((state: PlaySessionState) => {
    if (mode !== 'player' || state.status === 'title') return;
    try {
      if (preservePrevious.current) {
        const previous = readSave(preferences, story.id);
        if (previous) preferences.set(`homeDraft.interactive.backup.${story.id}`, previous);
        preservePrevious.current = false;
      }
      preferences.set(`homeDraft.interactive.${story.id}`, JSON.stringify(serializeSave(state, story)));
      setSaveError(false);
    } catch {
      setSaveError(true);
    }
  }, [mode, preferences, story]);

  function commit(next: PlaySessionState) {
    const previous = current.current;
    current.current = next;
    setSession(next);
    if (previous.nextSeq !== next.nextSeq || next.status !== previous.status) persist(next);
  }

  function dispatch(action: PlayAction) {
    const state = current.current;
    if (state.currentNodeId !== session.currentNodeId || state.nodeSnapshots[state.currentNodeId] !== session.nodeSnapshots[session.currentNodeId]) return;
    const result = stepPlaySession(story, state, action);
    if (!result.changed) return;
    if (result.transitioned) {
      setPaused(false);
      setMediaError(false);
      setResumed(false);
    }
    if (action.type === 'choose' || action.type === 'hotspot_click' || action.type === 'timeout') {
      setFeedback(result.state.lastFeedback);
    } else if (action.type === 'restart' || action.type === 'rewind' || action.type === 'rewind_last_choice') {
      setFeedback(null);
    }
    commit(result.state);
  }
  function rewind(nodeId: string) {
    if (mode === 'author_debug' && !session.nodeSnapshots[nodeId]) {
      commit(createPlaySession(story, { startNodeId: nodeId, initialVariables: session.variables, autoStart: true }));
      setPaused(false);
      setMediaError(false);
    } else dispatch({ type: 'rewind', targetNodeId: nodeId });
  }
  useImperativeHandle(ref, () => ({ rewind }));
  const notify = useEffectEvent((next: PlaySessionState) => onSessionChange?.(next));
  useEffect(() => { notify(session); }, [session]);
  useEffect(() => {
    const save = () => persist(current.current);
    const visibility = () => {
      setHidden(document.hidden);
      if (document.hidden) save();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', save);
    const interval = mode === 'player' ? window.setInterval(save, 10_000) : undefined;
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [mode, persist]);
  useEffect(() => {
    if (!resumed) return;
    const timeout = window.setTimeout(() => setResumed(false), 5000);
    return () => window.clearTimeout(timeout);
  }, [resumed]);
  useEffect(() => {
    if (!feedback) return;
    const timeout = window.setTimeout(() => setFeedback(null), 2400);
    return () => window.clearTimeout(timeout);
  }, [feedback, session.nextSeq]);

  useEffect(() => {
    timer.current = 0;
    tapsRef.current = 0;
    setElapsed(0);
    setTaps(0);
  }, [decision]);
  useFrameClock(active && !!deadline && deadline > 0, decision, delta => {
    if (!deadline || timer.current >= deadline) return;
    timer.current += delta;
    setElapsed(timer.current);
    if (timer.current >= deadline) {
      if (qte && prompt) dispatch({ type: 'qte_result', eventId: prompt.id, success: false, actionKey: decision });
      else dispatch({ type: 'timeout', actionKey: decision });
    }
  });
  function choose(index: number) {
    const item = choices[index];
    if (item?.enabled) dispatch({ type: 'choose', choiceId: item.choice.id, actionKey: decision });
  }
  function tap() {
    if (!active || !prompt || !qte) return;
    const nextTaps = tapsRef.current + 1;
    tapsRef.current = nextTaps;
    setTaps(nextTaps);
    if (nextTaps >= qte.requiredTaps) {
      dispatch({ type: 'qte_result', eventId: prompt.id, success: true, actionKey: decision });
    }
  }
  const shortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!active || event.repeat || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey
      || (event.target instanceof HTMLElement && event.target.closest('input,select,textarea,[contenteditable="true"],[role="menu"],[role="menuitem"]'))) return;
    const key = event.key.toLowerCase();
    if (qte && (key === qte.key.toLowerCase() || event.code.toLowerCase() === qte.key.toLowerCase())) {
      event.preventDefault();
      tap();
    } else if (choices.length) {
      if (effectiveBranchMode === 'character_walk' && /^(w|a|s|d|e|arrowup|arrowdown|arrowleft|arrowright| |enter)$/.test(key)) return;
      const byHotkey = choices.findIndex(({ choice }) => choice.hotkey?.toLowerCase() === key);
      if (byHotkey >= 0) {
        event.preventDefault();
        choose(byHotkey);
      } else if (/^[1-4]$/.test(key)) {
        event.preventDefault();
        choose(Number(key) - 1);
      }
    }
  });
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => shortcut(event);
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);

  useEffect(() => {
    tailTimeRef.current = null;
    setTailTimeMs(null);
  }, [visit, status]);

  function advance(timeMs: number) {
    if (!playing || document.hidden) return;
    if (current.current.status === 'awaiting_choice') {
      const clamped = Math.min(duration, Math.max(current.current.currentTimeMs, timeMs));
      tailTimeRef.current = clamped;
      setTailTimeMs(clamped);
      if (clamped >= duration) {
        video.current?.pause();
        audio.current?.pause();
      }
      return;
    }
    if (current.current.status !== 'playing') return;
    if (timeMs >= duration) {
      dispatch({ type: 'clip_end', actionKey: `${visit}:end` });
    } else dispatch({ type: 'time_update', timeMs });
  }
  useFrameClock(playing && !!node, visit, delta => {
    const baseTime = current.current.status === 'awaiting_choice'
      ? (tailTimeRef.current ?? current.current.currentTimeMs)
      : current.current.currentTimeMs;
    if (!isVideo) advance(baseTime + delta * speed);
    else if (video.current && !video.current.seeking && !video.current.paused) {
      advance(Math.max(0, (video.current.currentTime - trimStart) * 1000));
    }
  });
  useEffect(() => {
    for (const element of [video.current, audio.current]) {
      if (!element) continue;
      element.playbackRate = speed;
      element.muted = muted;
      element.volume = volume;
    }
  }, [visit, speed, muted, volume, isVideo, mediaError]);
  // Sample the latest clock only when playback starts. Frame updates must not restart media.
  const playbackPosition = useEffectEvent(() => ({
    videoStartTime, audioStartTime, continueDuringChoice, trimStart, duration,
  }));
  useEffect(() => {
    let cancelled = false;
    const elements = [video.current, audio.current];
    async function play(element: HTMLMediaElement) {
      const attemptMuted = element.muted;
      try {
        await element.play();
      } catch (error) {
        if (cancelled || (error as DOMException).name === 'AbortError') return;
        if ((error as DOMException).name !== 'NotAllowedError') {
          setMediaError(true);
          return;
        }
        if (!attemptMuted) {
          element.muted = true;
          setMuted(true);
          setAutoMuted(true);
          try {
            await element.play();
            return;
          } catch (retryError) {
            if (cancelled || (retryError as DOMException).name === 'AbortError') return;
            if ((retryError as DOMException).name !== 'NotAllowedError') {
              setMediaError(true);
              return;
            }
          }
        }
        if (element === video.current || !video.current) setPaused(true);
      }
    }
    const { videoStartTime, audioStartTime, continueDuringChoice, trimStart, duration } = playbackPosition();
    for (const element of elements) {
      if (!element) continue;
      if (!playing) element.pause();
      else {
        const expected = element === video.current ? videoStartTime : audioStartTime;
        if (continueDuringChoice && (element.ended || element.currentTime >= (element === video.current ? trimStart : 0) + duration / 1000)) continue;
        if (element.readyState && !continueDuringChoice && Math.abs(element.currentTime - expected) > 0.1) element.currentTime = expected;
        void play(element);
      }
    }
    return () => {
      cancelled = true;
      for (const element of elements) element?.pause();
    };
  }, [visit, playing, isVideo, mediaUrl, audioUrl]);
  function changeMute(next: boolean) {
    setAutoMuted(false);
    setMuted(next);
    for (const element of [video.current, audio.current]) {
      if (element) element.muted = next;
    }
  }
  useEffect(() => {
    if (!autoMuted) return;
    const restoreSound = (event: Event) => {
      if (event.type === 'pointerdown' && (event as PointerEvent).pointerType !== 'mouse') return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-testid="player-mute"], [data-testid="player-unmute-hint"]')) return;
      setAutoMuted(false);
      setMuted(false);
      for (const element of [video.current, audio.current]) {
        if (!element) continue;
        element.muted = false;
        if (playing && element.paused && !element.ended) {
          void element.play().catch(() => {
            // fail-open: browser autoplay policy may still defer playback until explicit play tap.
          });
        }
      }
    };
    window.addEventListener('pointerdown', restoreSound, { capture: true });
    window.addEventListener('click', restoreSound, { capture: true });
    window.addEventListener('keydown', restoreSound, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', restoreSound, true);
      window.removeEventListener('click', restoreSound, true);
      window.removeEventListener('keydown', restoreSound, true);
    };
  }, [autoMuted, playing]);
  function scrub(timeMs: number) {
    setPaused(true);
    for (const element of [video.current, audio.current]) {
      if (!element) continue;
      element.pause();
      element.currentTime = (element === video.current ? trimStart : 0) + timeMs / 1000;
    }
    dispatch({ type: 'time_update', timeMs, isScrubbing: true });
  }
  if (!node) return <p role="alert">{copy.missingStart}</p>;
  const title = status === 'title';
  const ended = status === 'ended';
  const ending = session.completedEnding;
  const endingTypes = copy.endingTypes;
  const portrait = story.aspectRatio === '9:16';
  const percent = getSpoilerSafeTree(story, session).unlockPercent;
  const poster = storyMediaUrl(story.projectId, node.media.posterPath, node.media.posterUrl)
    || node.media.posterUrl || (!isVideo ? mediaUrl : undefined);
  const image = title ? storyMediaUrl(story.projectId, story.coverAssetPath, story.coverUrl) || story.coverUrl || poster : poster;
  const lines = node.subtitles?.filter(line => line.startMs <= displayTimeMs && (line.endMs > displayTimeMs || line.endMs === duration));
  const restart = () => dispatch({ type: 'restart' });
  const lastChoice = () => dispatch({ type: 'rewind_last_choice' });
  const rewindButton = (
    <Button size="sm" variant="secondary" icon={<RiArrowGoBackLine />} data-testid="player-rewind-last-choice-btn"
      disabled={!session.lastChoiceNodeId} onClick={lastChoice}>{copy.lastChoice}</Button>
  );
  return (
    <section className="otv-ig-player" data-testid="interactive-player" data-aspect={story.aspectRatio}
      data-node-id={node.id} data-status={status} style={{ position: 'relative', minWidth: 0, overflow: 'auto' }}>
      <LazyStyle id="interactive" css={interactiveCss} />
      <header className="otv-ig-player-hud" style={row}>
        <strong style={{ marginInlineEnd: 'auto' }}>{title ? story.title : `${node.code} · ${node.title}`}</strong>
        {!title && story.variables.filter(variable => variable.showInHud).map(variable => (
          <span key={variable.id} data-testid={`player-variable-${variable.id}`} className="otv-ig-badge">
            {variable.hudLabel || variable.name} {variable.type === 'boolean' ? (session.variables[variable.id] ? '✓' : '—') : session.variables[variable.id]}
          </span>
        ))}
        {!title && <Button size="sm" icon={<RiGitBranchLine />} variant="secondary" data-testid="player-tree-btn" onClick={() => setTree(true)}>
          {copy.storyTree} <span data-testid="player-unlock-badge">{percent}%</span>
        </Button>}
        {!title && !ended && <>
          {rewindButton}
          <Button size="sm" icon={<RiRefreshLine />} variant="ghost" aria-label={copy.restart} data-testid="player-restart-btn" onClick={restart} />
        </>}
        {onExit && <Button variant="ghost" icon={<RiCloseLine />} aria-label={copy.exitPreview} data-testid="player-exit" onClick={onExit} />}
      </header>
      <div className="otv-ig-player-stage" data-testid="player-stage" data-aspect={story.aspectRatio}
        style={{ position: 'relative', marginInline: 'auto', overflow: 'hidden', flexShrink: 0,
          width: portrait ? 'min(100%, 31.5dvh)' : 'min(100%, 96dvh)', aspectRatio: portrait ? '9/16' : '16/9',
          background: 'var(--otv-preview-dark-bg)', color: 'var(--otv-stage-hud-text)', borderRadius: 'var(--otv-radius-lg)' }}>
        {isVideo && !title ? (
          <video key={visit} ref={video} playsInline src={mediaUrl} poster={poster} style={fill} data-testid="player-video"
            onLoadedMetadata={event => {
              if (videoStartTime <= 0) return;
              const el = event.currentTarget;
              const targetSec = Number.isFinite(el.duration) && el.duration > 0
                ? Math.min(videoStartTime, Math.max(0, el.duration - 0.001))
                : videoStartTime;
              try {
                el.currentTime = targetSec;
              } catch {
                // fail-open: non-seekable streams can still play from their current position.
              }
            }}
            onLoadedData={() => setReadyVisit(visit)}
            onCanPlay={() => setReadyVisit(visit)}
            onTimeUpdate={event => {
              const element = event.currentTarget;
              if (!element.seeking && !element.paused) advance((element.currentTime - trimStart) * 1000);
            }}
            onEnded={() => advance(duration)} onError={() => setMediaError(true)} />
        ) : image ? (
          <img alt="" src={image} style={{ ...fill, transform: `scale(${1 + 0.055 * displayTimeMs / Math.max(1, duration)})` }} />
        ) : !title && !ended && (
          <div className="otv-ig-placeholder" style={{ ...overlay, background: 'var(--otv-preview-dark-surface)' }}>
            <small>{node.code}</small><strong>{node.title}</strong>{node.summary}
          </div>
        )}
        {audioUrl && !title && !ended && <audio key={`audio-${visit}`} ref={audio} src={audioUrl}
          onLoadedMetadata={event => { event.currentTarget.currentTime = audioStartTime; }} onError={() => setMediaError(true)} />}
        {prefetch.videos.map(url => <video key={url} src={url} hidden muted preload="auto" aria-hidden="true" />)}
        {prefetch.audios.map(url => <audio key={url} src={url} hidden muted preload="auto" aria-hidden="true" />)}
        {title && <div className="otv-ig-player-cover" style={bottomDockOverlay}>
          <h2>{story.title}</h2>
          {story.description && <p>{story.description}</p>}
          {initial.issue && <p role="alert" data-testid="player-save-warning">
            {initial.issue === 'version_mismatch'
              ? copy.oldSave
              : copy.invalidSave}
          </p>}
          <Button size="lg" data-testid="player-start-btn" icon={<RiPlayFill />} onClick={() => dispatch({ type: 'start' })}>
            {initial.issue ? copy.startOver : copy.startPlaying}
          </Button>
        </div>}
        {ended && <div className="otv-ig-ending-card" data-testid="player-ending-card" style={bottomDockOverlay}>
          <span className="otv-ig-badge">{endingTypes[ending?.kind ?? 'neutral']}</span>
          <h2>{ending?.title ?? node.title}</h2>
          <p>{ending?.summary ?? node.summary}</p>
          <small>{copy.explored((session.pathOffset ?? 0) + session.currentPath.length, percent)}</small>
          <div className="otv-ig-ending-actions" style={{ ...row, justifyContent: 'center' }}>
            {onShare && (
              <Button size="sm" variant="primary" icon={<RiShareForwardLine />} data-testid="player-ending-share" onClick={onShare}>
                {shareCopy.shareFromEnding}
              </Button>
            )}
            <Button size="sm" variant={onShare ? 'secondary' : 'primary'} icon={<RiGitBranchLine />} data-testid="player-ending-tree" onClick={() => setTree(true)}>
              {copy.exploreBranch}
            </Button>
            {rewindButton}
            <Button size="sm" variant="secondary" data-testid="player-restart-btn" onClick={restart}>{copy.restart}</Button>
          </div>
        </div>}
        {status === 'playing' && node.events.map(event => {
          const area = event.hotspot;
          if (!area || event.kind !== 'hotspot' || currentTimeMs < event.triggerAtMs || currentTimeMs > (event.endAtMs ?? duration)
            || !session.processedEventKeys.includes(`${visit}:${event.id}`) || session.processedEventKeys.includes(`${visit}:click:${event.id}`)) return null;
          return <Button key={event.id} className="otv-ig-hotspot" data-testid={`player-hotspot-${event.id}`}
            style={{ position: 'absolute', left: `min(${area.xPct}%, calc(100% - 44px))`, top: `min(${area.yPct}%, calc(100% - 44px))`, width: `${area.widthPct}%`,
              height: `${area.heightPct}%`, background: 'var(--otv-stage-hud-bg)', color: 'var(--otv-stage-hud-text)',
              border: '2px solid var(--otv-stage-hud-text)', whiteSpace: 'normal' }}
            onClick={() => dispatch({ type: 'hotspot_click', eventId: event.id, actionKey: `${visit}:hit:${event.id}` })}>{area.label}</Button>;
        })}
        {qte && <div className="otv-ig-qte" style={bottomDockOverlay}>
          <strong>{qte.prompt}</strong>
          <Button size="md" data-testid="player-qte" disabled={!active} onClick={tap}>{qte.key} · {taps}/{qte.requiredTaps}</Button>
          <progress value={taps} max={qte.requiredTaps} />
        </div>}
        {playable && <PlayableDecisionOverlay key={`${decision}:${effectiveBranchMode}`} story={story} node={node}
          choices={choices} active={active} onChoose={choose} locale={locale} />}
        {muted && autoMuted && !title && !ended && !mediaError && <Button className="otv-ig-unmute-pill" variant="plain"
          data-testid="player-unmute-hint" icon={<RiVolumeUpFill />} onClick={() => changeMute(false)}>
          {copy.enableSound}
        </Button>}
        {mediaError && <div role="alert" style={overlay}>
          {copy.playbackFailed}
          <Button data-testid="player-retry" onClick={() => {
            setMediaError(false);
            setPaused(false);
            video.current?.load();
            audio.current?.load();
          }}>{copy.retry}</Button>
        </div>}
      </div>
      {!title && !ended && <>
        <div className="otv-ig-subtitles" data-testid="player-subtitles" style={{ textAlign: 'center', minHeight: '1.6em' }}>
          {node.subtitles?.length ? lines?.map(line => <div key={line.id}>{line.speaker && `${line.speaker} · `}{line.text}</div>)
            : node.dialogue && <span>{node.speaker && `${node.speaker} · `}{node.dialogue}</span>}
        </div>
        {!!deadline && deadline > 0 && <progress data-testid="player-countdown" aria-label={copy.timeLeft}
          style={{ width: '100%' }} value={Math.max(0, deadline - elapsed)} max={deadline} />}
        {!!choices.length && (!playable || node.branchInteraction?.allowButtonFallback !== false) &&
          <div className={playable ? 'otv-ig-quick-choices' : 'otv-ig-choices'} data-testid="player-choices">
          {choices.map(({ choice, enabled, lockedHint }, index) => (
            <Button key={`${visit}:${choice.id}`} className="otv-ig-choice-btn" variant="secondary" data-testid={`player-choice-${choice.id}`}
              disabled={!enabled} onClick={event => { if (event.detail < 2) choose(index); }}
              style={{ minHeight: 44, minWidth: 44, height: 'auto', whiteSpace: 'normal', padding: 'var(--od-space-8)' }}>
              {index < 4 && <kbd>{index + 1}</kbd>} {choice.label}
              {!enabled && <small>{lockedHint || copy.locked}</small>}
            </Button>
          ))}
        </div>}
        <div className="otv-ig-player-controls" style={row}>
          <Button variant="ghost" size="sm" data-testid="player-toggle-play" icon={paused ? <RiPlayFill /> : <RiPauseFill />}
            aria-label={paused ? copy.play : copy.pause} onClick={() => setPaused(!paused)} />
          <span>{copy.clock(displayTimeMs)} / {copy.clock(duration)}</span>
          <div data-testid="player-scrub" style={{ flex: 1, minWidth: 80 }}
            onPointerDownCapture={() => { if (status === 'playing') setPaused(true); }}>
            <Slider label={copy.seek} min={0} max={Math.max(1, duration)} step={1}
              value={Math.round(displayTimeMs)} disabled={status !== 'playing'} onPreview={scrub} onCommit={scrub} />
          </div>
          <SelectDropdown
            testId="player-speed"
            variant="secondary"
            size="sm"
            placement="top-end"
            ariaLabel={copy.speed}
            value={String(speed)}
            style={{ minWidth: 68 }}
            options={[1, 1.5, 2].map(rate => ({ value: String(rate), label: copy.playbackRate(rate) }))}
            onValueChange={next => setSpeed(Number(next))}
          />
          <Button size="sm" variant="ghost" data-testid="player-mute" icon={muted ? <RiVolumeMuteFill /> : <RiVolumeUpFill />}
            aria-label={muted ? copy.unmute : copy.mute} onClick={() => changeMute(!muted)} />
          <div data-testid="player-volume" style={{ width: 72 }}>
            <Slider label={copy.volume} min={0} max={1} step={0.01} value={muted ? 0 : volume}
              onPreview={setVolume} onCommit={next => { setVolume(next); changeMute(false); }} />
          </div>
        </div>
      </>}
      {feedback && <div role="status" className="otv-ig-feedback" data-testid="player-feedback">{feedback}</div>}
      {saveError && <div role="alert">{copy.saveFailed}</div>}
      {resumed && <div role="status" data-testid="player-resume-banner" className="otv-ig-resume-banner"
        style={{ ...row, position: 'sticky', bottom: 0, marginInlineStart: 0, width: 'fit-content', background: 'var(--otv-surface-1)' }}>
        {copy.resumed}
        <Button size="xs" variant="ghost" onClick={restart}>{copy.startOver}</Button>
      </div>}
      <PlayerStoryTreeModal open={tree} story={story} session={session} authorRevealAll={mode === 'author_debug'}
        onClose={() => setTree(false)} onRewind={rewind} onRewindLastChoice={lastChoice} locale={locale} />
    </section>
  );
});

export const InteractivePlayer = forwardRef<InteractivePlayerHandle, InteractivePlayerProps>(function InteractivePlayer(props, ref) {
  return <PlayerSession key={`${props.mode}:${props.story.id}:${props.story.storyVersion}:${props.sessionKey ?? ''}`} ref={ref} {...props} />;
});
