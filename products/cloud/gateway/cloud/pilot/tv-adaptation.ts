import { VIDEO_EXT } from '../../../shared/asset-names.ts';
import { isTvAdaptPlatformPage } from '../../../shared/tv-capabilities.ts';
import { buildTvCanvasArtifactUrl } from '../../../shared/tv-studio-host.ts';
import { detectIntentFromPrompt, normalizeOpenMotionToolName, type SuperAgentMessage } from '../../../shared/super-agent.ts';
import { parseTvInteractiveSelection } from '../../../shared/tv-interactive-handoff.ts';
import { parseTvAdaptationPreview, pendingTvAdaptation, TV_BACKGROUND_GUIDANCE, tvAdaptationGuidance, tvAdaptationSelection } from '../../../shared/tv-adaptation-handoff.ts';

// A direct request has no launch payload. Supply routing guidance only, never
// a source, an instruction to execute a write or an inferred user approval.
function mentionsAdaptation(text: string) {
  return /改编|改編|复刻|復刻|翻拍|改拍|改成.{0,12}短[剧劇]|\b(?:adapt|remake|retell)\b|リメイク|翻案|각색|리메이크/iu.test(text);
}

// This hint includes concrete saved IDs. An adjacent turn alone is not proof
// the user is still working on this job. Leave ambiguous requests to Pilot.
function continuesAdaptation(text: string) {
  const shortReply = /^(?:请|帮我|麻烦)?\s*(?:继续|重试|再试一次|确认|可以|好了[吗没]|进度如何|怎么样了|retry|continue|status|go ahead|try again)(?:一下)?[。.!！?？]*$/iu;
  const [reply, ...requirements] = text.split(/[，,]/u);
  if (shortReply.test(reply.trim()) && requirements.every(part =>
    /^(?:还是|做成|改成|写|用)?\s*[0-9一二三四五六七八九十半]+\s*(?:秒|分钟|s|seconds?|minutes?)[。.!！]*$/iu.test(part.trim()))) return true;
  return /第\s*[一二三四五六七八九1-9]\s*(?:个|個|条|種|种)?(?:方向|方案)/u.test(text)
    || /(?:这个|这版|这一版|刚才的?|上一个|上一版|当前)(?:改编|剧本|分镜|台词|草稿|方向)/u.test(text)
    || /(?:修改|调整|缩短|精简|重写|改)(?:一下)?(?:台词|剧本|分镜)|\b(?:this|the|previous) (?:draft|adaptation|script|direction|dialogue)\b/iu.test(text);
}

function lastResult(messages: readonly SuperAgentMessage[], current: SuperAgentMessage) {
  for (let i = messages.findLastIndex(m => m.id === current.id) - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role === 'user') break;
    const event = message.toolEvent;
    if (typeof event?.tool !== 'string' ||
        !['opendesign_studio_action', 'adapt_drama'].includes(normalizeOpenMotionToolName(event.tool))) continue;
    if (event.status !== 'completed' || typeof event.outputPreview !== 'string') return;
    const result = parseTvAdaptationPreview(event.outputPreview.trim());
    if (result?.studio === 'tv' && result.action === 'adapt_drama') return result;
    return;
  }
}

// Bind an unambiguous leading ordinal to the same saved ID as a button click.
// Free-form edits, comparisons and multiple choices stay with the Agent.
function selectedPosition(text: string) {
  const [choice, ...tail] = text.trim().split(/[，,。.!！]/u);
  const match = /^(?:就|选|選|我要|我选|选择|我選|我想要)?\s*(?:第\s*|(?:option|direction)\s+)?([1-9一二三四五六七八九])\s*(?:个方向|个|個|种|号|號|方向|方案)?(?:吧|就行)?$/iu.exec(choice.trim());
  if (!match) return;
  // Be conservative when the number is followed by more than just a choice.
  // Negated style requirements do not cancel the user's choice.
  const rest = tail.join(' ').trim().replace(/(?:不要|别|不加|不用)(?=太|旁白|配乐|字幕|对白|台词)/gu, '');
  if (rest && /[?？]|第\s*[1-9一二三四五六七八九]\s*(?:个|個|种|号|號|方向|方案)|[不别別]|算了|为什么|比較|比较|区别|\b(?:instead|not|or|why)\b/iu.test(rest)) return;
  return Number(match[1]) || '一二三四五六七八九'.indexOf(match[1]) + 1;
}

