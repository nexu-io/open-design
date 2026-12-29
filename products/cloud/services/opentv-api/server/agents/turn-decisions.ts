import type { AgentExplicitSettings, AgentMessage, AgentSession } from '../../../../packages/opentv-shared/types.ts';

type Media = 'image' | 'video' | 'audio';
type Source = Partial<Record<Media, string>>;
type Decision = { key: string; value: string; messageId: string };
const media = ['image', 'video', 'audio'] as const;
const providerNames = new Map([
  ['atlascloud', 'atlascloud'], ['opendesign', 'opendesign-account'], ['opendesign-account', 'opendesign-account'],
  ['fal', 'fal'], ['fal.ai', 'fal'], ['wavespeed', 'wavespeed'], ['wavespeedai', 'wavespeed'],
  ['openai', 'openai'], ['openrouter', 'openrouter'], ['gemini', 'gemini'], ['local-minimax-h3', 'local-minimax-h3'],
]);

// Keep punctuation inside quotes/code from turning examples into separate instructions.
// Slice the original text so unclassified history (including quotes) stays intact.
function* clauses(content: string) {
  const masked = content.replace(
    /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`|“[^”]*”|「[^」]*」|"[^"\n]*"|(?<=^|\n)[ \t]*>[^\n]*/g,
    match => '\0'.repeat(match.length),
  );
  const separated = masked.replace(/\.(?=\s)/g, '。');
  for (const match of separated.matchAll(/[^。！？!?；;\n]+[。！？!?；;]?|[。！？!?；;\n]+/g)) {
    const sentence = content.slice(match.index, match.index + match[0].length);
    if (/[<>?？“”"「」`]|~~~|如果|假如|是否|要是|假设|除非|\b(if|could|would|unless)\b/i.test(sentence)) {
      yield { part: sentence, text: '' };
      continue;
    }
    let affected: readonly Media[] = media;
    let once = false;
    for (const part of sentence.split(/(?<=[，,])/)) {
      const text = part.trim().replace(/[。.;；，,！!]$/, '').trim();
      const kinds = media.filter(type => ({
        image: /图像|图片|绘图|images?/i, video: /视频|videos?/i, audio: /音频|配音|audio/i,
      })[type].test(text));
      // "图片不用 A，改用 B" changes images only. A new sentence resets the scope.
      if (kinds.length) affected = kinds;
      if (/^(?:本轮|这次|仅本轮|this turn)/i.test(text)) once = true;
      yield { part, text, affected, once };
    }
  }
}

// Open-ended production decisions use the explicit "确认 名称：值" form below.
const preserveTarget = /^(?:第[一二三四五六七八九十百零两\d]{1,5}(?:个)?镜(?:头)?|旁白|原片|配音|配乐|画风|角色|字幕|台词|背景音乐|首帧|尾帧|voiceover|original|soundtrack|shot \d+)$/i;

export class AgentSettingsConflict extends Error {}

