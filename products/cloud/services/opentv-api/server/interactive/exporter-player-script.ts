import type copy from './exporter-copy.json';
import { portableJson } from './exporter-assets.ts';
import { EXPORTER_PLAYER_SPATIAL_SCRIPT } from './exporter-player-spatial.ts';

export interface PlayerScriptOptions {
  engineSource: string;
  labels: typeof copy.player;
  inline: Record<string, string>;
  runtimeScript?: string;
}

/**
 * Generates the self-contained inline runtime script for exported and cloud-shared
 * interactive stories, supporting desktop theater, 16:9 mobile thumb-dock, and 9:16 mobile portrait.
 */
export function renderInteractivePlayerScript(opts: PlayerScriptOptions): string {
  return `(() => {
  'use strict';
  const engine = (() => { ${opts.engineSource} })();
  const byId = id => document.getElementById(id);
  const story = JSON.parse(byId('story').textContent);
  const labels = ${portableJson(opts.labels)};
  const files = ${JSON.stringify(opts.inline)};
  for (const [key, uri] of Object.entries(files)) {
    if (uri.length <= 8 * 1024 * 1024) continue;
    const [type, data] = uri.split(',');
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    files[key] = URL.createObjectURL(new Blob([bytes], { type: type.slice(5, -7) }));
  }
  if (story.coverUrl) story.coverUrl = files[story.coverUrl] || story.coverUrl;
  for (const node of story.nodes) {
    for (const key of ['url','posterUrl','audioUrl']) node.media[key] = files[node.media[key]] || node.media[key];
  }
  const storageKey = 'opentv:interactive:' + story.id + ':' + story.storyVersion;
  const mainEl = document.querySelector('main'), headerEl = document.querySelector('header'), footerEl = document.querySelector('footer');
  const stage = byId('stage'), image = byId('image'), video = byId('video'), audio = byId('audio');
  const prompt = byId('prompt'), tree = byId('tree'), spots = byId('spots'), deck = byId('deck');
  const loadingEl = byId('loading'), unmuteFab = byId('unmuteFab'), countdown = byId('countdown'), cdFill = byId('cdFill'), cdText = byId('cdText');
  const isTouch = matchMedia('(pointer: coarse)').matches;
  const ratio = story.aspectRatio === '9:16' ? 9 / 16 : 16 / 9;
  mainEl.dataset.aspect = story.aspectRatio;
  function computeLayout() {
    const w = innerWidth, h = innerHeight;
    if (story.aspectRatio === '16:9' && h > w && w <= 768) return 'mobile-dock';
    if (story.aspectRatio === '9:16' && h > w && w <= 768) return 'mobile-portrait';
    return 'cinema';
  }
  const isShared = mainEl.dataset.shared === 'true';
  let layout = computeLayout();
  mainEl.dataset.layout = layout;
  let state = engine.create(story, { autoStart: !isShared });
  let remaining = 0, remainingMax = 0, taps = 0, paused = false, lastSave = 0, lastTick = performance.now();
  let resume = false, scene, videoFailed = false, displayTime = 0, deckSubEl = null, loadingTimer = 0, feedbackTimer = 0, lastFeedbackSeq = '';
  let walk, muted = false, autoMuted = false;
  const hasSound = story.nodes.some(node => node.media.kind === 'video' || Boolean(node.media.audioUrl));
  const keys = new Set();
  const directions = { w:[0,-1], arrowup:[0,-1], s:[0,1], arrowdown:[0,1], a:[-1,0], arrowleft:[-1,0], d:[1,0], arrowright:[1,0] };
  function resize(allowRelayout = false) {
    const nextLayout = computeLayout();
    const layoutChanged = nextLayout !== layout;
    if (layoutChanged) {
      layout = nextLayout;
      mainEl.dataset.layout = layout;
    }
    if (layout === 'mobile-dock') {
      const width = Math.min(innerWidth, Math.round(innerHeight * 0.44 * ratio));
      stage.style.width = width + 'px';
      stage.style.height = Math.round(width / ratio) + 'px';
    } else {
      const cs = getComputedStyle(mainEl);
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const availH = Math.max(160, mainEl.clientHeight - padY - headerEl.offsetHeight - footerEl.offsetHeight - 20);
      const availW = Math.max(160, innerWidth - padX);
      const width = Math.min(availW, availH * ratio);
      stage.style.width = Math.round(width) + 'px';
      stage.style.height = Math.round(width / ratio) + 'px';
    }
    if (layoutChanged && allowRelayout && scene) render();
  }
  addEventListener('resize', () => resize(true));
  addEventListener('orientationchange', () => setTimeout(() => resize(true), 80));
  document.title = story.title;
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey));
    const restored = engine.restore(story, raw);
    if (restored.ok) {
      state = restored.session;
      remaining = raw.remaining || 0;
      remainingMax = raw.remainingMax || remaining;
      taps = raw.taps || 0;
      resume = true;
    }
  } catch {}
  const current = () => story.nodes.find(node => node.id === state.currentNodeId);
  const active = () => current().events.find(event => event.id === state.activePromptEventId);
  const visit = () => state.currentNodeId + '@' + state.nodeSnapshots[state.currentNodeId]?.enteredAtSeq;
  const getTree = () => engine.tree(story, state);
  function save() {
    lastSave = performance.now();
    try { localStorage.setItem(storageKey, JSON.stringify({ ...engine.save(state, story), remaining, remainingMax, taps })); } catch {}
  }
  addEventListener('pagehide', save);
  function showLoading() {
    clearTimeout(loadingTimer);
    loadingTimer = setTimeout(() => { if (!videoFailed && playing()) loadingEl.hidden = false; }, 220);
  }
  function hideLoading() {
    clearTimeout(loadingTimer);
    loadingEl.hidden = true;
  }
  function button(parent, label, action, disabled = false) {
    const element = document.createElement('button');
    element.textContent = label;
    element.disabled = disabled;
    element.onclick = action;
    parent.append(element);
    return element;
  }
  function step(action) {
    const previous = state;
    const result = engine.step(story, state, action);
    if (!result.changed) return false;
    state = result.state;
    const changed = result.transitioned || previous.status !== state.status ||
      previous.activePromptEventId !== state.activePromptEventId || previous.qteRetriesUsed !== state.qteRetriesUsed;
    if (changed) {
      remaining = 0;
      remainingMax = 0;
      taps = 0;
      paused = false;
      tree.hidden = true;
      render();
    } else if (result.newTraces.length) renderHud();
    if (changed || result.newTraces.length || performance.now() - lastSave > 1000) save();
    return true;
  }
  const choose = choiceId => step({ type: 'choose', choiceId, actionKey: visit() + ':choose' });
  const rewind = targetNodeId => step(targetNodeId ? { type: 'rewind', targetNodeId } : { type: 'rewind_last_choice' });
  const copy = value => JSON.parse(JSON.stringify(value));
  Object.defineProperty(window, '__opentvInteractivePlayer', { value: Object.freeze({
    getState: () => copy(state), choose, rewind, getTree: () => copy(getTree())
  }) });
  function renderHud() {
    const titleEl = byId('title');
    titleEl.replaceChildren(document.createTextNode(story.title));
    const sep = document.createElement('span');
    sep.className = 'scene-sep';
    sep.textContent = '/';
    const sceneEl = document.createElement('span');
    sceneEl.className = 'scene-name';
    sceneEl.textContent = current().title;
    titleEl.append(sep, sceneEl);
    const hudEl = byId('hud');
    hudEl.replaceChildren();
    for (const def of story.variables) {
      if (!def.showInHud) continue;
      const val = state.variables[def.id];
      const pill = document.createElement('span');
      pill.className = 'hud-pill';
      const name = def.hudLabel || def.name;
      if (def.type === 'boolean') {
        pill.dataset.on = String(Boolean(val));
        if (val) {
          const dot = document.createElement('span');
          dot.className = 'hud-dot';
          pill.append(dot, document.createTextNode(name + ' · ' + labels.flagOn));
        } else {
          pill.textContent = name + ' · ' + labels.flagOff;
        }
      } else {
        pill.textContent = name + ' ' + val;
      }
      hudEl.append(pill);
    }
    const fbEl = byId('feedback');
    const fbKey = (state.lastFeedback || '') + '@' + state.nextSeq;
    if (fbKey !== lastFeedbackSeq) {
      lastFeedbackSeq = fbKey;
      clearTimeout(feedbackTimer);
      fbEl.textContent = state.lastFeedback || '';
      delete fbEl.dataset.faded;
      if (state.lastFeedback) {
        feedbackTimer = setTimeout(() => { fbEl.dataset.faded = 'true'; }, 2800);
      }
    }
    byId('openTree').textContent = labels.tree + ' ' + getTree().unlockPercent + '%';
    byId('back').disabled = !state.lastChoiceNodeId;
    resize();
  }
  const frozen = () => paused || !tree.hidden || document.hidden;
  const continuing = () => state.status === 'awaiting_choice' && current().choiceTrigger?.pauseOnPrompt === false ||
    state.status === 'ended' && current().media.kind === 'video';
  const playing = () => !frozen() && (state.status === 'playing' && !active()?.pauseClip ||
    continuing() && displayTime < current().media.durationMs);
  function updateUnmuteUi() {
    const btn = byId('unmute');
    btn.hidden = !hasSound;
    btn.textContent = muted ? labels.unmute : labels.mute;
    btn.dataset.muted = String(muted);
    unmuteFab.hidden = !(hasSound && autoMuted && !paused && tree.hidden);
  }
  function setMuted(value, auto = false) {
    muted = video.muted = audio.muted = value;
    autoMuted = value && auto;
    updateUnmuteUi();
    resize();
  }
  function unlockAutoMute() {
    if (!autoMuted) return;
    setMuted(false);
    for (const track of [video, audio]) {
      if (playing() && track.hasAttribute('src') && !track.ended && track.paused) void playTrack(track, scene);
    }
  }
  byId('unmute').onclick = () => { setMuted(!muted); sync(); };
  unmuteFab.onclick = () => { setMuted(false); sync(); };
  document.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse' || event.target?.closest?.('#unmute,#unmuteFab')) return;
    unlockAutoMute();
  }, { capture: true });
  document.addEventListener('click', event => {
    if (event.target?.closest?.('#unmute,#unmuteFab')) return;
    unlockAutoMute();
  }, { capture: true });
  document.addEventListener('keydown', event => {
    if (event.target?.closest?.('#unmute,#unmuteFab')) return;
    unlockAutoMute();
  }, { capture: true });
  async function playTrack(track, token) {
    const attemptMuted = muted;
    try {
      await track.play();
    } catch (error) {
      if (token !== scene || !playing() || error.name === 'AbortError') return;
      if (error.name === 'NotAllowedError' && !attemptMuted) {
        setMuted(true, true);
        return playTrack(track, token);
      }
      if (error.name === 'NotAllowedError' && track === video) {
        paused = true;
        hideLoading();
        sync();
      } else if (track === video) {
        videoFailed = true;
        hideLoading();
      }
    }
  }
  function sync() {
    lastTick = performance.now();
    if (frozen()) { keys.clear(); hideLoading(); }
    byId('pause').textContent = paused ? labels.resume : labels.pause;
    byId('play').hidden = !paused;
    updateUnmuteUi();
    for (const track of [video, audio]) {
      if (!playing() || !track.hasAttribute('src') || track.ended) { track.pause(); continue; }
      void playTrack(track, scene);
    }
  }
  function tap() {
    const event = active();
    if (frozen() || state.status !== 'awaiting_qte' || !event?.qte) return;
    if (++taps >= event.qte.requiredTaps) step({ type: 'qte_result', eventId: event.id, success: true });
    else {
      const btn = byId('qte');
      if (btn) {
        btn.textContent = event.qte.prompt + ' · ' + taps + '/' + event.qte.requiredTaps;
        btn.style.setProperty('--qte-pct', Math.round((taps / event.qte.requiredTaps) * 100) + '%');
      }
    }
  }
  ${EXPORTER_PLAYER_SPATIAL_SCRIPT}
  function attachCountdown(host) {
    if (remaining > 0 && remainingMax > 0) {
      countdown.hidden = false;
      host.prepend(countdown);
    } else {
      countdown.hidden = true;
    }
  }
  function renderChoices(node, token) {
    const config = engine.branch(story, node);
    const mode = config.mode;
    const spatial = mode !== 'drama_buttons';
    const drag = mode === 'prop_drag';
    const walking = mode === 'character_walk';
    const docked = layout === 'mobile-dock';
    const zones = [];
    let target, propTray;
    if (spatial) {
      if (docked) deck.append(prompt);
      else byId('quick').append(prompt);
      spots.dataset.mode = mode;
      const hintText = config.promptText || (walking ? (isTouch ? labels.walkTouch : labels.walk)
        : drag ? (isTouch ? labels.dragTouch : labels.drag) : labels.click);
      if (docked) {
        const hintEl = document.createElement('div');
        hintEl.className = 'deck-hint';
        hintEl.textContent = hintText;
        deck.prepend(hintEl);
        attachCountdown(deck);
      } else {
        const instruction = document.createElement('div');
        instruction.className = 'instruction';
        instruction.textContent = hintText;
        spots.append(instruction);
      }
      if (drag) {
        const targetPoint = docked
          ? { xPct: config.dropTarget.xPct, yPct: Math.min(72, Math.max(26, config.dropTarget.yPct)) }
          : { xPct: config.dropTarget.xPct, yPct: Math.min(48, Math.max(24, config.dropTarget.yPct)) };
        target = marker('drop', config.dropTarget.label, targetPoint);
        propTray = document.createElement('div');
        propTray.className = 'prop-tray';
        if (docked) {
          prompt.dataset.kind = 'props';
          prompt.append(propTray);
        } else {
          spots.append(propTray);
        }
      }
    } else {
      (docked ? deck : stage).append(prompt);
      attachCountdown(prompt);
    }
    const visibleChoices = engine.choices(node, state.variables);
    for (let idx = 0; idx < visibleChoices.length; idx++) {
      const { choice, enabled, lockedHint } = visibleChoices[idx];
      const commit = () => {
        if (enabled && token === visit() && !frozen() && state.status === 'awaiting_choice') choose(choice.id);
      };
      if (!spatial || (config.allowButtonFallback && !(drag && docked))) {
        const btn = button(prompt, '', commit, !enabled);
        if (idx < 4 && !spatial) {
          const k = document.createElement('span');
          k.className = 'choice-key';
          k.textContent = String(idx + 1);
          btn.append(k);
        }
        btn.append(document.createTextNode(choice.label));
        if (lockedHint) {
          const lock = document.createElement('span');
          lock.className = 'choice-lock';
          lock.textContent = lockedHint;
          btn.append(lock);
        }
      }
      if (!spatial) continue;
      const zone = config.zones.find(item => item.choiceId === choice.id);
      if (drag) {
        const card = button(propTray, '', event => {
          if (frozen()) return;
          if (!event.detail) commit();
        }, !enabled);
        card.className = 'prop';
        card.dataset.choiceId = choice.id;
        card.title = lockedHint || zone.hint || choice.label;
        const titleEl = document.createElement('strong');
        titleEl.textContent = choice.label;
        card.append(titleEl);
        if (lockedHint || zone.hint) {
          const hint = document.createElement('small');
          hint.textContent = lockedHint || zone.hint;
          card.append(hint);
        }
        if (enabled) draggable(card, target, commit);
        zones.push({ ...zone, enabled, element: card, commit });
      } else {
        const label = choice.label + (lockedHint ? ' · ' + lockedHint : '');
        const element = button(spots, label, () => {
          if (frozen()) return;
          if (walking) walk.moveTo(zone);
          else commit();
        }, !enabled);
        element.className = 'anchor pin';
        element.dataset.choiceId = choice.id;
        element.title = lockedHint || zone.hint || choice.label;
        place(element, zone);
        zones.push({ ...zone, enabled, element, commit });
      }
    }
    if (walking) walk = walker(config, zones);
  }
  let loadTrackSrc = null, resolveTrackSync = null, prefetchScene = null, preloadStartScene = null;
  ${opts.runtimeScript ?? ''}
  function renderDeckIdle(node) {
    const card = document.createElement('div');
    card.className = 'deck-card';
    const head = document.createElement('div');
    head.className = 'deck-scene';
    head.textContent = (node.code ? node.code + ' · ' : '') + node.title;
    deckSubEl = document.createElement('div');
    deckSubEl.className = 'deck-sub';
    const firstLine = node.subtitles?.find(item => item.startMs <= displayTime && displayTime < item.endMs);
    deckSubEl.textContent = firstLine
      ? (firstLine.speaker ? firstLine.speaker + ' · ' : '') + firstLine.text
      : (node.dialogue || node.summary || '');
    card.append(head, deckSubEl);
    deck.append(card);
  }
  function render() {
    const node = current(), media = node.media, event = active();
    const token = state.status === 'title' ? 'title' : visit();
    const docked = layout === 'mobile-dock';
    mainEl.dataset.status = state.status;
    displayTime = state.currentTimeMs;
    const holdFrame = state.status === 'ended' && !media.url && !media.posterUrl && !video.hidden && video.readyState >= 2;
    if (state.status === 'title') {
      if (scene !== 'title') {
        scene = 'title';
        videoFailed = false;
        hideLoading();
        const cover = story.coverUrl || media.posterUrl || (media.kind !== 'video' ? media.url : '');
        image.hidden = !cover;
        video.hidden = true;
        if (cover) image.src = cover;
        else image.removeAttribute('src');
        video.pause();
        audio.pause();
        if (preloadStartScene) {
          preloadStartScene(node, () => { mainEl.dataset.startReady = 'true'; });
        } else {
          mainEl.dataset.startReady = 'true';
        }
      }
    } else if (holdFrame) {
      scene = token;
    } else if (scene !== token) {
      scene = token;
      videoFailed = false;
      let prefetched = false;
      const runPrefetch = () => {
        if (prefetched || scene !== token) return;
        prefetched = true;
        if (prefetchScene) prefetchScene(node, state.variables);
      };
      const backdrop = media.kind === 'video' ? media.posterUrl : media.url || media.posterUrl;
      image.hidden = !backdrop;
      video.hidden = media.kind !== 'video';
      video.dataset.ready = media.kind === 'video' ? 'false' : 'true';
      if (backdrop) image.src = backdrop;
      else image.removeAttribute('src');
      video.onloadeddata = video.oncanplay = video.onplaying = () => {
        if (scene !== token) return;
        video.dataset.ready = 'true';
        hideLoading();
        runPrefetch();
      };
      video.onwaiting = () => { if (scene === token && playing()) showLoading(); };
      video.onerror = () => {
        if (scene === token) { videoFailed = true; video.hidden = true; hideLoading(); runPrefetch(); }
      };
      if (media.posterUrl) video.poster = media.posterUrl;
      else video.removeAttribute('poster');
      if (media.kind === 'video' && media.url) showLoading();
      else hideLoading();
      let videoSynced = false;
      for (const track of [video, audio]) {
        const src = track === audio ? media.audioUrl : !video.hidden && media.url;
        track.pause();
        track.removeAttribute('src');
        if (src) {
          const targetSec = (state.currentTimeMs + (track === video ? media.trimStartMs || 0 : 0)) / 1000;
          const applySeek = () => {
            if (token !== scene) return;
            try { if (targetSec > 0) track.currentTime = Math.min(targetSec, Math.max(0, track.duration - 0.001)); } catch {}
          };
          const attach = (resolved, asyncPlay) => {
            if (token !== scene) return;
            track.onloadedmetadata = applySeek;
            track.src = resolved;
            if (track.readyState >= 1) {
              applySeek();
              if (track === video && track.readyState >= 2) { video.dataset.ready = 'true'; hideLoading(); runPrefetch(); }
            }
            if (asyncPlay && playing()) void playTrack(track, token);
          };
          const syncHit = resolveTrackSync ? resolveTrackSync(src) : null;
          if (syncHit) {
            if (track === video) videoSynced = true;
            attach(syncHit, false);
          } else if (loadTrackSrc) void loadTrackSrc(src).then(resolved => attach(resolved, true));
          else attach(src, false);
        } else {
          track.onloadedmetadata = null;
          track.load();
        }
      }
      if (media.kind !== 'video' || !media.url || videoSynced) runPrefetch();
      else setTimeout(runPrefetch, 2500);
    }
    keys.clear();
    walk = undefined;
    deckSubEl = null;
    spots.onclick = null;
    delete spots.dataset.mode;
    delete prompt.dataset.kind;
    countdown.hidden = true;
    stage.append(countdown);
    if (prompt.parentNode !== stage) stage.append(prompt);
    prompt.replaceChildren();
    spots.replaceChildren();
    deck.replaceChildren();
    if (state.status === 'title') {
      prompt.dataset.kind = 'title';
      (docked ? deck : stage).append(prompt);
      const meta = document.createElement('div');
      meta.className = 'title-meta';
      const heading = document.createElement('div');
      heading.className = 'title-heading';
      heading.textContent = story.title;
      meta.append(heading);
      if (story.description) {
        const desc = document.createElement('div');
        desc.className = 'title-desc';
        desc.textContent = story.description;
        meta.append(desc);
      }
      prompt.append(meta);
      const startBtn = button(prompt, '▶ ' + labels.tapToStart, () => {
        muted = video.muted = audio.muted = false;
        autoMuted = false;
        if (media.kind === 'video' && media.url && !(resolveTrackSync && resolveTrackSync(media.url))) {
          try { video.load(); } catch {}
        }
        step({ type: 'start' });
      });
      startBtn.id = 'startBtn';
      startBtn.className = 'btn-primary';
    } else if (state.status === 'awaiting_choice') {
      prompt.dataset.kind = 'choices';
      const cd = node.choiceTrigger?.countdownMs || 0;
      if (!remaining && cd) { remaining = cd; remainingMax = cd; }
      renderChoices(node, token);
    } else if (state.status === 'awaiting_qte' && event?.qte) {
      prompt.dataset.kind = 'qte';
      if (!remaining) { remaining = event.qte.windowMs; remainingMax = event.qte.windowMs; }
      (docked ? deck : stage).append(prompt);
      attachCountdown(prompt);
      const qteBtn = button(prompt, event.qte.prompt + ' · ' + taps + '/' + event.qte.requiredTaps, tap);
      qteBtn.id = 'qte';
      qteBtn.style.setProperty('--qte-pct', Math.round((taps / event.qte.requiredTaps) * 100) + '%');
    } else if (state.status === 'ended') {
      prompt.dataset.kind = 'ending';
      (docked ? deck : stage).append(prompt);
      const ending = state.completedEnding;
      const meta = document.createElement('div');
      meta.className = 'ending-meta';
      if (ending?.kind && labels.endingKinds?.[ending.kind]) {
        const tag = document.createElement('span');
        tag.className = 'ending-tag';
        tag.textContent = labels.endingKinds[ending.kind];
        meta.append(tag);
      }
      const titleNode = document.createElement('div');
      titleNode.className = 'ending-title';
      titleNode.textContent = ending ? ending.title : node.title;
      meta.append(titleNode);
      if (ending?.summary) {
        const sum = document.createElement('div');
        sum.className = 'ending-summary';
        sum.textContent = ending.summary;
        meta.append(sum);
      }
      const treeInfo = getTree();
      if (treeInfo.totalEndings > 1) {
        const progress = document.createElement('div');
        progress.className = 'ending-progress';
        progress.textContent = labels.endingProgress + ' ' + treeInfo.unlockedEndings + '/' + treeInfo.totalEndings;
        meta.append(progress);
      }
      prompt.append(meta);
      const actions = document.createElement('div');
      actions.className = 'prompt-actions';
      button(actions, labels.viewTree, openTree).className = 'btn-primary';
      if (state.lastChoiceNodeId) button(actions, labels.rewind, () => rewind());
      prompt.append(actions);
    } else {
      if (event?.hotspot) {
        const hotspot = event.hotspot;
        const element = button(spots, hotspot.label, () => {
          if (token === visit() && !frozen()) step({ type: 'hotspot_click', eventId: event.id });
        });
        element.className = 'spot';
        Object.assign(element.style, {
          left: 'min(' + hotspot.xPct + '%, 100% - 46px)', top: 'min(' + hotspot.yPct + '%, 100% - 46px)',
          width: hotspot.widthPct + '%', height: hotspot.heightPct + '%'
        });
      }
      if (docked) renderDeckIdle(node);
    }
    renderHud();
    sync();
  }
  function openTree() {
    tree.hidden = false;
    const data = getTree();
    tree.replaceChildren();
    const head = document.createElement('div');
    head.className = 'tree-head';
    head.textContent = labels.unlocked + ' ' + data.unlockPercent + '% · ' + labels.endings + ' ' + data.unlockedEndings + '/' + data.totalEndings;
    tree.append(head);
    button(tree, labels.continuePlaying, () => { tree.hidden = true; sync(); }).className = 'btn-primary';
    for (const item of data.nodes) {
      const from = [...new Set(data.edges.filter(edge => edge.target === item.nodeId && !edge.hiddenRoute)
        .map(edge => data.nodes.find(node => node.nodeId === edge.source)?.code).filter(Boolean))].join(' / ');
      const label = item.visibility === 'unlocked' ? item.code + ' ' + item.title : labels.locked;
      button(tree, (from ? from + ' → ' : '') + label, () => rewind(item.nodeId), item.visibility !== 'unlocked')
        .setAttribute('aria-current', String(item.isCurrent));
    }
    sync();
  }
  byId('openTree').onclick = openTree;
  byId('restart').onclick = () => step({ type: 'restart' });
  byId('play').onclick = () => { paused = false; if (autoMuted) setMuted(false); tree.hidden = true; sync(); };
  byId('pause').onclick = () => { paused = !paused; tree.hidden = true; sync(); };
  byId('back').onclick = () => rewind();
  document.addEventListener('visibilitychange', () => { save(); sync(); });
  addEventListener('blur', () => keys.clear());
  document.addEventListener('keyup', event => keys.delete(event.key.toLowerCase()));
  document.addEventListener('keydown', event => {
    if (frozen() || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (walk && Object.hasOwn(directions, key)) {
      event.preventDefault();
      keys.add(key);
      return;
    }
    if (event.repeat) return;
    if (state.status === 'awaiting_qte' && [key, event.code.toLowerCase()].includes(active()?.qte?.key.toLowerCase())) {
      event.preventDefault();
      tap();
    } else if (state.status === 'awaiting_choice') {
      const visible = engine.choices(current(), state.variables);
      const byHotkey = visible.find(({ choice }) => choice.hotkey?.toLowerCase() === key);
      const byDigit = !byHotkey && /^[1-4]$/.test(key) ? visible[Number(key) - 1] : undefined;
      const option = byHotkey || byDigit;
      if (option?.enabled) {
        event.preventDefault();
        choose(option.choice.id);
      }
    }
  });
  function tick(now) {
    const delta = Math.max(0, now - lastTick);
    lastTick = now;
    const node = current(), media = node.media;
    if (!frozen() && remaining > 0) {
      remaining = Math.max(0, remaining - delta);
      if (!remaining) {
        if (state.status === 'awaiting_choice') step({ type: 'timeout' });
        else if (state.status === 'awaiting_qte') step({ type: 'qte_result', eventId: state.activePromptEventId, success: false });
      }
    } else if (playing() && state.status === 'playing') {
      const film = media.kind === 'video' && !videoFailed;
      if (film && (video.readyState < 1 || video.seeking)) {
        requestAnimationFrame(tick);
        return;
      }
      const time = film ? Math.max(0, video.currentTime * 1000 - (media.trimStartMs || 0)) : state.currentTimeMs + delta;
      const end = time >= media.durationMs || (film && video.ended);
      const token = visit();
      step({ type: 'time_update', timeMs: end ? media.durationMs : time });
      if (end && token === visit() && state.status === 'playing' && !active()?.pauseClip) {
        step({ type: 'clip_end', actionKey: token + ':end' });
      }
    }
    if (walk && !frozen()) walk.advance(delta);
    if (node === current() && continuing() && playing()) {
      const film = media.kind === 'video' && !videoFailed;
      const time = film ? video.currentTime * 1000 - (media.trimStartMs || 0) : displayTime + delta;
      displayTime = film && video.ended ? media.durationMs : Math.min(media.durationMs, Math.max(displayTime, time));
      if (displayTime === media.durationMs) sync();
    } else if (!continuing()) displayTime = state.currentTimeMs;
    if (!frozen() && remaining > 0 && now - lastSave > 1000) save();
    const here = current();
    const line = here.subtitles?.find(item => item.startMs <= displayTime && displayTime < item.endMs);
    const subtitle = line ? (line.speaker ? line.speaker + ' · ' : '') + line.text :
      !here.subtitles?.length && (here.dialogue || (!here.media.url && here.summary)) || '';
    if (byId('subtitle').textContent !== subtitle) byId('subtitle').textContent = subtitle;
    if (deckSubEl) {
      const fallbackSub = subtitle || here.dialogue || here.summary || '';
      if (deckSubEl.textContent !== fallbackSub) deckSubEl.textContent = fallbackSub;
    }
    byId('progress').value = displayTime / here.media.durationMs;
    const secText = remaining > 0 ? (remaining / 1000).toFixed(1) + 's' : '';
    byId('time').textContent = countdown.hidden ? secText : '';
    if (!countdown.hidden && remainingMax > 0) {
      cdFill.style.width = Math.max(0, Math.min(100, (remaining / remainingMax) * 100)) + '%';
      cdText.textContent = secText;
      countdown.dataset.urgent = String(remaining <= 3000);
    }
    requestAnimationFrame(tick);
  }
  setMuted(false);
  render();
  if (!resume) save();
  requestAnimationFrame(tick);
})();`;
}
