/**
 * Deterministic slash/natural-language intent parser and casual-chat fallback
 * replies for the Personal Agent (Odi) runtime.
 */
import {
  DEFAULT_PERSONAL_AGENT_NAME,
  type ManagedSessionSummary,
  type PersonalAgentMemoryScope,
  type PersonalAgentScheduleCadence,
} from '../../shared/personal-agent.ts';
import { formatPaTemplate, paRuntimeMessages } from './i18n.ts';
import type { ExtractedMemoryCandidate } from './memory-extractor.ts';
import type { ChannelDeployTargetKind } from './types.ts';

export type DetectedIntent =
  | { kind: 'help' }
  | { kind: 'sessions_list' }
  | { kind: 'sessions_inspect'; target?: string }
  | { kind: 'sessions_search'; query: string }
  | { kind: 'sessions_use'; target: string; prompt?: string }
  | { kind: 'sessions_rename'; target: string; title: string }
  | { kind: 'sessions_approve'; target?: string; approvalId?: string }
  | { kind: 'sessions_reject'; target?: string; approvalId?: string }
  | { kind: 'sessions_stop'; target?: string }
  | { kind: 'deploy'; subAction?: 'publish' | 'status' | 'stop'; target?: string; targetKind?: ChannelDeployTargetKind }
  | { kind: 'memory_list' }
  | { kind: 'memory_upsert'; scope: PersonalAgentMemoryScope; key: string; content: string }
  | { kind: 'memory_delete'; idOrKey: string }
  | { kind: 'compact'; focus?: string }
  | { kind: 'history_search'; query: string; platform?: string }
  | { kind: 'schedule_create'; title: string; prompt: string; cadence: PersonalAgentScheduleCadence }
  | { kind: 'persona_update'; persona: string }
  | { kind: 'new_task'; prompt?: string }
  | { kind: 'continue_active'; prompt: string }
  | { kind: 'clarify_task'; prompt: string }
  | { kind: 'casual_chat'; text: string }
  | { kind: 'run_task'; prompt: string; title?: string };

