/**
 * Lightweight bilingual auto-memory extractor for Personal Agent.
 *
 * Silently extracts stable user preferences, identity details, and active
 * working goals from natural conversation while filtering single-turn modifiers
 * (e.g. bare "尽量...") and separating communication vs style preference keys.
 */
import type { PersonalAgentMemoryScope } from '../../shared/personal-agent.ts';

export type ExtractedMemoryCandidate = {
  scope: PersonalAgentMemoryScope;
  key: string;
  content: string;
};

function cleanFragment(raw: string): string {
  return raw
    .replace(/^[\s:：,，、\-—]+/, '')
    .replace(/[\s。.!！,，;；]+$/, '')
    .trim()
    .slice(0, 180);
}

const QUESTION_END_RE = /[?？]\s*$/;
const CREATION_VERB_RE = /\b(create|build|make|generate|design|render|write|deploy|publish|stop|approve|reject|inspect)\b|(创建|制作|生成|做个|做一个|做张|做一张|画张|画一张|帮我写|帮我做|设计|渲染|部署|发布|上线|停止|批准|查看会话)/i;
const SINGLE_TURN_EDIT_RE = /^(?:把|将|改成|改为|修改|调整|换成|替换|加上|增加|去掉|删掉|放大|缩小|优化|润色|改简单|改难|change\b|modify\b|update\b|adjust\b|replace\b|tweak\b|fix\b|add\b|remove\b)/i;
const COMMUNICATION_PREF_RE = /(回复|回答|语言|中文|英文|双语|简洁|简短|直接|语气|废话|分点|reply|replies|respond|response|language|chinese|english|concise|brief|short|direct|tone|bullet|markdown)/i;

function trimTrailingTaskClause(raw: string): string {
  return raw
    .replace(/[，,]\s*(?:然后|顺便|再帮我|再把|并且帮我|帮我|请帮我|then\b|and\s+(?:please|help|check|create|build|make)\b)[\s\S]*$/i, '')
    .trim();
}

function classifyPreferenceKey(content: string): 'communication_preference' | 'style_preference' {
  return COMMUNICATION_PREF_RE.test(content) ? 'communication_preference' : 'style_preference';
}

export function looksLikeTaskRequest(text: string): boolean {
  return CREATION_VERB_RE.test(text);
}

export function extractMemoriesFromMessage(text: string): ExtractedMemoryCandidate[] {
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith('/') || QUESTION_END_RE.test(trimmed)) return [];

  const isTaskOrEditTurn = looksLikeTaskRequest(trimmed) || SINGLE_TURN_EDIT_RE.test(trimmed);
  const found: ExtractedMemoryCandidate[] = [];
  const push = (scope: PersonalAgentMemoryScope, key: string, rawContent: string) => {
    const content = cleanFragment(trimTrailingTaskClause(rawContent));
    if (content.length < 2) return;
    if (found.some((item) => item.scope === scope && item.key === key)) return;
    found.push({ scope, key, content });
  };

  // Identity / addressing (ZH + EN)
  const zhName = /(?:叫我|称呼我|我叫)\s*([^\s，。,.;；!！]{1,24})/.exec(trimmed);
  if (zhName?.[1]) push('user_profile', 'name', zhName[1]);
  const enName = /\b(?:call me|my name is)\s+([A-Za-z0-9 _'-]{1,30})/i.exec(trimmed);
  if (enName?.[1]) push('user_profile', 'name', enName[1]);

  // Explicit cross-session directives (ZH + EN) — require durable future/standing markers; never bare "尽量" or "默认".
  const zhStanding = /(?:以后(?:请|都|尽量)?|今后(?:请|都|尽量)?|请始终|记住我(?:喜欢|偏好|习惯))\s*([^。.!！;；\n]{3,140})/.exec(trimmed);
  if (zhStanding?.[1]) {
    push('user_profile', classifyPreferenceKey(zhStanding[1]), zhStanding[1]);
  } else if (!isTaskOrEditTurn) {
    const zhGeneralPref = /(?:我喜欢|我偏好|我的偏好是|我平时喜欢)\s*([^。.!！;；\n]{3,140})/.exec(trimmed);
    if (zhGeneralPref?.[1]) {
      push('user_profile', classifyPreferenceKey(zhGeneralPref[1]), zhGeneralPref[1]);
    }
  }

  const enStanding = /\b(?:from now on(?:,?\s*please)?|always reply|please always|keep replies|remember (?:that )?i (?:prefer|like))\s+([^.!;,\n]{3,140})/i.exec(trimmed);
  if (enStanding?.[1]) {
    push('user_profile', classifyPreferenceKey(enStanding[1]), enStanding[1]);
  } else if (!isTaskOrEditTurn) {
    const enGeneralPref = /\b(?:i prefer)\s+([^.!;\n]{3,140})/i.exec(trimmed);
    if (enGeneralPref?.[1]) {
      push('user_profile', classifyPreferenceKey(enGeneralPref[1]), enGeneralPref[1]);
    }
  }

  // Working focus / current goal (ZH + EN) — skip one-off task commands so a single build doesn't overwrite ongoing focus.
  const zhFocus = /(?:目前在做|最近在做|这周(?:重点|目标|主要)是?|当前目标是?)\s*([^。.!！\n]{3,140})/.exec(trimmed)
    ?? (!isTaskOrEditTurn ? /(?:我在做)\s*([^。.!！\n]{3,140})/.exec(trimmed) : null);
  if (zhFocus?.[1]) push('working_memory', 'current_focus', zhFocus[1]);
  const enFocus = /\b(?:my (?:current )?goal is|this week i(?:'m| am) focused on)\s+([^.!\n]{3,140})/i.exec(trimmed)
    ?? (!isTaskOrEditTurn ? /\b(?:i(?:'m| am) working on)\s+([^.!\n]{3,140})/i.exec(trimmed) : null);
  if (enFocus?.[1]) push('working_memory', 'current_focus', enFocus[1]);

  return found;
}
