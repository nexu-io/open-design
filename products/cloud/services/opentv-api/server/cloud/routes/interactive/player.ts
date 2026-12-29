import interactiveCopy from '../../../../../../packages/opentv-shared/interactive-copy.json' with { type: 'json' };
import {
  applyEffects, buildInitialVariables, clamp, createPlaySession, evaluateCondition,
  compactPlaySession, PLAY_HISTORY_LIMIT, recentPlayKeys,
  getSpoilerSafeTree, getStoryEdges, getVisibleChoices, resolveBranchInteraction, restoreSave, serializeSave, stepPlaySession, unlock,
} from '../../../../../../packages/opentv-shared/interactive-engine.ts';
import { INTERACTIVE_SCHEMA_VERSION } from '../../../../../../packages/opentv-shared/interactive-types.ts';
import { portableJson } from './public-story.ts';
import copy from './exporter-copy.json' with { type: 'json' };
import { renderInteractivePlayerScript } from './exporter-player-script.ts';
import { EXPORTER_PLAYER_STYLES } from './exporter-player-styles.ts';

function engineSource() {
  const functions = [
    clamp, unlock, evaluateCondition, applyEffects, buildInitialVariables, getVisibleChoices, getStoryEdges,
    createPlaySession, stepPlaySession, getSpoilerSafeTree, resolveBranchInteraction,
    recentPlayKeys, compactPlaySession, serializeSave, restoreSave,
  ];
  // Serialized engine functions lose their module scope in the offline player.
  return `const engineCopy = ${portableJson(interactiveCopy.engine)};
    const INTERACTIVE_SCHEMA_VERSION = ${INTERACTIVE_SCHEMA_VERSION};
    const PLAY_HISTORY_LIMIT = ${PLAY_HISTORY_LIMIT};
    const structuredClone = value => JSON.parse(JSON.stringify(value));
    if (!Array.prototype.findLast) Object.defineProperty(Array.prototype, 'findLast', {
      value(predicate) {
        for (let index = this.length - 1; index >= 0; index--) if (predicate(this[index])) return this[index];
      }
    });
    ${functions.map(fn => fn.toString()).join('\n')}
    return {
      create: ${createPlaySession.name}, step: ${stepPlaySession.name}, tree: ${getSpoilerSafeTree.name},
      choices: ${getVisibleChoices.name}, branch: ${resolveBranchInteraction.name},
      save: ${serializeSave.name}, restore: ${restoreSave.name}
    };`;
}

export function renderInteractivePlayerHtml(
  json: string,
  inline: Record<string, string>,
  nonce?: string,
) {
  const sources = nonce ? 'https: data:' : "'self' data: blob: file:";
  const scripts = nonce ? "'nonce-" + nonce + "'" : "'unsafe-inline'";
  const script = renderInteractivePlayerScript({
    engineSource: engineSource(),
    labels: copy.player,
    inline,
  });
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${sources}; media-src ${sources}; style-src 'unsafe-inline'; script-src ${scripts}; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>${copy.player.title}</title><style>${EXPORTER_PLAYER_STYLES}</style></head><body><main${nonce ? ' data-shared="true"' : ''}>
<header><div class="head-bar"><strong id="title"></strong><button id="unmute" hidden>${copy.player.unmute}</button><button id="openTree">${copy.player.tree}</button></div><span id="hud"></span></header>
<section id="stage"><img id="image" alt=""><video id="video" playsinline webkit-playsinline x5-playsinline="true" x5-video-player-type="h5" preload="auto"></video><audio id="audio" preload="auto"></audio>
<div id="loading" hidden aria-hidden="true">${copy.player.loading}</div>
<button id="unmuteFab" hidden>${copy.player.tapUnmute}</button>
<div id="feedback"></div><div id="subtitle"></div><div id="spots"></div><div id="countdown" hidden><div class="cd-track"><div id="cdFill"></div></div><span id="cdText"></span></div><div id="prompt"></div>
<button id="play" hidden>${copy.player.play}</button>
<progress id="progress" max="1" value="0"></progress></section>
<section id="deck"></section>
<div id="tree" hidden></div>
<footer><div id="quick"></div><button id="back">${copy.player.back}</button><button id="pause">${copy.player.pause}</button><button id="restart">${copy.player.restart}</button><span id="time"></span></footer>
</main><script type="application/json" id="story">${json}</script>
<script${nonce ? ' nonce="' + nonce + '"' : ''}>
${script}
</script></body></html>`;
}