// Project only explicit user statements. Never mine model responses, file contents,
// node labels or defaults for permissions. Replay the saved log so edits/corrections
// supersede an individual fact without a second, independently mutable memory store.
export function resolveTurnDecisions(
  history: AgentMessage[], current: AgentMessage, session: Pick<AgentSession, 'agentId' | 'modelId' | 'mode'>,
  selected: string[], archived: Decision[] = [],
) {
  const settings = current.explicitSettings;
  validateSettings(settings, session, selected);
  const facts = new Map<string, Decision>();
  const sources: Source = {};
  for (const { key, value, messageId } of archived) {
    facts.set(key, { key, value, messageId });
    for (const type of media) if (key === type + 'Provider') sources[type] = value;
  }
  const prior: AgentMessage[] = [];
  const currentPins: Source = {};
  const temporary: Source = {};
  const denied = new Map<Media, Set<string>>();

  for (const msg of [...history, current]) {
    if (msg.role !== 'user') {
      // Tool use can split one answer across multiple messages. Its user
      // prompt may also have been projected entirely into confirmed decisions.
      if (msg.role === 'assistant' && (msg.content.trim() || msg.toolCalls?.length)) prior.push(msg);
      continue;
    }
    const put = (key: string, value?: string) => {
      facts.delete(key);
      if (value) facts.set(key, { key, value: value.slice(0, 240), messageId: msg.id });
    };
    const remaining: string[] = [];
    for (const { part, text, affected = media, once } of clauses(msg.content)) {
      if (!text) {
        remaining.push(part);
        continue;
      }
      const source = text
        .replace(/^(?:这部片|本项目|整个项目|以后|本轮|这次|仅本轮|this turn)的?/i, '')
        .replace(/^(?:图像|图片|视频|音频|配音|绘图|媒体|和|与|、|都|生成|images?|videos?|audio|and|\s)+/i, '')
        .match(/^(只用|仅用|只能用|必须用|改用|切换到|换成|只使用|use only|switch to|不要再?使?用|不再?使?用|别用|do not use|don't use)(.{1,72})$/i);
      const provider = source && providerNames.get(source[2].trim()
        .replace(/^(?:我自己的|我的|自己的|my\s+)/i, '').replace(/(?:api\s*key|key|订阅|账户|账号|密钥)$/i, '')
        .toLowerCase().replace(/\s/g, ''));
      const clear = /^(?:取消|解除)(?:图片|图像|视频|音频|媒体|和|与|、|的)*(?:来源|供应商)(?:限制|锁定)?$|^clear (?:media )?provider$/i.test(text);
      if (provider || clear) {
        const negative = /^(?:不|别|do)/i.test(source?.[1] ?? '');
        const correction = /^(?:改用|切换到|换成|switch to)/i.test(source?.[1] ?? '');
        for (const type of affected) {
          const key = type + 'Provider';
          if (negative && provider) {
            if (msg === current) {
              if (!denied.has(type)) denied.set(type, new Set());
              denied.get(type)!.add(provider);
            } else if (!once && sources[type] === provider) {
              delete sources[type];
              put(key);
            }
          } else if (provider) {
            if (msg === current) {
              const changes = once ? temporary : currentPins;
              if (changes[type] && changes[type] !== provider && !correction) {
                throw new AgentSettingsConflict('本轮指定了多个生成来源，请确认后发送。');
              }
              changes[type] = provider;
            }
            if (!once) {
              sources[type] = provider;
              put(key, provider);
            }
          } else {
            delete currentPins[type];
            delete temporary[type];
            delete sources[type];
            put(key);
          }
        }
        continue;
      }
      // Named confirmations work for arbitrary production decisions, e.g.
      // "确认 服装：红色大衣", "确认 服装：蓝色大衣", "取消确认 服装".
      const confirm = text.match(/^(?:确认|锁定|confirm)\s*([^:：=]{1,32})[:：=]\s*(.+)$/i);
      const revoke = text.match(/^(?:取消确认|解除锁定|撤销确认|forget)\s*(.{1,32})$/i);
      if (confirm || revoke) {
        put('user:' + (confirm ?? revoke)![1].trim(), confirm?.[2]);
        continue;
      }
      const preserved = text.match(/^(?:保留|锁定|keep )(?:原来的|原有的|the original )?(.{1,48})$|^(.{1,48}?)(?:都)?(?:定了|已确认|不改|不变)$/i);
      const change = text.match(/^(?:重做|修改|重生成|重新生成|解锁|不再保留|change |redo )(.{1,48})$/i);
      if (preserved || change) {
        const objects = (preserved?.[1] || preserved?.[2] || change?.[1] || '').split(/和|、|与| and /)
          .map(item => item.trim().replace(/^整条/, ''));
        if (change || !objects.every(target => preserveTarget.test(target))) remaining.push(part);
        for (const target of objects) {
          if (preserveTarget.test(target)) put('preserve:' + target.toLowerCase(), change ? undefined : target);
        }
        continue;
      }
      remaining.push(part);
    }
    const content = remaining.join('');
    if (msg !== current && content.trim()) prior.push({ ...msg, content });
  }

  const pending = { ...currentPins, ...temporary };
  if (settings?.requiredProviderId) {
    if (Object.values(pending).some(id => id !== settings.requiredProviderId)) {
      throw new AgentSettingsConflict('本轮文字和菜单指定的媒体来源不同，请统一后发送。');
    }
    for (const type of media) pending[type] = settings.requiredProviderId;
  }
  for (const type of media) {
    const active = pending[type] ?? sources[type];
    const excluded = denied.get(type);
    if (excluded && (!active || excluded.has(active))) {
      throw new AgentSettingsConflict('本轮明确排除了当前媒体来源，请选择其他来源后再发送。');
    }
    if (pending[type]) facts.delete(type + 'Provider');
  }
  const decisions = [...facts.values()];
  return {
    prior,
    // Keep the evidence bounded. A turn override masks an older pin for this turn only.
    decisions: [
      ...decisions.filter(d => !d.key.includes(':')),
      ...decisions.filter(d => d.key.includes(':')).slice(-20),
    ],
    requiredProviderIds: { ...sources, ...pending },
  };
}

function validateSettings(
  settings: AgentExplicitSettings | undefined,
  session: Pick<AgentSession, 'agentId' | 'modelId' | 'mode'>, selected: string[],
) {
  if (settings === undefined) return;
  const valid = settings && typeof settings === 'object' && !Array.isArray(settings)
    && Object.keys(settings).every(key => ['agentId', 'mode', 'modelId', 'executionScope', 'requiredProviderId'].includes(key))
    && (['agentId', 'mode', 'modelId'] as const).every(key => settings[key] === undefined || settings[key] === session[key])
    && (settings.executionScope === undefined || settings.executionScope === 'all'
      || (settings.executionScope === 'selected' && selected.length > 0))
    && (settings.requiredProviderId === undefined || (typeof settings.requiredProviderId === 'string'
      && /^[\w.-]{1,100}$/.test(settings.requiredProviderId)));
  if (!valid) throw new AgentSettingsConflict('本轮设置与发送内容不一致，请核对 Agent、模型、执行范围和来源。');
}

// Compact each canvas/host independently and retain original message IDs.
// Replay only the evicted portion, so edits in the visible tail can supersede it.
export function compactDecisions(session: AgentSession, evicted: AgentMessage[]) {
  let saved = session.compactedDecisions ?? [];
  const groups = new Map<string, AgentMessage[]>();
  for (const msg of evicted) {
    if (msg.role !== 'user' || !msg.agentId || !msg.canvasId) continue;
    const key = JSON.stringify([msg.agentId, msg.canvasId]);
    const group = groups.get(key) ?? [];
    group.push(msg);
    groups.set(key, group);
  }
  for (const history of groups.values()) {
    const agentId = history[0].agentId!;
    const canvasId = history[0].canvasId!;
    const match = (item: typeof saved[number]) => item.canvasId === canvasId && item.agentId === agentId;
    const { decisions } = resolveTurnDecisions(history, {
      id: '', role: 'user', content: '', createdAt: '',
    }, session, [], saved.filter(match));
    saved = [...saved.filter(item => !match(item)), ...decisions.map(d => ({ ...d, agentId, canvasId }))];
  }
  return saved;
}