export function adaptationTurnGuidance(
  entryMode: string,
  messages: readonly SuperAgentMessage[],
  current?: SuperAgentMessage,
) {
  if (!current || parseTvInteractiveSelection(current.hiddenInstructions)) return;
  const selected = tvAdaptationGuidance(current.hiddenInstructions);
  if (selected) return selected;
  if (entryMode !== 'tv' && entryMode !== 'super-agent') return;

  if (current.mode && current.mode !== 'tv') return;
  const text = current.text.trim();
  const link = text.match(/https?:\/\/[^\s<>"'\]}\u3000-\u303f\uff00-\uffef]+/iu)?.[0];
  const changeSource = /(?:换|另)(?:一)?(?:个|部|条)?(?:新)?(?:故事|剧本|视频|短剧|任务|话题)|\b(?:new|another|different) (?:story|script|video|task|topic)\b/iu.test(text);
  const last = !link && !changeSource && !current.attachments?.length && lastResult(messages, current);
  const requested = mentionsAdaptation(text);
  if (!last && !requested) return;
  const declined = /(?:不想|不要|不用|无需|别|禁止)\s*(?:再|继续)?(?:改编|复刻|翻拍|改拍)|\b(?:do not|don't|never)\s+(?:adapt|remake|retell)\b/iu;
  const discarded = /(?:不要|不用|别|放弃|取消)(?:再|继续)?(?:使用|用|沿用|参考|动)?(?:刚才|上一|这[个版]|之前|原来|旧稿)|\b(?:discard|ignore|don't use) (?:the |this )?(?:previous |last )?(?:script|draft)\b/iu;
  if (declined.test(text) || (last && discarded.test(text))) return;

  // Respect a switch to another deliverable. A game can be the source of
  // a drama, and a direction choice can include voiceover instructions.
  const position = last ? selectedPosition(text) : undefined;
  const intent = detectIntentFromPrompt(text);
  const dramaTarget = /(?:改编|改編|翻拍|改拍|改)[成为為](?:一[个部集])?.{0,10}短[剧劇]|\binto (?:a )?(?:short )?drama\b/iu.test(text);
  if (!dramaTarget && !['chat', 'tv', 'video'].includes(intent) &&
      !(intent === 'audio' && position)) return;
  if (last && (position || continuesAdaptation(text))) {
    const pending = last.background === true && pendingTvAdaptation(last);
    if (pending) {
      const status = JSON.stringify({ subAction: 'status', ...pending });
      const choice = position && last.kind === 'adapt_analyze'
        ? ' If selecting a direction for drafting, use the ID at one-based position ' + position + ' in the returned directionOrder, not the number. Do not ask again.'
        : '';
      const retry = last.kind === 'adapt_draft_script'
        ? ' If that earlier draft failed and the current user explicitly requests a retry, retry draft_script once. Keep the same direction and duration. Never ask for the same confirmation twice.'
        : '';
      return 'Only if continuing this TV adaptation, read the saved result once via adapt_drama params=' + status +
        '.' + retry + ' On success honor the latest request immediately.' + choice +
        ' For a direction choice call draft_script with the corresponding saved suggestionId and these analysisId and runId. Carry requested output seconds in targetDurationSec. Build only an explicitly approved saved revision. Ignore this for unrelated or new tasks. ' + TV_BACKGROUND_GUIDANCE;
    }
    if (last.phase === 'analysis' && last.status === 'succeeded' &&
        typeof last.analysisId === 'string' && typeof last.runId === 'string') {
      const suggestionId = position && typeof last.directionOrder === 'string' && last.directionOrder.length <= 1024
        ? last.directionOrder.split(',')[position - 1] : undefined;
      if (suggestionId) {
        const guidance = tvAdaptationGuidance(tvAdaptationSelection({
          subAction: 'draft_script', analysisId: last.analysisId, runId: last.runId, suggestionId,
        }));
        if (guidance) return 'Only if the user is selecting this option for drafting, follow the card mapping below. For questions, edits or a new task, honor the latest message instead.\n' + guidance;
      }
    }
    return 'If continuing the TV adaptation, use the same analysisId and runId. For a direction choice call adapt_drama draft_script with suggestionId and any user requirements, including targetDurationSec for output seconds. Keep these on retry. Review only the returned shots and savedDurationSec. Save changes via the tool before claiming them. Build only the approved saved revision. Ignore this guidance for a new task.';
  }
  if (!requested) return;
  const url = link && URL.parse(link);
  const videoSource = current.attachments?.some(a => a.modality === 'video' || a.mimeType?.startsWith('video/') || VIDEO_EXT.test(a.title));
  if (!videoSource && url && (VIDEO_EXT.test(url.pathname) || isTvAdaptPlatformPage(url) || /短[剧劇]|drama/i.test(text))) {
    return 'Ask for a local video upload and wait. Do not fetch the URL or use it as story text.';
  }
  if (videoSource || /短[剧劇片]|[剧劇]本|故事|[剧劇]情|视频|影片|電影|电影|\b(?:film|drama|story|script|video|episode)\b|ドラマ|드라마/iu.test(text)) {
    return 'If the user asks to turn a supplied story, script or video into a short drama, start with opendesign_studio_action(studio="tv", action="adapt_drama", params.subAction="analyze"). Use storyText for a written source, uploadId for an attached video. Omit targetDurationSec unless the user specified output seconds. ' + TV_BACKGROUND_GUIDANCE + ' On success the card lists directions. Show relationships, then ask the user to choose from the card without repeating or reordering choices. Skip template selection and project creation. Do not apply this to original briefs, other media, questions or negated requests.';
  }
}

// The authenticated build already persisted a canvas. Expose the same stable
// artifact as opendesign_present even if the model skips that optional call.
// Never use a URL or an artifact object supplied by the screenplay.
export function builtAdaptationCanvas(value: Record<string, unknown>) {
  const { projectId, canvasId, workflow } = value;
  if (value.studio !== 'tv' || value.action !== 'adapt_drama' || value.subAction !== 'build_workflow' ||
      value.phase !== 'workflow' || value.status !== 'succeeded' ||
      typeof projectId !== 'string' || !/^[\w-]{1,128}$/.test(projectId) ||
      typeof canvasId !== 'string' || !/^[\w-]{1,128}$/.test(canvasId) ||
      !workflow || typeof workflow !== 'object' || Array.isArray(workflow)) return;
  const saved = workflow as Record<string, unknown>;
  const embedPath = buildTvCanvasArtifactUrl(projectId, canvasId);
  if (saved.projectId !== projectId || saved.canvasId !== canvasId || value.embedPath !== embedPath) return;
  const title = typeof saved.adaptedTitle === 'string' ? saved.adaptedTitle.trim().slice(0, 256) : '';
  const now = Date.now();
  return {
    id: 'tv:' + projectId + ':' + canvasId, kind: 'web' as const, title: title || 'TV Studio',
    subtitle: 'TV Studio', projectId, canvasId, url: embedPath, embedPath, createdAt: now, updatedAt: now,
  };
}