export const BRAINSTORM_OR_HOLD_RE = /(?:^(?:先(?:别|不)(?:做|生图|生成|建|写|动|开始)|暂时(?:别|不要?)(?:做|生图|生成|建|写|动|开始)|暂缓|先暂停|先不用做|不用做(?:了|这个)|hold\s+off\b|not\s+now\b)|(?:^|[，,。；;！!\s])(?:先别(?:做|生图|生成|建|写|动)|不用(?:生图|生成)|只聊|先聊聊|聊聊(?:进度|想法|方向|创意)?|顺便聊聊|想(?:几个|三个|一些).*(?:方向|创意|点子|方案)|don'?t\s+(?:build|generate|create|make)\s+yet|do\s+not\s+(?:build|generate|create|make)\s+yet|brainstorm\b|just\s+(?:ideas|chat|discuss)\b))/i;
const EXPLICIT_CANCEL_CHAT_RE = /^(?:算了|不用了|不用做了|取消(?:这个|刚才|任务)?|先不做了|别做了|别做这个|不要做了|never\s*mind|scratch that|forget that|cancel(?:\s+(?:it|this|that))?)[！!。.?？\s]*$/i;
const FOLLOWUP_EDIT_RE = /^(?:把|将|改成|改为|修改|调整|换成|替换|加上|增加|去掉|删掉|放大|缩小|优化一下|润色一下|change\b|modify\b|update\b|adjust\b|replace\b|make\s+(?:it|the)\b|tweak\b|fix\b|add\s+(?:a|an|the|more)\b|remove\s+(?:the)\b)/i;
const UNDERSPECIFIED_ZERO_BACKBONE_RE = /^(?:(?:帮我|请)?(?:做个?|做一个|搞个?|建个?|生成个?|来个?)\s*(?:关于\S{1,8}的)?(?:东西|项目|作品)|something\s+about\s+\S+|(?:帮我|请)?(?:做个?|做一个|建个?)\s*(?:赛博朋克|古风|科幻|二次元|极简)?\s*(?:游戏|网站|网页|视频|应用|app)|(?:make|build|create)\s+(?:a|an)\s+(?:cyberpunk\s+|sci-fi\s+|minimal\s+)?(?:game|site|website|app|video))[!！.。?？\s]*$/i;

export function hasChineseChars(s: string): boolean {
  return /[\u4e00-\u9fff]/.test(s);
}

export function formatSessionLine(s: ManagedSessionSummary, index: number, activeId: string | null): string {
  const activeMark = s.chatId === activeId ? ' (focused)' : '';
  const badges: string[] = [s.state];
  if (s.artifactCount > 0) badges.push(`${s.artifactCount} artifact${s.artifactCount === 1 ? '' : 's'}`);
  if (s.pendingApprovalCount > 0) badges.push(`${s.pendingApprovalCount} approval pending`);
  return `#${index + 1} ${s.title}${activeMark} — ${badges.join(' · ')} [${s.chatId.slice(0, 8)}]`;
}

export function parseSlash(text: string): { command: string; args: string } | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return null;
  const match = /^\/([a-zA-Z][a-zA-Z0-9_-]{0,31})(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!match) return null;
  return { command: match[1]!.toLowerCase(), args: (match[2] ?? '').trim() };
}

function parseMemoryInput(raw: string): { scope: PersonalAgentMemoryScope; key: string; content: string } | null {
  let body = raw.trim();
  if (!body) return null;
  let scope: PersonalAgentMemoryScope = 'user_profile';
  if (/^(working|note|working_memory)\s*:\s*/i.test(body)) {
    scope = 'working_memory';
    body = body.replace(/^(working|note|working_memory)\s*:\s*/i, '').trim();
  } else if (/^(profile|user_profile)\s*:\s*/i.test(body)) {
    scope = 'user_profile';
    body = body.replace(/^(profile|user_profile)\s*:\s*/i, '').trim();
  }
  const eqIdx = body.indexOf('=');
  if (eqIdx > 0 && eqIdx < 60) {
    const key = body.slice(0, eqIdx).trim();
    const content = body.slice(eqIdx + 1).trim();
    if (key && content) return { scope, key, content };
  }
  const slug = `note_${Date.now().toString(36).slice(-4)}`;
  return { scope, key: slug, content: body };
}

export function detectIntent(
  text: string,
  explicitCmd?: string,
  explicitArgs?: string,
  context?: { hasActiveSession?: boolean; hasAttachments?: boolean; replyToWorker?: boolean },
): DetectedIntent {
  const trimmed = text.trim();
  const parsed = explicitCmd ? { command: explicitCmd.toLowerCase(), args: (explicitArgs ?? '').trim() } : parseSlash(trimmed);

  if (parsed) {
    const { command, args } = parsed;
    if (command === 'help') return { kind: 'help' };
    if (command === 'sessions' || command === 'tasks' || command === 'status') return { kind: 'sessions_list' };
    if (command === 'inspect') return { kind: 'sessions_inspect', target: args || undefined };
    if (command === 'find' || command === 'search') return { kind: 'sessions_search', query: args };
    if (command === 'use' || command === 'focus') {
      const m = /^(\S+)(?:\s+([\s\S]+))?$/.exec(args);
      if (m) return { kind: 'sessions_use', target: m[1]!, prompt: m[2]?.trim() || undefined };
      return { kind: 'sessions_list' };
    }
    if (command === 'rename') {
      const m = /^(\S+)\s+([\s\S]+)$/.exec(args);
      if (m) return { kind: 'sessions_rename', target: m[1]!, title: m[2]!.trim() };
      return { kind: 'sessions_list' };
    }
    if (command === 'approve') {
      const tokens = args.split(/\s+/).filter(Boolean);
      return { kind: 'sessions_approve', target: tokens[0], approvalId: tokens[1] };
    }
    if (command === 'reject') {
      const tokens = args.split(/\s+/).filter(Boolean);
      return { kind: 'sessions_reject', target: tokens[0], approvalId: tokens[1] };
    }
    if (command === 'stop') return { kind: 'sessions_stop', target: args || undefined };
    if (command === 'deploy' || command === 'publish') {
      const tokens = args.split(/\s+/).filter(Boolean);
      const firstLower = tokens[0]?.toLowerCase();
      let subAction: 'publish' | 'status' | 'stop' = 'publish';
      if (command === 'deploy' && (firstLower === 'stop' || firstLower === 'status' || firstLower === 'publish')) {
        subAction = firstLower;
        tokens.shift();
      }
      let targetKind: ChannelDeployTargetKind | undefined;
      const kindLower = tokens[0]?.toLowerCase();
      if (kindLower === 'game' || kindLower === 'design' || kindLower === 'motion') {
        targetKind = tokens.shift()!.toLowerCase() as ChannelDeployTargetKind;
      }
      return { kind: 'deploy', subAction, targetKind, target: tokens[0] };
    }
    if (command === 'memory' || command === 'memories') return { kind: 'memory_list' };
    if (command === 'remember') {
      const parsedMem = parseMemoryInput(args);
      if (parsedMem) return { kind: 'memory_upsert', ...parsedMem };
      return { kind: 'memory_list' };
    }
    if (command === 'forget') return { kind: 'memory_delete', idOrKey: args };
    if (command === 'compact') return { kind: 'compact', focus: args || undefined };
    if (command === 'recall' || command === 'history') return { kind: 'history_search', query: args };
    if (command === 'schedule' || command === 'followup' || command === 'routine') {
      const m = /^(once|hourly|daily|weekly)\s+([\s\S]+)$/i.exec(args);
      const cadence: PersonalAgentScheduleCadence = m ? (m[1]!.toLowerCase() as PersonalAgentScheduleCadence) : 'daily';
      const body = (m ? m[2]! : args).trim();
      if (body) {
        return { kind: 'schedule_create', title: body.slice(0, 60), prompt: body, cadence };
      }
      return { kind: 'sessions_list' };
    }
    if (command === 'persona') {
      if (args) return { kind: 'persona_update', persona: args };
      return { kind: 'help' };
    }
    if (command === 'new') return { kind: 'new_task', prompt: args || undefined };
  }

  const lower = trimmed.toLowerCase();

  const schedZh = /^(?:每天|每日)(?:早上|晚上|帮我|提醒我)?\s*(.+)$/.exec(trimmed);
  if (schedZh && schedZh[1]?.trim()) {
    const body = schedZh[1].trim();
    return { kind: 'schedule_create', title: body.slice(0, 60), prompt: body, cadence: 'daily' };
  }
  const schedWeekZh = /^(?:每周|每星期)(?:帮我|提醒我)?\s*(.+)$/.exec(trimmed);
  if (schedWeekZh && schedWeekZh[1]?.trim()) {
    const body = schedWeekZh[1].trim();
    return { kind: 'schedule_create', title: body.slice(0, 60), prompt: body, cadence: 'weekly' };
  }
  const schedHourZh = /^每小时(?:帮我|提醒我)?\s*(.+)$/.exec(trimmed);
  if (schedHourZh && schedHourZh[1]?.trim()) {
    const body = schedHourZh[1].trim();
    return { kind: 'schedule_create', title: body.slice(0, 60), prompt: body, cadence: 'hourly' };
  }
  const schedTaskZh = /^(?:定时任务|定期跟进)[：:\s]+(.+)$/.exec(trimmed);
  if (schedTaskZh && schedTaskZh[1]?.trim()) {
    const body = schedTaskZh[1].trim();
    return { kind: 'schedule_create', title: body.slice(0, 60), prompt: body, cadence: 'daily' };
  }
  const schedEn = /^(?:every\s+(day|week|hour)|schedule\s+(daily|weekly|hourly|once))(?:\s+(?:remind me to|to|check))?\s+(.+)$/i.exec(trimmed);
  if (schedEn && schedEn[3]?.trim()) {
    const rawCadence = (schedEn[1] || schedEn[2] || 'daily').toLowerCase();
    const cadence: PersonalAgentScheduleCadence =
      rawCadence === 'week' || rawCadence === 'weekly'
        ? 'weekly'
        : rawCadence === 'hour' || rawCadence === 'hourly'
          ? 'hourly'
          : rawCadence === 'once'
            ? 'once'
            : 'daily';
    const body = schedEn[3].trim();
    return { kind: 'schedule_create', title: body.slice(0, 60), prompt: body, cadence };
  }

  if (
    /^(list|show|view)\s+(all\s+|my\s+)?(sessions|tasks|conversations)\b/.test(lower)
    || /^(有哪些会话|我的会话|查看会话列表|我的任务|有哪些任务|任务进度|查看任务)/.test(trimmed)
  ) {
    return { kind: 'sessions_list' };
  }

  const inspectZh = /^查看会话\s+(.+)$/.exec(trimmed);
  if (inspectZh) return { kind: 'sessions_inspect', target: inspectZh[1]!.trim() };
  const inspectEn = /^inspect\s+(?:session\s+)?(\S+)$/i.exec(trimmed);
  if (inspectEn) return { kind: 'sessions_inspect', target: inspectEn[1]!.trim() };

  const searchZh = /^(?:搜索会话|找一下|查找会话)\s+(.+)$/.exec(trimmed);
  if (searchZh) return { kind: 'sessions_search', query: searchZh[1]!.trim() };
  const searchEn = /^(?:search|find)\s+sessions?\s+(.+)$/i.exec(trimmed);
  if (searchEn) return { kind: 'sessions_search', query: searchEn[1]!.trim() };

  const useZh = /^继续会话\s+(\S+)(?:\s+([\s\S]+))?$/.exec(trimmed);
  if (useZh) return { kind: 'sessions_use', target: useZh[1]!, prompt: useZh[2]?.trim() || undefined };

  if (/^(同意审批|批准|同意执行)$/.test(trimmed)) return { kind: 'sessions_approve' };
  if (/^(拒绝审批|拒绝执行)$/.test(trimmed)) return { kind: 'sessions_reject' };
  if (/^(停止任务|取消任务|停止当前任务)$/.test(trimmed)) return { kind: 'sessions_stop' };
  if (/^(部署上线|发布上线|上线发布|publish live)$/i.test(trimmed)) return { kind: 'deploy' };

  if (/^(查看记忆|我的记忆|记住了什么)$/.test(trimmed)) return { kind: 'memory_list' };
  const remZh = /^记住[：:]?\s*([\s\S]+)$/.exec(trimmed);
  if (remZh) {
    const parsedMem = parseMemoryInput(remZh[1]!);
    if (parsedMem) return { kind: 'memory_upsert', ...parsedMem };
  }
  const forgetZh = /^(?:忘掉|忘记|删除记忆)\s+(.+)$/.exec(trimmed);
  if (forgetZh) return { kind: 'memory_delete', idOrKey: forgetZh[1]!.trim() };

  if (/^(?:压缩上下文|整理上下文|总结上下文|compact\s+context|compact\s+history)$/i.test(trimmed)) {
    return { kind: 'compact' };
  }
  const extractPlatformHint = (raw: string): string | undefined => {
    const lowerRaw = raw.toLowerCase();
    if (/飞书|lark|feishu/.test(lowerRaw)) return 'feishu';
    if (/微信|wechat/.test(lowerRaw)) return 'wechat';
    if (/discord/.test(lowerRaw)) return 'discord';
    if (/\bqq\b/.test(lowerRaw)) return 'qq';
    if (/telegram|\btg\b/.test(lowerRaw)) return 'telegram';
    if (/slack/.test(lowerRaw)) return 'slack';
    return undefined;
  };
  const extractCleanRecallQuery = (raw: string): string => raw
    .replace(/(?:之前|以前|上周|昨天|前几天|刚才|历史记录|历史消息|历史|会话和|会话|对话|消息|聊过什么|说过什么|讨论过什么|关于|的|在飞书上?|在微信上?|在\s*(?:discord|slack|telegram|qq|feishu|lark|wechat)\s*上?)/gi, ' ')
    .replace(/[？?！!。,.，]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const recallZh = /^(?:回忆一下|回想一下|搜索历史|查一下历史|查找历史|帮我?查(?:一下)?.*(?:历史|会话|聊过|讨论过)|找一下.*(?:之前|历史|会话))\s*(.*)$/.exec(trimmed);
  if (recallZh) {
    const tail = (recallZh[1] || trimmed).trim();
    const platform = extractPlatformHint(trimmed);
    const cleaned = extractCleanRecallQuery(tail);
    return { kind: 'history_search', query: cleaned || (platform ? '' : tail), platform };
  }
  const recallEn = /^(?:what did we (?:discuss|talk about|decide|build)(?:\s+about)?|find (?:past|earlier|archived) (?:messages|history|sessions)(?:\s+about)?|recall)\s+(.+)$/i.exec(trimmed);
  if (recallEn?.[1]?.trim()) {
    const platform = extractPlatformHint(recallEn[1]);
    return { kind: 'history_search', query: recallEn[1].replace(/[?.!]+$/g, '').trim(), platform };
  }

  if (/^(继续|接着|continue\b|follow\s*up\b)/i.test(trimmed)) {
    return { kind: 'continue_active', prompt: trimmed };
  }

  const greeting = trimmed.replace(/^(?:odi(?![a-z])|欧滴|欧弟)[，,！!。.?？\s]*/i, '');
  if (
    !greeting
    || /^(hi|hello|hey|good morning|good afternoon|good evening|thanks|thank you|ok|okay|got it|cool|nice|what can you do|who are you)\b[!.?？\s]*$/i.test(greeting)
    || /^(你好|嗨|哈喽|在吗|早上好|下午好|晚上好|谢谢|多谢|好的|收到|明白|不错|你能做什么|你会做什么|你是谁)[！!。.?？\s]*$/.test(greeting)
    || /^(?:hi|hello|hey|你好|嗨|哈喽)[，,\s]*(?:odi|欧滴|欧弟)[！!。.?？\s]*$/i.test(trimmed)
  ) {
    return { kind: 'casual_chat', text: trimmed };
  }

  const hasBuildVerb = /(生成|制作|创建|画|写|做一?[个张条部款份套集段首支]|帮我做|帮我建|帮我写|帮我画|设计|渲染|build\b|create\b|make\b|generate\b|design\b|render\b|write\b|deploy\b|publish\b)/i.test(trimmed);
  if (BRAINSTORM_OR_HOLD_RE.test(trimmed)) {
    return { kind: 'casual_chat', text: trimmed };
  }
  if (!hasBuildVerb) {
    const isZhMetaQuestion = /(你|您|odi|欧滴|欧弟|iris).*(是不是|能不能|可以|支持|怎么).*(多(个|条)?任务|并行|同时|异步|后台|记忆|渠道|功能|怎么用|干什么|做什么)/i.test(trimmed)
      || /(可以|能)(同时|并行).*(任务|执行|运行)/.test(trimmed);
    const isEnMetaQuestion = /\b(can you|do you|are you able to)\s+(run|handle|do|execute)\s+(multiple|parallel|concurrent|background)\s+tasks?\b/i.test(trimmed)
      || /\bhow do (i|you)\s+(use|work|connect)\b/i.test(trimmed);
    if (isZhMetaQuestion || isEnMetaQuestion) {
      return { kind: 'casual_chat', text: trimmed };
    }
  }

  if (context?.hasActiveSession && (context.replyToWorker || FOLLOWUP_EDIT_RE.test(trimmed))) {
    return { kind: 'continue_active', prompt: trimmed };
  }

  if (!hasBuildVerb && !context?.hasAttachments) {
    return { kind: 'casual_chat', text: trimmed };
  }
  if (/[?？]\s*$/.test(trimmed) && !/^(请|麻烦|能不能|可以)?(帮我)?(生成|制作|创建|做|画|写|设计|build|create|make|generate|design)\b/i.test(trimmed)) {
    return { kind: 'casual_chat', text: trimmed };
  }

  if (!context?.hasAttachments && UNDERSPECIFIED_ZERO_BACKBONE_RE.test(trimmed)) {
    return { kind: 'clarify_task', prompt: trimmed };
  }

  return { kind: 'run_task', prompt: trimmed };
}

export function buildFriendlyChatReply(
  text: string,
  autoSaved: readonly ExtractedMemoryCandidate[],
  sessionCount: number,
  memoryCount: number,
  agentName: string = DEFAULT_PERSONAL_AGENT_NAME,
): string {
  const copy = paRuntimeMessages(hasChineseChars(text));
  if (autoSaved.length > 0) {
    const summary = autoSaved.map((m) => m.content).join(copy.memoryJoiner);
    return formatPaTemplate(copy.chatRemembered, { summary });
  }
  if (/thank|谢谢|多谢/i.test(text)) {
    return copy.chatThanks;
  }
  if (EXPLICIT_CANCEL_CHAT_RE.test(text.trim())) {
    return hasChineseChars(text)
      ? '好的，已取消这项任务。随时告诉我接下来想做什么。'
      : "Okay, cancelled — let me know whenever you're ready for something else.";
  }
  if (BRAINSTORM_OR_HOLD_RE.test(text)) {
    return copy.chatBrainstorm;
  }
  if (/(多个任务|多条任务|并行|同时|multiple tasks|parallel|concurrent)/i.test(text)) {
    return formatPaTemplate(copy.chatParallel, { sessionCount });
  }
  if (/what can you do|who are you|你能做什么|你会做什么|你是谁/i.test(text)) {
    const displayName = agentName === DEFAULT_PERSONAL_AGENT_NAME
      ? formatPaTemplate(copy.chatDefaultDisplayName, { name: agentName })
      : agentName;
    return formatPaTemplate(copy.chatCapabilities, {
      displayName,
      sessionCount,
      memoryCount,
    });
  }
  return formatPaTemplate(copy.chatGreeting, {
    name: agentName,
    sessionCount,
  });
}
