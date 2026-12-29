import { BRAND } from '../../../packages/opentv-shared/brand.ts';
import { postSpeech, voiceReadiness } from './voice-readiness.ts';
import { voiceServices } from './voice-services.ts';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import { amphionEndpoint, amphionWorker, probeAmphionLiveStatus } from './amphion-live.ts';
import { runCommand as execFileAsync } from './child-processes.ts';
import { resolveOpenSkydiveHome } from './openskydive-home.ts';
import type { ProviderService } from './providers/store.ts';
import type { ChatMessage } from './providers/atlascloud.ts';
import {
  createFreefallCommandStream,
  DEFAULT_VISION_MODEL_SPEC,
  listAvailableVisionModels,
  pickDefaultVisionModelSpec,
  type AccessibilityElement,
  type FreefallMode,
} from './freefall-engine.ts';
import {
  BUILTIN_LOCAL_VLM_MODEL_ID,
  cancelLocalModelDownload,
  deleteLocalModel,
  listLocalModels,
  startLocalModelDownload,
  startLocalVlmServer,
  stopLocalVlmServer,
} from './local-models.ts';

const voiceEnv = process.env;
const voice = voiceServices(voiceEnv);
export const streamingAsrWsUrl = () => voice.streaming?.replace(/^http/, 'ws');
const LOCAL_MLX_MODEL =
  process.env.OPENTV_VOICE_LOCAL_MLX_MODEL ||
  path.join(resolveOpenSkydiveHome(), 'mlx-router', 'qwen2.5-3b-4bit');
const AMR_MODEL = process.env.OPENTV_VOICE_AMR_MODEL || 'deepseek-v4.1-flash';
const AMR_VISION_MODEL = process.env.OPENTV_VOICE_VISION_MODEL || 'deepseek-v4-flash-vision-exp';

let cachedMlxReady: { ok: boolean; checkedAt: number; probing?: boolean } = { ok: false, checkedAt: 0 };

// Verify MLX weights are actually loaded (not merely accepting /v1/models while downloading).
async function isLocalMlxAvailable(): Promise<boolean> {
  if (!voice.mlx) return false;
  const now = Date.now();
  if (cachedMlxReady.ok && now - cachedMlxReady.checkedAt < 10_000) return true;
  if (!cachedMlxReady.ok && now - cachedMlxReady.checkedAt < 8_000) return false;
  if (cachedMlxReady.probing) return cachedMlxReady.ok;
  cachedMlxReady.probing = true;
  try {
    const res = await fetch(voice.mlx, { redirect: 'error',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: LOCAL_MLX_MODEL,
        messages: [{ role: 'user', content: 'ok' }],
        max_tokens: 1,
      }),
      signal: AbortSignal.timeout(1_200),
    });
    cachedMlxReady = { ok: res.ok, checkedAt: Date.now(), probing: false };
    return res.ok;
  } catch {
    cachedMlxReady = { ok: false, checkedAt: Date.now(), probing: false };
    return false;
  }
}

// Common ASR hallucinations produced on silent, breath, or click-noise clips.
const WHISPER_NOISE_PATTERNS = [
  /^[\s.,!?;:，。！？；：…\-—~·、'"()[\]{}]+$/,
  /^[a-zA-Z]{1,2}[.!?,，。]*$/,
  /^(谢谢观看|感谢观看|字幕|请订阅|点赞|谢谢大家|嗯|啊|哦|呃|额|喂|哈|唉|咳)[。！!.,\s]*$/,
  /^(thank you|thanks for watching|subtitles|you|bye|mbc|amara\.org|uh|um|oh|ah|hmm)[.!,\s]*$/i,
  /^以下是中文与英文混合/,
];

export interface VoiceAction {
  type:
    | 'agent.open'
    | 'agent.close'
    | 'agent.send'
    | 'agent.stop'
    | 'agent.stopAndSend'
    | 'canvas.zoomIn'
    | 'canvas.zoomOut'
    | 'canvas.fitView'
    | 'canvas.addNode'
    | 'canvas.focusNode'
    | 'canvas.updateNodePrompt'
    | 'canvas.runNode'
    | 'canvas.runWorkflow'
    | 'canvas.undo'
    | 'canvas.redo'
    | 'app.navigate'
    | 'app.openProject'
    | 'ui.clickText'
    | 'os.openApp'
    | 'os.openUrl';
  prompt?: string;
  autoRun?: boolean;
  nodeType?: 'text' | 'image' | 'video' | 'audio' | 'script';
  nodeId?: string;
  nodeIndex?: number;
  projectId?: string;
  projectIndex?: number;
  projectName?: string;
  text?: string;
  target?: 'home' | 'projects' | 'canvas' | 'remake' | 'settings' | 'export';
  appName?: string;
  url?: string;
  label?: string;
}

interface TurnPlanResponse {
  turnComplete: boolean;
  consumed?: string;
  waiting?: boolean;
  eouProbability?: number;
  eouMs?: number;
  reason?: string;
  reply: string;
  actions: VoiceAction[];
  latencyMs: number;
  source: 'emergency-stop' | 'fast-rule' | 'livekit-eou' | 'local-mlx' | 'llm' | 'fallback';
}

export interface VoiceAmrConfig {
  endpoint: string;
  apiKey: string;
}

// The direct OpenAI-compatible planner is opt-in: it is used only when both the
// endpoint and the key are set explicitly. There is no built-in endpoint and no
// key file; without them, vision falls back to ProviderService and text planning
// is reported as unavailable.
export function resolveVoiceAmrConfig(env: NodeJS.ProcessEnv = process.env): VoiceAmrConfig | null {
  const endpoint = env.OPENTV_VOICE_AMR_ENDPOINT?.trim();
  const apiKey = env.OPENDESIGN_AMR_API_KEY?.trim();
  if (!endpoint || !apiKey) return null;
  try {
    const url = new URL(endpoint);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null;
  } catch {
    return null;
  }
  return { endpoint, apiKey };
}

const AMR_NOT_CONFIGURED = '未配置云端规划服务（需设置 OPENTV_VOICE_AMR_ENDPOINT 与 OPENDESIGN_AMR_API_KEY）';

function cleanWhisperText(raw: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  // Reject single-character non-command noise blips while keeping emergency "停".
  const stripped = cleaned.replace(/[。！!.,，？?\s]/g, '');
  if (stripped.length <= 1 && stripped !== '停') return '';
  for (const pat of WHISPER_NOISE_PATTERNS) {
    if (pat.test(cleaned)) return '';
  }
  return cleaned;
}

// Local <1ms semantic EOU heuristic (inspired by Freefall's decide/local.py):
// detects obvious trailing incomplete clauses without paying a cloud LLM round-trip.
const INCOMPLETE_TRAILING_RE =
  /(?:帮我|请帮我|给我|把|将|把画布上的|画布上的|让|叫|给|对|打开|进入|切换到|切到|新建|新建一个|创建|创建一个|添加|添加一个|修改|改成|换成|变成|发送|发给|点击|点一下|搜索|查一下|找一下|然后|并且|顺便|还有|以及|或者|还是|但是|不过|因为|所以|如果|希望|想要|需要|能够|可以|应该|想要让|就是|那个|这个|一下|的|了|呢|啊|嗯|呃|额)[，,、\s]*$/;

function isLocallyIncomplete(transcript: string): boolean {
  const t = transcript.trim();
  if (t.length <= 1) return true;
  if (INCOMPLETE_TRAILING_RE.test(t)) return true;
  if (/^(?:帮我|请|我想|我要|你可以|能不能)(?:把|给|让|去|在)?[^，。！？]{0,3}$/.test(t)) {
    return true;
  }
  return false;
}

interface SelectedNodeSummary {
  id: string;
  type: string;
  label?: string;
  prompt?: string;
  hasPrompt?: boolean;
  hasOutput?: boolean;
  status?: string;
  error?: string;
}

interface TurnContext extends Record<string, unknown> {
  pathname?: string;
  agentRunning?: boolean;
  agentDock?: string;
  selectedNode?: SelectedNodeSummary | null;
  projects?: Array<{ index: number; id: string; name: string }>;
  nodeSummaries?: Array<{ index: number; id: string; type: string; label?: string; hasPrompt?: boolean; status?: string }>;
  visibleButtons?: string[];
}

// Strip common conversational fillers from the start of a spoken clause.
function stripLeadingFillers(raw: string): string {
  let s = raw.trim().replace(/^[，,。！？!?；;、\s]+/, '');
  const fillerRe = /^(?:呃|嗯|额|啊|哦|唉|那个|这个|就是|然后|接着|顺便|并且|而且|再|还有|麻烦|帮我|请帮我|请|给我)[，,、\s]*/;
  for (let i = 0; i < 6; i++) {
    const next = s.replace(fillerRe, '').trim();
    if (next === s) break;
    s = next;
  }
  return s.replace(/[。！!.,，？?；;]+$/g, '').trim();
}

// Match a single cleaned clause against <1ms instant commands.
function matchSingleClauseRule(
  rawClause: string,
  context: TurnContext,
): Omit<TurnPlanResponse, 'latencyMs' | 'source'> | null {
  const t = stripLeadingFillers(rawClause);
  if (!t) return null;
  const lower = t.toLowerCase();

  // 1. Emergency stop / abort Agent turn.
  if (
    /^(停|停一下|停止|别生成了|先停一下|中止|终止|取消生成|停掉|打断|stop|abort|cancel)$/i.test(t)
  ) {
    return {
      turnComplete: true,
      reply: context.agentRunning ? '收到，已立刻中止当前 Agent。' : '收到，当前无运行中任务。',
      actions: [{ type: 'agent.stop', label: '中止 Agent' }],
    };
  }

  // 2. Interrupt & resend new Agent prompt.
  const stopAndResend = t.match(/^(?:停|停一下|先停|别生成了|中止|打断)[，,\s]+(?:改成|换成|重发|重新写|改为|帮我改成)?(.{2,})$/);
  if (stopAndResend) {
    const newPrompt = stopAndResend[1].trim();
    return {
      turnComplete: true,
      reply: '已中止旧任务并重发新要求。',
      actions: [{ type: 'agent.stopAndSend', prompt: newPrompt, label: '打断并重发' }],
    };
  }

  // 3. Direct Agent send.
  const agentSend = t.match(/^(?:让|叫|给|向)?\s*(?:agent|助手|ai)\s*(?:帮我|去|发消息|发送|发一句|发)?[:：，,\s]*(.{2,})$/i);
  if (agentSend) {
    const prompt = agentSend[1].trim();
    if (prompt && !/^(停|停止|中止|关闭|收起|打开|展开)$/.test(prompt)) {
      return {
        turnComplete: true,
        reply: '已发给 Agent 开始执行。',
        actions: [{ type: 'agent.send', prompt, label: '发送给 Agent' }],
      };
    }
  }

  // 4. Fast canvas viewport, focus & history controls.
  if (/^(?:放大|放大一点|放大一下|放大画布|拉近|拉近一点|zoom in)$/i.test(t)) {
    return {
      turnComplete: true,
      reply: '已放大画布。',
      actions: [{ type: 'canvas.zoomIn', label: '放大画布' }],
    };
  }
  if (/^(?:放大|聚焦|定位|定位到|选|选中|看|看一下)(?:一下|到)?(?:最)?(?:左上角|第一个|第1个|那个)?(?:的)?(?:那个)?(?:图片|图像|图|视频|节点|画面)(?:吧|啊|呀)?$/.test(t)) {
    return {
      turnComplete: true,
      reply: '已聚焦左上角图片节点。',
      actions: [
        { type: 'canvas.focusNode', nodeIndex: 0, label: '聚焦左上角图片' },
      ],
    };
  }
  if (/^(?:缩小|缩小一点|缩小一下|缩小画布|拉远|拉远一点|zoom out)$/i.test(t)) {
    return {
      turnComplete: true,
      reply: '已缩小画布。',
      actions: [{ type: 'canvas.zoomOut', label: '缩小画布' }],
    };
  }
  if (/^(?:居中|居中对齐|适配画布|适应屏幕|全览|看全图|fit view)$/i.test(t)) {
    return {
      turnComplete: true,
      reply: '已居中适配画布。',
      actions: [{ type: 'canvas.fitView', label: '适配画布' }],
    };
  }
  if (/^(?:撤销|撤回|undo)$/i.test(t)) {
    return {
      turnComplete: true,
      reply: '已撤销。',
      actions: [{ type: 'canvas.undo', label: '撤销' }],
    };
  }
  if (/^(?:重做|恢复|redo)$/i.test(t)) {
    return {
      turnComplete: true,
      reply: '已重做。',
      actions: [{ type: 'canvas.redo', label: '重做' }],
    };
  }
  if (/^(?:运行工作流|全部运行|运行画布|开始生成)$/.test(t)) {
    return {
      turnComplete: true,
      reply: '已触发运行工作流。',
      actions: [{ type: 'canvas.runWorkflow', label: '运行工作流' }],
    };
  }
  if (/^(?:我希望能|希望能|帮我)?(?:重新生成|重绘|再生成|重画)(?:一下)?(?:这个|这张|当前|它)?(?:图片|图像|图|视频|节点)?$/.test(t)) {
    const sel = context.selectedNode;
    if (sel && sel.hasPrompt === false) {
      return {
        turnComplete: true,
        reply: '该节点无提示词，已直达 Agent 看图重绘。',
        actions: [
          {
            type: 'agent.send',
            prompt: `请查看当前选中的画布节点（${sel.label || sel.id}），理解其画面内容并补全提示词后重新生成一张高质量版本。`,
            label: '直达 Agent 看图重绘',
          },
        ],
      };
    }
    if (sel && sel.hasPrompt) {
      return {
        turnComplete: true,
        reply: '已触发重新生成当前节点。',
        actions: [{ type: 'canvas.runNode', nodeId: sel.id, label: '重新生成节点' }],
      };
    }
  }

  // 5. Fast add canvas node.
  const addNodeMatch = t.match(/^(?:新建|创建|添加|加)(?:一个)?\s*(视频|图片|图像|文本|文字|音频|配音|剧本|分镜)\s*节点(?:[:：，,\s]*(.+))?$/);
  if (addNodeMatch) {
    const map: Record<string, VoiceAction['nodeType']> = {
      视频: 'video',
      图片: 'image',
      图像: 'image',
      文本: 'text',
      文字: 'text',
      音频: 'audio',
      配音: 'audio',
      剧本: 'script',
      分镜: 'script',
    };
    const nodeType = map[addNodeMatch[1]] || 'video';
    const prompt = addNodeMatch[2]?.trim();
    return {
      turnComplete: true,
      reply: `已新建${addNodeMatch[1]}节点。`,
      actions: [{ type: 'canvas.addNode', nodeType, ...(prompt ? { prompt } : {}), label: `新建${addNodeMatch[1]}节点` }],
    };
  }

  // 6. Direct macOS app launch & web search shortcuts.
  const openAppMatch = t.match(/^打开\s*(飞书|lark|chrome|谷歌浏览器|safari|访达|finder|备忘录|notes|系统设置|设置|终端|terminal|微信|wechat|剪映|导出)$/i);
  if (openAppMatch) {
    const rawName = openAppMatch[1];
    if (rawName === '设置') {
      return {
        turnComplete: true,
        reply: '已打开设置中心。',
        actions: [{ type: 'app.navigate', target: 'settings', label: '打开设置' }],
      };
    }
    if (rawName === '导出') {
      return {
        turnComplete: true,
        reply: '已打开导出弹窗。',
        actions: [{ type: 'app.navigate', target: 'export', label: '打开导出' }],
      };
    }
    return {
      turnComplete: true,
      reply: `正在为你打开 ${rawName}。`,
      actions: [{ type: 'os.openApp', appName: rawName, label: `打开 ${rawName}` }],
    };
  }

  const webSearchMatch = t.match(/^(?:去浏览器|在浏览器|用浏览器|上网)?(?:搜索|搜一下|查一下|搜)\s*(.{2,})$/);
  if (webSearchMatch) {
    const q = webSearchMatch[1].trim();
    return {
      turnComplete: true,
      reply: `正在浏览器搜索「${q.slice(0, 12)}」。`,
      actions: [{ type: 'os.openUrl', url: `https://www.google.com/search?q=${encodeURIComponent(q)}`, label: `搜索 ${q.slice(0, 10)}` }],
    };
  }

  // 7. Agent panel toggle.
  if (lower === '打开agent' || lower === '打开 agent' || t === '打开助手' || t === '打开对话框' || t === '展开agent') {
    return {
      turnComplete: true,
      reply: '已展开 Agent 面板。',
      actions: [{ type: 'agent.open', label: '打开 Agent' }],
    };
  }
  if (lower === '关闭agent' || lower === '收起agent' || t === '关掉助手' || t === '收起助手') {
    return {
      turnComplete: true,
      reply: '已收起 Agent 面板。',
      actions: [{ type: 'agent.close', label: '收起 Agent' }],
    };
  }

  // 8. Fast project open by ordinal ("打开第一个项目", "打开第2个项目").
  const ordMatch = t.match(/^(?:打开|进入|切换到|切到)\s*第\s*([一二三四五六七八九十\d]+)\s*个(?:项目|作品|工程|画布)$/);
  if (ordMatch) {
    const cnMap: Record<string, number> = {
      一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
    };
    const rawNum = ordMatch[1];
    const oneBased = cnMap[rawNum] ?? Number.parseInt(rawNum, 10);
    if (Number.isFinite(oneBased) && oneBased >= 1) {
      return {
        turnComplete: true,
        reply: `正在打开第 ${oneBased} 个项目。`,
        actions: [{ type: 'app.openProject', projectIndex: oneBased - 1, label: `打开第 ${oneBased} 个项目` }],
      };
    }
  }

  // 9. Fast navigation to Projects / Home / Remake (including "我最近的项目" / "我的项目").
  if (/^(?:打开|回到|切到|切换到|去|看|查看)\s*(?:我最近的|最近的|我的|全部)?(?:项目列表|项目页|项目)$/.test(t)) {
    return {
      turnComplete: true,
      reply: '已切到项目列表。',
      actions: [{ type: 'app.navigate', target: 'projects', label: '切到全部项目' }],
    };
  }
  if (/^(?:打开|回到|切到|切换到|去)\s*(?:首页|主页|创作页)$/.test(t)) {
    return {
      turnComplete: true,
      reply: '已回到首页。',
      actions: [{ type: 'app.navigate', target: 'home', label: '回到首页' }],
    };
  }
  if (/^(?:打开|切到|切换到|去)\s*(?:短剧改编|改编工坊|短剧)$/.test(t)) {
    return {
      turnComplete: true,
      reply: '已切到短剧改编工坊。',
      actions: [{ type: 'app.navigate', target: 'remake', label: '短剧改编' }],
    };
  }

  // 10. Fast project open by fuzzy name match against live uiContext.projects (0ms!).
  const openNamed = t.match(/^(?:打开|进入|切到|切换到)\s*(.{2,24})$/);
  if (openNamed && Array.isArray(context.projects) && context.projects.length > 0) {
    const needle = openNamed[1].replace(/[《》「」"'\s·]/g, '').toLowerCase();
    if (needle.length >= 2) {
      const matched = context.projects.find((p) => {
        const norm = p.name.replace(/[《》「」"'\s·]/g, '').toLowerCase();
        return norm.includes(needle) || needle.includes(norm.slice(0, Math.min(4, norm.length)));
      });
      if (matched) {
        return {
          turnComplete: true,
          reply: `正在打开「${matched.name.slice(0, 12)}」。`,
          actions: [{ type: 'app.openProject', projectId: matched.id, projectName: matched.name, label: `打开 ${matched.name.slice(0, 10)}` }],
        };
      }
    }
  }

  // 11. Fast click visible button ("点击 XXX" / "点一下 XXX").
  const clickMatch = t.match(/^(?:点击|点一下|点开|按一下)\s*(.{1,20})$/);
  if (clickMatch && Array.isArray(context.visibleButtons)) {
    const needle = clickMatch[1].trim().toLowerCase();
    const matchedBtn = context.visibleButtons.find((b) => b.toLowerCase().includes(needle));
    if (matchedBtn) {
      return {
        turnComplete: true,
        reply: `已点击「${matchedBtn}」。`,
        actions: [{ type: 'ui.clickText', text: matchedBtn, label: `点击 ${matchedBtn}` }],
      };
    }
  }

  return null;
}

// Supports both single commands and multi-clause sentences ("呃，打开我最近的项目，然后呃打开第一个项目。") in <1ms!
function matchFastRule(
  transcript: string,
  context: TurnContext,
): Omit<TurnPlanResponse, 'latencyMs' | 'source'> | null {
  const direct = matchSingleClauseRule(transcript, context);
  if (direct) return direct;

  // Split multi-clause spoken utterances on commas/periods/conjunctions and match all clauses in <1ms.
  const parts = transcript
    .split(/[，,。！？!?；;]+|(?=\b(?:然后|接着|顺便|再帮我))/)
    .map((p) => stripLeadingFillers(p))
    .filter((p) => p.length >= 2);
  if (parts.length < 2) return null;

  const actions: VoiceAction[] = [];
  const replies: string[] = [];
  for (const part of parts) {
    const hit = matchSingleClauseRule(part, context);
    if (!hit) return null; // Fall back to LLM if any clause is free-form natural language.
    actions.push(...hit.actions);
    if (hit.reply) replies.push(hit.reply.replace(/。$/, ''));
  }
  if (actions.length === 0) return null;
  return {
    turnComplete: true,
    reply: `${replies.join('，')}。`,
    actions,
  };
}

const MACOS_APP_ALIASES: Record<string, string[]> = {
  飞书: ['Feishu', 'Lark'],
  feishu: ['Feishu', 'Lark'],
  lark: ['Lark', 'Feishu'],
  chrome: ['Google Chrome'],
  谷歌浏览器: ['Google Chrome'],
  'google chrome': ['Google Chrome'],
  safari: ['Safari'],
  finder: ['Finder'],
  访达: ['Finder'],
  notes: ['Notes'],
  备忘录: ['Notes'],
  系统设置: ['System Settings'],
  'system settings': ['System Settings'],
  terminal: ['Terminal'],
  终端: ['Terminal'],
  wechat: ['WeChat'],
  微信: ['WeChat'],
  剪映: ['JianyingPro', 'CapCut'],
  capcut: ['CapCut', 'JianyingPro'],
};

async function executeMacOsAction(action: VoiceAction): Promise<{ ok: boolean; summary: string }> {
  if (action.type === 'os.openApp' && typeof action.appName === 'string') {
    const key = action.appName.trim().toLowerCase();
    const candidates = Object.hasOwn(MACOS_APP_ALIASES, key) ? MACOS_APP_ALIASES[key] : [];
    for (const candidate of candidates) {
      try {
        await execFileAsync('open', ['-a', candidate], { timeout: 5000 });
        return { ok: true, summary: `已打开系统应用：${candidate}` };
      } catch {
        // fail-open: A localized alias may be unavailable. Try the next allowed name.
      }
    }
    return { ok: false, summary: `未在本机找到应用：${action.appName}` };
  }

  if (action.type === 'os.openUrl' && action.url) {
    let parsed: URL;
    try {
      parsed = new URL(action.url);
    } catch {
      return { ok: false, summary: '无效的 URL 地址' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, summary: '仅支持打开 http/https 链接' };
    }
    await execFileAsync('open', [parsed.toString()], { timeout: 5000 });
    return { ok: true, summary: `已在系统浏览器打开：${parsed.hostname}` };
  }

  return { ok: false, summary: `不支持的系统动作：${action.type}` };
}

// Brain 1 (LiveKit turn-detector v0.4.1-intl ONNX, ~6ms): pretrained multilingual EOU probability (zero prompts/hardcoding).
async function runLiveKitEou(
  transcript: string,
  history?: Array<{ role: 'user' | 'assistant'; text: string }>,
): Promise<{ probability: number; threshold: number; complete: boolean; ms: number } | null> {
  try {
    if (!voice.livekit) return null;
    const res = await fetch(`${voice.livekit}/eou`, { redirect: 'error',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: transcript, history: history?.slice(-2) || [], lang: 'zh' }),
      signal: AbortSignal.timeout(800),
    });
    if (!res.ok) return null;
    return (await res.json()) as { probability: number; threshold: number; complete: boolean; ms: number };
  } catch { // fail-open: Missing optional EOU service falls back to the local planner.
    return null;
  }
}

// Vision Brain (deepseek-v4-flash-vision-exp): inspects live 1280x720 screenshot and emits pure visual steps for Dexter-1-0.8B.
interface VisionDexterStep {
  op: 'dexter_click' | 'type_text' | 'press_enter' | 'wheel' | 'drag' | 'hotkey' | 'wait';
  target?: string;
  hintX?: number;
  hintY?: number;
  focus?: boolean;
  deltaY?: number;
  ctrlKey?: boolean;
  repeat?: number;
  fromX?: number;
  fromY?: number;
  toX?: number;
  toY?: number;
  key?: string;
  metaKey?: boolean;
  shiftKey?: boolean;
  text?: string;
  ms?: number;
  label?: string;
}

const VISION_STREAM_SYSTEM_PROMPT = `你是 ${BRAND.displayName} 的「流式逐行纯视觉操作规划器」，下方连接了本地鼠标模型 Dexter-1-0.8B。
你会收到当前最新的 1280x720 屏幕截图、用户目标、以及已执行过的历史步骤。

严格按 NDJSON 格式逐行输出（每行一个合法 JSON，严禁 markdown 代码块、严禁数组包装、严禁多余文字）：
第 1 行必须是摘要：
{"type":"meta","observation":"<=25字描述当前画面","reply":"<=16字中文反馈"}
接下来每行输出 1 个原子步骤（前端收到换行符就会立刻并行执行，不等后面几行）：
- 点击/聚焦：{"type":"step","op":"dexter_click","target":"Clear English visual description with location","hintX":0.17,"hintY":0.22,"focus":false,"label":"<=10字中文"}
- 缩放/滚动：{"type":"step","op":"wheel","hintX":0.5,"hintY":0.5,"deltaY":-240,"ctrlKey":true,"repeat":1,"label":"放大画布"}
- 拖动画布：{"type":"step","op":"drag","fromX":0.5,"fromY":0.5,"toX":0.7,"toY":0.5,"label":"拖动画布"}
- 输入文本：{"type":"step","op":"type_text","text":"要输入的完整中文内容","label":"写入提示词"}
- 回车：{"type":"step","op":"press_enter","label":"回车"}
- 快捷键：{"type":"step","op":"hotkey","key":"0|z|Escape","metaKey":true,"shiftKey":false,"label":"居中全览"}
- 等待：{"type":"step","op":"wait","ms":500,"label":"等待"}
最后一行必须是结束标记：
{"type":"done","done":true}  （若跨页面跳转后还需要重新截屏执行下一轮，设 "done":false）

铁律：
1. 跨页面多步任务分轮闭环：若当前在首页、目标是“打开项目页并点第一个项目”，本轮只输出点左侧「项目」+ wait(600) + {"type":"done","done":false}，绝不在首页盲点模板卡片。
2. 每个 dexter_click 必须给出你看到的精确中心归一化坐标 hintX、hintY（0~1），且 target 用清晰英文写明外观与位置。
3. 重绘空提示词图片节点时，同轮依次输出：点输入框 -> type_text(看图优化后的高质量中文提示词) -> 点右下角白色生成按钮 -> done:true。
4. dexter_click(focus: true) 本身已自动居中适配比例，不要再叠加 wheel 放大；需要恢复正常视野用 hotkey(key:"0", metaKey:true)。
5. 避开顶部居中的窄条胶囊浮窗，永远不要点胶囊浮窗里的元素！`;

function buildVisionUserMessages(input: {
  transcript: string;
  jpegBase64: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  round?: number;
  previousSteps?: string[];
}) {
  const commaIdx = input.jpegBase64.indexOf(',');
  const cleanB64 = commaIdx >= 0 ? input.jpegBase64.slice(commaIdx + 1) : input.jpegBase64;
  const prevSummary =
    input.previousSteps && input.previousSteps.length > 0
      ? `\n当前为第 ${input.round ?? 1} 轮复查。前面已执行：${input.previousSteps.join(' -> ')}。请根据当前最新截图判断是否已完成目标（done:true）或输出下一步动作。`
      : '';
  return [
    ...input.history.slice(-2).map((m) => ({ role: m.role, content: m.text })),
    {
      role: 'user',
      content: [
        { type: 'text', text: `用户目标：${input.transcript}${prevSummary}` },
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${cleanB64}` } },
      ],
    },
  ];
}

// Freefall-style LineParser streaming vision planner: emits each NDJSON action line the instant \n arrives.
function createVisionPlanNdjsonStream(input: {
  transcript: string;
  jpegBase64: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  round?: number;
  previousSteps?: string[];
}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const t0 = performance.now();
      const emit = (obj: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`${JSON.stringify({ ...obj, elapsedMs: Math.round(performance.now() - t0) })}\n`));
      };
      const amr = resolveVoiceAmrConfig();
      if (!amr) {
        emit({ type: 'meta', observation: AMR_NOT_CONFIGURED, reply: '未配置视觉规划服务' });
        emit({ type: 'done', done: true });
        controller.close();
        return;
      }

      try {
        const upstream = await fetch(amr.endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${amr.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: AMR_VISION_MODEL,
            temperature: 0.1,
            max_tokens: 600,
            reasoning_effort: 'none',
            stream: true,
            messages: [
              { role: 'system', content: VISION_STREAM_SYSTEM_PROMPT },
              ...buildVisionUserMessages(input),
            ],
          }),
          signal: AbortSignal.timeout(20_000),
        });

        if (!upstream.ok || !upstream.body) {
          emit({ type: 'error', message: `Vision stream HTTP ${upstream.status}` });
          emit({ type: 'done', done: true });
          controller.close();
          return;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let sseBuffer = '';
        let contentLineBuffer = '';
        let sawDone = false;

        const flushContentLine = (rawLine: string) => {
          const cleaned = rawLine.trim().replace(/^```(?:json|ndjson)?/i, '').replace(/```$/, '').trim();
          if (!cleaned || !cleaned.startsWith('{')) return;
          try {
            const parsed = JSON.parse(cleaned) as Record<string, unknown>;
            if (parsed.type === 'done') sawDone = true;
            emit(parsed);
          } catch {
            // Ignore malformed fragment lines.
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuffer += decoder.decode(value, { stream: true });
          let nlIdx: number;
          while ((nlIdx = sseBuffer.indexOf('\n')) !== -1) {
            const sseLine = sseBuffer.slice(0, nlIdx).trim();
            sseBuffer = sseBuffer.slice(nlIdx + 1);
            if (!sseLine.startsWith('data:')) continue;
            const payload = sseLine.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const chunk = JSON.parse(payload) as {
                choices?: Array<{ delta?: { content?: string } }>;
              };
              const delta = chunk.choices?.[0]?.delta?.content;
              if (!delta) continue;
              contentLineBuffer += delta;
              let cNl: number;
              while ((cNl = contentLineBuffer.indexOf('\n')) !== -1) {
                const fullLine = contentLineBuffer.slice(0, cNl);
                contentLineBuffer = contentLineBuffer.slice(cNl + 1);
                flushContentLine(fullLine);
              }
            } catch {
              // Ignore partial SSE JSON.
            }
          }
        }

        if (contentLineBuffer.trim()) {
          flushContentLine(contentLineBuffer);
        }
        if (!sawDone) {
          emit({ type: 'done', done: true });
        }
      } catch (err) {
        emit({ type: 'error', message: err instanceof Error ? err.message : 'vision stream error' });
        emit({ type: 'done', done: true });
      } finally {
        controller.close();
      }
    },
  });
}

async function planVisionDexterSteps(input: {
  transcript: string;
  jpegBase64: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  round?: number;
  previousSteps?: string[];
}): Promise<{ observation: string; reply: string; steps: VisionDexterStep[]; done: boolean; latencyMs: number }> {
  const t0 = performance.now();
  const amr = resolveVoiceAmrConfig();
  if (!amr) {
    return {
      observation: AMR_NOT_CONFIGURED,
      reply: '未配置视觉规划服务',
      steps: [],
      done: true,
      latencyMs: 0,
    };
  }
  const commaIdx = input.jpegBase64.indexOf(',');
  const cleanB64 = commaIdx >= 0 ? input.jpegBase64.slice(commaIdx + 1) : input.jpegBase64;
  const systemPrompt = `你是 ${BRAND.displayName} 的「闭环纯视觉操作规划器」，下方连接了本地鼠标模型 Dexter-1-0.8B。
你会收到当前最新的 1280x720 屏幕截图、用户目标、以及已执行过的历史步骤。

严格输出单行 JSON（禁止 markdown）：
{"observation":"<=25字描述当前画面","reply":"<=16字中文反馈","done":true|false,"steps":[...]}

可用 steps：
1. {"op":"dexter_click","target":"Clear English visual description WITH exact spatial position/ordinal","hintX":0.17,"hintY":0.22,"focus":false,"label":"<=10字中文标签"}（若用户说“定位/聚焦/居中看某个节点或图片”，请设 "focus":true，系统点中该视觉位置后会自动居中聚焦该节点！）
2. {"op":"wheel","hintX":0.5,"hintY":0.5,"deltaY":-240,"ctrlKey":true,"repeat":3,"label":"放大画布"}（画布缩放必须设 ctrlKey:true：deltaY<0 为放大，deltaY>0 为缩小，中心点由 hintX/hintY 决定！普通页面上下滚动设 ctrlKey:false：deltaY>0 向下滚，deltaY<0 向上滚）
3. {"op":"drag","fromX":0.5,"fromY":0.5,"toX":0.7,"toY":0.5,"label":"拖动画布"}（平移画布或拖动元素）
4. {"op":"type_text","text":"要输入到当前聚焦输入框的完整中文内容","label":"写入文本"}
5. {"op":"press_enter","label":"回车"}
6. {"op":"hotkey","key":"Escape|z|0|+|-","metaKey":false,"shiftKey":false,"label":"快捷键"}（例如关闭弹窗用 Escape；撤销用 key:"z", metaKey:true；重做用 key:"z", metaKey:true, shiftKey:true）
7. {"op":"wait","ms":500,"label":"等待加载"}

铁律（必须遵守）：
1. **跨页面操作必须分轮闭环**：如果用户说“打开左边的项目，然后打开第一个项目”，而当前屏幕还在首页（还没看到“全部项目”列表），**本轮只输出第 1 步（点左侧栏「项目」）+ wait(600)，并设 done=false**！下一轮系统会自动重新截屏发给你，等你亲眼看到“全部项目”页面后再点第一个项目！绝不要在首页盲点首页的模板卡片！
2. **给 Dexter 精准坐标提示（hintX, hintY ∈ [0, 1]）**：Dexter-1-0.8B 看不懂中文文字，只擅长视觉位置！因此对每个 dexter_click，**必须同时给出你看到的该元素中心在整张截图里的归一化坐标 hintX、hintY（0~1）**，并在 target 里用英文写清视觉位置（如 far left sidebar, 3rd item from top）。
3. **重绘空提示词图片节点**：若当前画面已选中图片节点且底部有空提示词框，可在同一轮连续输出：dexter_click(点输入框) → type_text(看图优化后的中文提示词) → dexter_click(点右下角白色生成按钮)，并设 done=true。
4. **避免画布过度缩放震荡**：dexter_click(focus: true) 本身已会自动居中并调整到合适比例，不要在 focus: true 后再叠加 wheel 放大；wheel 缩放设 repeat: 1 即可；若画面缩得太小或放得太大，优先用 hotkey(key:"0", metaKey:true) 一键适配全览，绝不来回放大缩小！
5. 避开顶部居中的窄条胶囊浮窗，永远不要点胶囊浮窗里的元素！`;

  const prevSummary =
    input.previousSteps && input.previousSteps.length > 0
      ? `\n当前为第 ${(input.round ?? 1)} 轮复查。前面已执行：${input.previousSteps.join(' -> ')}。请根据当前最新截图判断是否已完成目标（done=true）或输出下一步动作。`
      : '';

  const response = await fetch(amr.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${amr.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: AMR_VISION_MODEL,
      temperature: 0.1,
      max_tokens: 550,
      reasoning_effort: 'none',
      messages: [
        { role: 'system', content: systemPrompt },
        ...input.history.slice(-2).map((m) => ({ role: m.role, content: m.text })),
        {
          role: 'user',
          content: [
            { type: 'text', text: `用户目标：${input.transcript}${prevSummary}` },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${cleanB64}` } },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`Vision planner HTTP ${response.status}`);
  }
  const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const raw = data.choices?.[0]?.message?.content?.trim() || '{}';
  const stripped = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const s = stripped.indexOf('{');
  const e = stripped.lastIndexOf('}');
  const parsed = JSON.parse(s >= 0 && e > s ? stripped.slice(s, e + 1) : stripped) as {
    observation?: string;
    reply?: string;
    done?: boolean;
    steps?: VisionDexterStep[];
  };
  return {
    observation: typeof parsed.observation === 'string' ? parsed.observation : '',
    reply: typeof parsed.reply === 'string' ? parsed.reply : '视觉规划完成',
    steps: Array.isArray(parsed.steps) ? parsed.steps : [],
    done: Boolean(parsed.done ?? true),
    latencyMs: Math.round(performance.now() - t0),
  };
}

// Legacy fallback EOU splitter (only used if LiveKit turn-detector is offline).
const EOU_SPLITTER_SYSTEM_PROMPT = `你是通用中文口语断句器（End-of-Utterance & 子句边界检测）。只输出严格单行 JSON：
{"ready":"已语义闭合且独立可执行的前缀子句，否则空串","waiting":true|false}

判断原则：
1. 语义未闭合（缺宾语、缺动词、或同一件事还没说完）→ {"ready":"","waiting":true}。
2. 前半段已是一个独立完整的操作指令，后半段已开始说另一件事或带拖尾连接词 → ready 填前半段原文，waiting=true。
3. 整句语义已完整闭合 → ready 填整句原文，waiting=false。

通用示例：
输入: "帮我把桌面上那个" -> {"ready":"","waiting":true}
输入: "帮我把灯光调暗一点然后我觉得背景音乐" -> {"ready":"帮我把灯光调暗一点","waiting":true}
输入: "把音量调大一点" -> {"ready":"把音量调大一点","waiting":false}`;

// Brain 2 (High-precision cloud planner: deepseek-v4.1-flash): full tool routing with zero 3B hallucination.
const HIGH_PRECISION_ROUTER_SYSTEM_PROMPT = `你是 ${BRAND.displayName} 的「实时语音副导演」。根据用户口语指令 text 与界面状态 ui，输出最精准的操控动作列表（可组合多个动作）。
只输出严格单行 JSON（禁止 markdown）：
{"actions":[...],"reply":"<=14字中文回复"}

可用 actions：
- agent.open / agent.close / agent.stop
- agent.send: {"type":"agent.send","prompt":"发给右侧Agent的完整指令","label":"发给 Agent"}
- agent.stopAndSend: {"type":"agent.stopAndSend","prompt":"打断旧任务后的新指令","label":"打断重发"}
- canvas.focusNode: {"type":"canvas.focusNode","nodeIndex":0,"label":"聚焦节点"}（定位/聚焦/选中/查看已有图片/视频/节点时使用；nodeIndex=0 为最左上角节点）
- canvas.zoomIn / canvas.zoomOut / canvas.fitView / canvas.undo / canvas.redo / canvas.runWorkflow
- canvas.addNode: {"type":"canvas.addNode","nodeType":"text|image|video|audio|script","prompt":"可选","label":"新建节点"}（仅当用户明确说新建/创建/添加节点时才用！）
- canvas.updateNodePrompt: {"type":"canvas.updateNodePrompt","prompt":"完整中文提示词","autoRun":true,"label":"填提示词并生成"}
- canvas.runNode: {"type":"canvas.runNode","label":"运行当前节点"}
- app.navigate: {"type":"app.navigate","target":"home|projects|canvas|remake|settings|export","label":"切页"}
- app.openProject: {"type":"app.openProject","projectIndex":0,"projectName":"可选","projectId":"可选","label":"打开项目"}
- ui.clickText: {"type":"ui.clickText","text":"页面可见按钮精确文字","label":"点击"}
- os.openApp: {"type":"os.openApp","appName":"飞书|Google Chrome|Finder|Safari|Notes|Terminal|WeChat|CapCut","label":"打开应用"}
- os.openUrl: {"type":"os.openUrl","url":"https://...","label":"打开网页"}

核心约束：
1. 若 selectedNode.hasPrompt=false 且用户要求重绘/重新生成：用户给了新描述→canvas.updateNodePrompt(autoRun:true)；没给新描述→agent.send 看图重绘，绝不直接调用 canvas.runNode。
2. 无意义碎片（如“项目”“嗯”“呃”）返回 actions=[]。
3. 闲聊讨论短剧想法不需动界面时，actions=[]，reply 给简短建议。`;

async function runLocalMlxEou(transcript: string): Promise<{ ready: string; waiting: boolean } | null> {
  if (!voice.mlx || !(await isLocalMlxAvailable())) return null;
  let raw = '';
  try {
    const res = await fetch(voice.mlx, { redirect: 'error',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: LOCAL_MLX_MODEL,
        messages: [
          { role: 'system', content: EOU_SPLITTER_SYSTEM_PROMPT },
          { role: 'user', content: transcript },
        ],
        temperature: 0.0,
        max_tokens: 80,
      }),
      signal: AbortSignal.timeout(2_000),
    });
    if (res.ok) {
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      raw = data.choices?.[0]?.message?.content?.trim() || '';
    } else {
      cachedMlxReady = { ok: false, checkedAt: Date.now() };
    }
  } catch {
    cachedMlxReady = { ok: false, checkedAt: Date.now() };
  }
  if (!raw) return null;
  try {
    const stripped = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const s = stripped.indexOf('{');
    const e = stripped.lastIndexOf('}');
    const parsed = JSON.parse(s >= 0 && e > s ? stripped.slice(s, e + 1) : stripped) as {
      ready?: string;
      waiting?: boolean;
    };
    return {
      ready: typeof parsed.ready === 'string' ? parsed.ready.trim() : '',
      waiting: Boolean(parsed.waiting),
    };
  } catch {
    // fail-open: Ignore an invalid speculative split and keep the original utterance for turn planning.
    return null;
  }
}

// Prune irrelevant route context to cut prefill tokens by ~60-70%.
function compactContextForPlanner(context: TurnContext): Record<string, unknown> {
  const onCanvas = typeof context.pathname === 'string' && context.pathname.includes('/canvas');
  const slim: Record<string, unknown> = {
    path: context.pathname,
    agentDock: context.agentDock,
    agentRunning: Boolean(context.agentRunning),
  };
  if (onCanvas) {
    if (context.selectedNode) slim.selectedNode = context.selectedNode;
    if (Array.isArray(context.nodeSummaries) && context.nodeSummaries.length > 0) {
      slim.nodes = context.nodeSummaries.slice(0, 6);
    }
  } else if (Array.isArray(context.projects) && context.projects.length > 0) {
    slim.projects = context.projects.slice(0, 8);
  }
  if (Array.isArray(context.visibleButtons) && context.visibleButtons.length > 0) {
    slim.buttons = context.visibleButtons.slice(0, 10);
  }
  return slim;
}

function parsePlannerJson(
  raw: string,
  transcript: string,
  fallbackFinal: boolean,
): Omit<TurnPlanResponse, 'latencyMs' | 'source'> {
  const stripped = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const firstBrace = stripped.indexOf('{');
  const lastBrace = stripped.lastIndexOf('}');
  const jsonText = firstBrace >= 0 && lastBrace > firstBrace ? stripped.slice(firstBrace, lastBrace + 1) : stripped;
  const parsed = JSON.parse(jsonText) as Partial<TurnPlanResponse> & { waiting?: boolean; consumed?: string };
  const rawActions = Array.isArray(parsed.actions) ? parsed.actions : [];
  // Guard against small-model hallucinating canvas.addNode when user never asked to create a node.
  const allowsCreate = /新建|创建|添加|新增|加个|加一个|建个|建一个|再加|new|add|create/i.test(transcript);
  const actions = rawActions.filter((a) => a.type !== 'canvas.addNode' || allowsCreate);
  const waiting = fallbackFinal ? false : Boolean(parsed.waiting ?? (actions.length === 0));
  const consumed =
    typeof parsed.consumed === 'string' && parsed.consumed.trim()
      ? parsed.consumed.trim()
      : fallbackFinal || actions.length > 0
        ? transcript
        : '';
  const turnComplete = fallbackFinal ? true : actions.length > 0 || !waiting;
  return {
    turnComplete,
    consumed,
    waiting,
    reason: typeof parsed.reason === 'string' ? parsed.reason : waiting ? 'model_waiting_tail' : undefined,
    reply: typeof parsed.reply === 'string' ? parsed.reply : '',
    actions,
  };
}

// Resolve a configured OpenDesign Cloud Account or enabled BYOK provider for text turn planning.
async function resolvePlannerProviderTarget(
  providers?: ProviderService,
  modelSpec?: string,
): Promise<{ providerId: string; model?: string } | null> {
  if (!providers) return null;
  try {
    const [providerList, accountStatus] = await Promise.all([
      providers.listProviders(),
      providers.getAccountStatus().catch(() => ({ signedIn: false })),
    ]);
    const signedIn = Boolean(accountStatus?.signedIn);
    const isUsable = (p: (typeof providerList)[number] | undefined): boolean => {
      if (!p || !p.enabled) return false;
      if (p.kind === 'opendesign-account') return signedIn;
      return Boolean(p.hasApiKey) && (p.kind === 'openai-compatible' || p.kind === 'atlascloud');
    };

    const trimmedSpec = modelSpec?.trim() || '';
    if (trimmedSpec.startsWith('provider:')) {
      const rest = trimmedSpec.slice('provider:'.length);
      const sep = rest.indexOf(':');
      if (sep > 0) {
        const providerId = rest.slice(0, sep).trim();
        const model = rest.slice(sep + 1).trim();
        const match = providerList.find((p) => p.id === providerId);
        if (isUsable(match)) {
          return { providerId, model: model || match?.defaultTextModel };
        }
      }
    }

    const odProvider = providerList.find((p) => p.kind === 'opendesign-account' && isUsable(p));
    if (odProvider) {
      const catalog = await providers.listModels({ modality: 'text', providerId: odProvider.id }).catch(() => []);
      const odModels = catalog.filter((m) => m.providerId === odProvider.id);
      const preferred =
        odModels.find((m) => m.id === `opendesign:${AMR_MODEL}` || m.id === AMR_MODEL) ||
        odModels.find((m) => m.id === `opendesign:${AMR_VISION_MODEL}` || m.id === AMR_VISION_MODEL) ||
        odModels[0];
      return {
        providerId: odProvider.id,
        model: preferred?.id || odProvider.defaultTextModel || `opendesign:${AMR_MODEL}`,
      };
    }

    const byok = providerList.find((p) => p.kind !== 'opendesign-account' && isUsable(p));
    if (byok) {
      const catalog = await providers.listModels({ modality: 'text', providerId: byok.id }).catch(() => []);
      const firstModel = catalog.find((m) => m.providerId === byok.id);
      return {
        providerId: byok.id,
        model: byok.defaultTextModel || firstModel?.id,
      };
    }
  } catch {
    return null;
  }
  return null;
}

async function completePlannerJson(options: {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  maxTokens: number;
  timeoutMs: number;
  providers?: ProviderService;
  modelSpec?: string;
}): Promise<string | null> {
  const amr = resolveVoiceAmrConfig();
  if (amr) {
    const response = await fetch(amr.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${amr.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: AMR_MODEL,
        messages: options.messages,
        temperature: 0.1,
        max_tokens: options.maxTokens,
        reasoning_effort: 'none',
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`AMR HTTP ${response.status}`);
    }
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }>; };
    return data.choices?.[0]?.message?.content?.trim() || '{}';
  }

  const target = await resolvePlannerProviderTarget(options.providers, options.modelSpec);
  if (!target || !options.providers) return null;

  const result = await options.providers.generateText({
    providerId: target.providerId,
    model: target.model,
    requireExactProvider: true,
    messages: options.messages as ChatMessage[],
    temperature: 0.1,
    maxTokens: options.maxTokens,
    responseFormat: { type: 'json_object' },
    signal: AbortSignal.timeout(options.timeoutMs),
  });
  return result.content?.trim() || '{}';
}

// Brain 2: High-precision cloud planner (explicit AMR override or ProviderService account/BYOK).
async function planTurnWithCloudRouter(input: {
  transcript: string;
  context: TurnContext;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  providers?: ProviderService;
  modelSpec?: string;
}): Promise<Omit<TurnPlanResponse, 'latencyMs'>> {
  const slimContext = compactContextForPlanner(input.context);
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: HIGH_PRECISION_ROUTER_SYSTEM_PROMPT },
    ...input.history.slice(-3).map((m) => ({ role: m.role, content: m.text })),
    {
      role: 'user',
      content: JSON.stringify({
        text: input.transcript,
        ui: slimContext,
      }),
    },
  ];

  const raw = await completePlannerJson({
    messages,
    maxTokens: 450,
    timeoutMs: 12_000,
    providers: input.providers,
    modelSpec: input.modelSpec,
  });
  if (raw === null) {
    return {
      turnComplete: true,
      waiting: false,
      consumed: input.transcript,
      reply: '未配置云端规划服务，请先登录 OpenDesign 账号或在「设置 → 模型供应商」添加 API Key。',
      actions: [],
      source: 'fallback',
    };
  }
  return {
    ...parsePlannerJson(raw, input.transcript, true),
    source: 'llm',
  };
}

export function voiceCompanionRoutes(providers?: ProviderService, env = voiceEnv): Hono {
  const routes = new Hono();
  routes.get('/amphion-worker.js', c => {
    const enabled = c.req.query('duplex') === '1' && c.req.header('sec-fetch-dest') === 'worker'
      && c.req.header('sec-fetch-site') === 'same-origin';
    return amphionWorker(amphionEndpoint(enabled, env));
  });

  routes.on(['GET', 'POST'], '/status', async (c) => {
    const speechOnly = c.req.query('speech') === '1';
    const [streamingAsrReady, sensevoiceReady, whisperReady, livekitEouReady, dexterReady] =
      await voiceReadiness(voice, c.req.raw, speechOnly);
    const speech = { streamingAsrReady, streamingAsrWsUrl: streamingAsrWsUrl(), sensevoiceReady, whisperReady,
      ...(voice.sensevoice || voice.whisper ? { transcriptionConfigured: true } : {}) };
    const endpoint = amphionEndpoint(c.req.query('duplex') === '1', env);
    if (speechOnly && !endpoint) return c.json(speech);
    const amphion = await probeAmphionLiveStatus(endpoint, c.req.raw.signal, speechOnly);
    if (speechOnly) return c.json({ ...speech, amphionLiveReady: amphion.amphionLiveReady, amphionLiveWsUrl: amphion.amphionLiveWsUrl });
    const locale = c.req.query('locale');
    const localMlxReady = await isLocalMlxAvailable();
    const amrReady = Boolean(resolveVoiceAmrConfig());
    const visionModels = await listAvailableVisionModels(amrReady, providers, locale);
    return c.json({
      ...speech,
      livekitEouReady,
      dexterReady,
      localSttName: streamingAsrReady ? '流式Zipformer' : sensevoiceReady ? 'SenseVoice' : whisperReady ? 'Whisper' : 'none',
      localMlxReady, localMlxModel: LOCAL_MLX_MODEL, amrReady, model: AMR_MODEL, visionModels,
      defaultVisionModel: pickDefaultVisionModelSpec(visionModels), platform: process.platform, ...amphion,
    });
  });

  // Freefall-aligned streaming command endpoint:
  // Instant Commands (1ms) -> Pluggable VLM (cloud AMR or local Ollama/MLX-VLM) -> Plain-text LineParser -> Safety Gate.
  routes.post('/freefall-stream', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      transcript?: string;
      jpegBase64?: string;
      elements?: AccessibilityElement[];
      mode?: FreefallMode;
      modelSpec?: string;
      customLocalUrl?: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
      round?: number;
      previousSteps?: string[];
      locale?: string;
    };
    const transcript = (body.transcript || '').trim();
    const jpegBase64 = (body.jpegBase64 || '').trim();
    if (!transcript || !jpegBase64) {
      return c.json({ error: 'missing transcript or jpegBase64' }, 400);
    }
    const mode: FreefallMode = body.mode === 'guide' || body.mode === 'dry-run' ? body.mode : 'drive';
    let dexterReady = false;
    try {
      if (voice.dexter) {
        const res = await fetch(`${voice.dexter}/`, { redirect: 'error', signal: AbortSignal.timeout(400) });
        dexterReady = res.ok;
      }
    } catch {
      dexterReady = false;
    }
    const amrConfig = resolveVoiceAmrConfig();
    const stream = createFreefallCommandStream({
      transcript,
      jpegBase64,
      elements: Array.isArray(body.elements) ? body.elements : [],
      mode,
      modelSpec: typeof body.modelSpec === 'string' && body.modelSpec.trim() ? body.modelSpec.trim() : DEFAULT_VISION_MODEL_SPEC,
      customLocalUrl: typeof body.customLocalUrl === 'string' ? body.customLocalUrl.trim() : undefined,
      history: Array.isArray(body.history) ? body.history : [],
      round: typeof body.round === 'number' ? body.round : 1,
      previousSteps: Array.isArray(body.previousSteps) ? body.previousSteps : [],
      dexterReady,
      amrEndpoint: amrConfig?.endpoint ?? '',
      amrApiKey: amrConfig?.apiKey ?? null,
      providers,
      locale: typeof body.locale === 'string' ? body.locale : undefined,
      signal: c.req.raw.signal,
    });
    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
      },
    });
  });

  // Direct LiveKit multilingual EOU probability endpoint (~6ms, zero prompt hacking).
  routes.post('/eou', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      text?: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    };
    const text = (body.text || '').trim();
    if (!text) return c.json({ probability: 0, threshold: 0.12, complete: false, ms: 0 });
    const eou = await runLiveKitEou(text, body.history);
    if (eou) return c.json(eou);
    return c.json({ probability: isLocallyIncomplete(text) ? 0.02 : 0.5, threshold: 0.12, complete: !isLocallyIncomplete(text), ms: 1 });
  });

  // Freefall-style NDJSON streaming vision planner: frontend starts executing Step 1 the instant Line 2 lands!
  routes.post('/vision-plan-stream', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      transcript?: string;
      jpegBase64?: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
      round?: number;
      previousSteps?: string[];
      locale?: string;
    };
    const transcript = (body.transcript || '').trim();
    const jpegBase64 = (body.jpegBase64 || '').trim();
    if (!transcript || !jpegBase64) {
      return c.json({ error: 'missing transcript or jpegBase64' }, 400);
    }
    const stream = createVisionPlanNdjsonStream({
      transcript,
      jpegBase64,
      history: Array.isArray(body.history) ? body.history : [],
      round: typeof body.round === 'number' ? body.round : 1,
      previousSteps: Array.isArray(body.previousSteps) ? body.previousSteps : [],
    });
    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
      },
    });
  });

  // Pure Vision Brain planning endpoint: inspects 1280x720 screenshot -> Dexter visual click + type steps.
  routes.post('/vision-plan', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      transcript?: string;
      jpegBase64?: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
      round?: number;
      previousSteps?: string[];
      locale?: string;
    };
    const transcript = (body.transcript || '').trim();
    const jpegBase64 = (body.jpegBase64 || '').trim();
    if (!transcript || !jpegBase64) {
      return c.json({ error: 'missing transcript or jpegBase64' }, 400);
    }
    try {
      const plan = await planVisionDexterSteps({
        transcript,
        jpegBase64,
        history: Array.isArray(body.history) ? body.history : [],
        round: typeof body.round === 'number' ? body.round : 1,
        previousSteps: Array.isArray(body.previousSteps) ? body.previousSteps : [],
      });
      return c.json(plan);
    } catch (err) {
      return c.json(
        {
          observation: '',
          reply: err instanceof Error ? `视觉规划失败：${err.message}` : '视觉规划失败',
          steps: [],
          done: true,
          latencyMs: 0,
        },
        502,
      );
    }
  });

  // Local Dexter-1-0.8B MLX visual grounding proxy (~245ms/click on M5 Pro).
  routes.post('/dexter-click', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      jpegBase64?: string;
      task?: string;
      cursorX?: number;
      cursorY?: number;
    };
    try {
      if (!voice.dexter) return c.json({ error: 'Dexter is not configured' }, 503);
      const res = await fetch(`${voice.dexter}/predict`, { redirect: 'error',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5_000),
      });
      const data = await res.json();
      return c.json(data, res.ok ? 200 : 502);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'dexter server unreachable' }, 503);
    }
  });

  routes.post('/transcribe', async (c) => {
    const t0 = performance.now();
    const contentType = c.req.header('content-type') || '';
    let wavBytes: ArrayBuffer;
    if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData();
      const file = form.get('file');
      if (!(file instanceof Blob)) {
        return c.json({ error: 'missing audio file' }, 400);
      }
      wavBytes = await file.arrayBuffer();
    } else {
      wavBytes = await c.req.arrayBuffer();
    }

    if (wavBytes.byteLength < 64) {
      return c.json({ text: '', ms: 0 });
    }

    // Prefer local SenseVoiceSmall int8 (far stronger on Mandarin/English mixed speech & ~40ms latency).
    if (voice.sensevoice) try {
      const svRes = await postSpeech(voice.sensevoice, {
        method: 'POST',
        headers: { 'Content-Type': 'audio/wav' },
        body: wavBytes,
        signal: AbortSignal.timeout(8_000),
      });
      if (svRes.ok) {
        const data = (await svRes.json()) as { text?: string };
        const text = cleanWhisperText(data.text || '');
        return c.json({ text, ms: Math.round(performance.now() - t0), engine: 'sensevoice' });
      }
    } catch {
      // fail-open: Fall back to local Whisper server if SenseVoice is not running.
    }

    if (!voice.whisper) return c.json({ error: 'Local transcription unavailable', text: '' }, 503);
    const outbound = new FormData();
    outbound.append('model', 'whisper-1');
    outbound.append('file', new Blob([wavBytes], { type: 'audio/wav' }), 'audio.wav');

    try {
      const res = await postSpeech(voice.whisper, {
        method: 'POST',
        body: outbound,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        return c.json({ error: `whisper HTTP ${res.status}`, text: '' }, res.status === 503 ? 503 : 502);
      }
      const data = (await res.json()) as { text?: string };
      const text = cleanWhisperText(data.text || '');
      return c.json({ text, ms: Math.round(performance.now() - t0), engine: 'whisper' });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'local stt unreachable', text: '' },
        503,
      );
    }
  });

  routes.post('/turn', async (c) => {
    const t0 = performance.now();
    const body = (await c.req.json().catch(() => ({}))) as {
      transcript?: string;
      isFinalPause?: boolean;
      localOnly?: boolean;
      speculative?: boolean;
      incremental?: boolean;
      modelSpec?: string;
      context?: Record<string, unknown>;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    };
    const transcript = (body.transcript || '').trim();
    if (!transcript) {
      return c.json({
        turnComplete: false,
        consumed: '',
        waiting: false,
        reply: '',
        actions: [],
        latencyMs: 0,
        source: 'emergency-stop',
      } satisfies TurnPlanResponse);
    }

    const context = (body.context || {}) as TurnContext;
    const history = Array.isArray(body.history) ? body.history : [];

    // 1. 0ms emergency stop safety valve.
    const cleanedStop = stripLeadingFillers(transcript);
    if (/^(停|停一下|停止|别生成了|先停一下|中止|终止|取消生成|停掉|打断|stop|abort|cancel)$/i.test(cleanedStop)) {
      return c.json({
        turnComplete: true,
        consumed: transcript,
        waiting: false,
        reply: context.agentRunning ? '收到，已立刻中止当前 Agent。' : '收到，当前无运行中任务。',
        actions: [{ type: 'agent.stop', label: '中止 Agent' }],
        latencyMs: Math.round(performance.now() - t0),
        source: 'emergency-stop',
      } satisfies TurnPlanResponse);
    }

    // Helper: Brain 2 high-precision route (1ms deterministic fast-path -> deepseek-v4.1-flash).
    const routeCompletedClause = async (
      clause: string,
      waiting: boolean,
      allowCloud: boolean,
    ): Promise<TurnPlanResponse> => {
      const fast = matchFastRule(clause, context);
      if (fast) {
        return {
          ...fast,
          turnComplete: true,
          consumed: clause,
          waiting,
          latencyMs: Math.round(performance.now() - t0),
          source: 'fast-rule',
        };
      }
      if (!allowCloud) {
        return {
          turnComplete: false,
          consumed: '',
          waiting: true,
          reason: 'defer_to_cloud_router',
          reply: '',
          actions: [],
          latencyMs: Math.round(performance.now() - t0),
          source: 'local-mlx',
        };
      }
      const planned = await planTurnWithCloudRouter({
        transcript: clause,
        context,
        history,
        providers,
        modelSpec: typeof body.modelSpec === 'string' ? body.modelSpec : undefined,
      });
      return {
        ...planned,
        turnComplete: true,
        consumed: clause,
        waiting,
        latencyMs: Math.round(performance.now() - t0),
      };
    };

    // 2. Pretrained LiveKit Turn-Detector EOU Gate (~6ms, zero prompt hacking, zero overfitting):
    if (body.incremental || body.speculative) {
      const livekitEou = await runLiveKitEou(transcript, history);
      if (livekitEou) {
        if (!livekitEou.complete) {
          return c.json({
            turnComplete: false,
            consumed: '',
            waiting: true,
            eouProbability: livekitEou.probability,
            eouMs: livekitEou.ms,
            reason: 'livekit_eou_incomplete',
            reply: '',
            actions: [],
            latencyMs: Math.round(performance.now() - t0),
            source: 'livekit-eou',
          } satisfies TurnPlanResponse);
        }
        // LiveKit EOU confirmed turn complete (~6ms): route via high-precision Brain 2!
        try {
          const routed = await routeCompletedClause(transcript, false, Boolean(body.speculative));
          return c.json({
            ...routed,
            eouProbability: livekitEou.probability,
            eouMs: livekitEou.ms,
          });
        } catch {
          return c.json({
            turnComplete: false,
            consumed: '',
            waiting: false,
            eouProbability: livekitEou.probability,
            eouMs: livekitEou.ms,
            reason: 'speculative_route_error',
            reply: '',
            actions: [],
            latencyMs: Math.round(performance.now() - t0),
            source: 'fallback',
          } satisfies TurnPlanResponse);
        }
      }

      // Fallback to local MLX EOU only if LiveKit ONNX server is down.
      const eou = await runLocalMlxEou(transcript);
      if (eou) {
        if (!eou.ready) {
          return c.json({
            turnComplete: false,
            consumed: '',
            waiting: true,
            reason: 'model_waiting_tail',
            reply: '',
            actions: [],
            latencyMs: Math.round(performance.now() - t0),
            source: 'local-mlx',
          } satisfies TurnPlanResponse);
        }
        // During live speech (incremental=true), execute 1ms deterministic clauses immediately without waiting!
        // At 320ms pause (speculative=true), also allow pre-warming cloud deepseek-v4.1-flash for complex commands!
        try {
          const routed = await routeCompletedClause(eou.ready, eou.waiting, Boolean(body.speculative));
          return c.json(routed);
        } catch {
          return c.json({
            turnComplete: false,
            consumed: '',
            waiting: eou.waiting,
            reason: 'speculative_route_error',
            reply: '',
            actions: [],
            latencyMs: Math.round(performance.now() - t0),
            source: 'fallback',
          } satisfies TurnPlanResponse);
        }
      }
      // Fallback if MLX 3B is offline: local fast-rule + heuristic EOU.
      const fast = matchFastRule(transcript, context);
      if (fast) {
        return c.json({
          ...fast,
          consumed: transcript,
          waiting: false,
          latencyMs: Math.round(performance.now() - t0),
          source: 'fast-rule',
        } satisfies TurnPlanResponse);
      }
      return c.json({
        turnComplete: false,
        consumed: '',
        waiting: isLocallyIncomplete(transcript),
        reason: isLocallyIncomplete(transcript) ? 'local_incomplete_clause' : 'local_mlx_unavailable',
        reply: '',
        actions: [],
        latencyMs: Math.round(performance.now() - t0),
        source: 'fallback',
      } satisfies TurnPlanResponse);
    }

    // 3. Final Commit / Direct Text Input: Brain 2 high-precision route (1ms fast-path -> deepseek-v4.1-flash).
    if (body.localOnly) {
      const fast = matchFastRule(transcript, context);
      if (fast) {
        return c.json({
          ...fast,
          consumed: transcript,
          waiting: false,
          latencyMs: Math.round(performance.now() - t0),
          source: 'fast-rule',
        } satisfies TurnPlanResponse);
      }
      return c.json({
        turnComplete: false,
        consumed: '',
        waiting: isLocallyIncomplete(transcript),
        reason: isLocallyIncomplete(transcript) ? 'local_incomplete_clause' : 'defer_to_final_pause',
        reply: '',
        actions: [],
        latencyMs: Math.round(performance.now() - t0),
        source: 'fast-rule',
      } satisfies TurnPlanResponse);
    }

    try {
      const routed = await routeCompletedClause(transcript, false, true);
      return c.json(routed);
    } catch (err) {
      return c.json({
        turnComplete: true,
        consumed: transcript,
        waiting: false,
        reason: err instanceof Error ? err.message : 'planner_error',
        reply: '网络稍慢，已收到你的话。',
        actions: [],
        latencyMs: Math.round(performance.now() - t0),
        source: 'fallback',
      } satisfies TurnPlanResponse);
    }
  });

  routes.post('/system-action', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as VoiceAction;
    const result = await executeMacOsAction(body);
    return c.json(result, result.ok ? 200 : 400);
  });

  const localModelBody = (c: Context) => c.req.json<{ id?: string }>().catch((): { id?: string } => ({}));
  // Local model inventory, background download, cancel, and safe cleanup endpoints.
  routes.get('/local-models', async (c) => {
    const data = await listLocalModels(c.req.query('locale'));
    return c.json(data);
  });

  routes.post('/local-models/download', async (c) => {
    const body = await localModelBody(c);
    if (!body.id) return c.json({ ok: false, error: 'missing model id' }, 400);
    const res = await startLocalModelDownload(body.id);
    return c.json(res, res.ok ? 200 : 400);
  });

  routes.post('/local-models/cancel', async (c) => {
    const body = await localModelBody(c);
    if (!body.id) return c.json({ ok: false, error: 'missing model id' }, 400);
    return c.json(cancelLocalModelDownload(body.id));
  });

  routes.post('/local-models/start', async (c) => {
    const body = await localModelBody(c);
    const id = body.id || BUILTIN_LOCAL_VLM_MODEL_ID;
    if (id !== BUILTIN_LOCAL_VLM_MODEL_ID) {
      return c.json({ ok: false, error: '当前仅支持一键启动内置本地视觉模型' }, 400);
    }
    const res = await startLocalVlmServer();
    return c.json(res, res.ok ? 200 : 400);
  });

  routes.post('/local-models/stop', async (c) => {
    const body = await localModelBody(c);
    const id = body.id || BUILTIN_LOCAL_VLM_MODEL_ID;
    if (id !== BUILTIN_LOCAL_VLM_MODEL_ID) {
      return c.json({ ok: false, error: '不支持停止该模型服务' }, 400);
    }
    return c.json(stopLocalVlmServer());
  });

  routes.delete('/local-models/:id', async (c) => {
    const id = c.req.param('id');
    const res = await deleteLocalModel(id);
    return c.json(res, res.ok ? 200 : 400);
  });

  // Real macOS TCC permission query (Accessibility + Screen Recording) via system frameworks.
  routes.get('/os-permissions', async (c) => {
    if (process.platform !== 'darwin') {
      return c.json({ supported: false, accessibility: false, screenCapture: false });
    }
    try {
      const py =
        'import ctypes, json; ' +
        'app=ctypes.cdll.LoadLibrary("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices"); ' +
        'cg=ctypes.cdll.LoadLibrary("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics"); ' +
        'app.AXIsProcessTrusted.restype=ctypes.c_bool; ' +
        'cg.CGPreflightScreenCaptureAccess.restype=ctypes.c_bool; ' +
        'print(json.dumps({"supported":True,"accessibility":bool(app.AXIsProcessTrusted()),"screenCapture":bool(cg.CGPreflightScreenCaptureAccess())}))';
      const { stdout } = await execFileAsync('python3', ['-c', py], { timeout: 3000 });
      return c.json(JSON.parse(stdout.trim()));
    } catch {
      return c.json({ supported: true, accessibility: false, screenCapture: false });
    }
  });

  // Trigger native macOS system permission prompt directly (AXIsProcessTrustedWithOptions / CGRequestScreenCaptureAccess),
  // and open the matching System Settings pane when needed.
  routes.post('/request-os-permission', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { kind?: 'accessibility' | 'screen' | 'both' };
    const kind = body.kind || 'both';
    if (process.platform !== 'darwin') {
      return c.json({ ok: false, error: 'only supported on macOS' }, 400);
    }
    try {
      const py =
        'import ctypes, json, sys; ' +
        'kind = sys.argv[1]; ' +
        'cf = ctypes.cdll.LoadLibrary("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation"); ' +
        'app = ctypes.cdll.LoadLibrary("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices"); ' +
        'cg = ctypes.cdll.LoadLibrary("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics"); ' +
        'app.AXIsProcessTrusted.restype = ctypes.c_bool; ' +
        'app.AXIsProcessTrustedWithOptions.argtypes = [ctypes.c_void_p]; ' +
        'app.AXIsProcessTrustedWithOptions.restype = ctypes.c_bool; ' +
        'cg.CGPreflightScreenCaptureAccess.restype = ctypes.c_bool; ' +
        'cg.CGRequestScreenCaptureAccess.restype = ctypes.c_bool; ' +
        'ax = bool(app.AXIsProcessTrusted()); ' +
        'sc = bool(cg.CGPreflightScreenCaptureAccess()); ' +
        'if kind in ("accessibility", "both") and not ax: ' +
        '  cf.CFDictionaryCreate.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p), ctypes.POINTER(ctypes.c_void_p), ctypes.c_long, ctypes.c_void_p, ctypes.c_void_p]; ' +
        '  cf.CFDictionaryCreate.restype = ctypes.c_void_p; ' +
        '  k = ctypes.c_void_p.in_dll(app, "kAXTrustedCheckOptionPrompt"); ' +
        '  v = ctypes.c_void_p.in_dll(cf, "kCFBooleanTrue"); ' +
        '  keys = (ctypes.c_void_p * 1)(k.value); ' +
        '  vals = (ctypes.c_void_p * 1)(v.value); ' +
        '  opts = cf.CFDictionaryCreate(None, keys, vals, 1, None, None); ' +
        '  ax = bool(app.AXIsProcessTrustedWithOptions(opts)); ' +
        'if kind in ("screen", "both") and not sc: ' +
        '  sc = bool(cg.CGRequestScreenCaptureAccess()); ' +
        'print(json.dumps({"ok": True, "accessibility": ax, "screenCapture": sc}))';
      const { stdout } = await execFileAsync('python3', ['-c', py, kind], { timeout: 5000 });
      const parsed = JSON.parse(stdout.trim()) as { ok: boolean; accessibility: boolean; screenCapture: boolean };
      // If still not granted after native prompt (e.g. previously dismissed), also surface the exact macOS pane.
      if ((kind === 'accessibility' || kind === 'both') && !parsed.accessibility) {
        await execFileAsync('open', ['x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'], {
          timeout: 3000,
        }).catch(() => { /* fail-open: System Settings deep-link is best-effort */ });
      } else if (kind === 'screen' && !parsed.screenCapture) {
        await execFileAsync('open', ['x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'], {
          timeout: 3000,
        }).catch(() => { /* fail-open: System Settings deep-link is best-effort */ });
      }
      return c.json(parsed);
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : 'permission prompt failed' }, 500);
    }
  });

  // Freefall-style 1-click macOS System Settings privacy pane deep-link (strict allowlist).
  routes.post('/open-permission-pane', async (c) => {
    const body = (await c.req.json().catch(() => { /* fail-open: empty body defaults to Accessibility pane */ return {}; })) as { pane?: string };
    const allowedPanes = new Set([
      'Privacy_Accessibility',
      'Privacy_ScreenCapture',
      'Privacy_Microphone',
      'Privacy_ListenEvent',
    ]);
    const pane = (body.pane || '').trim();
    if (!allowedPanes.has(pane)) {
      return c.json({ ok: false, error: 'unsupported privacy pane' }, 400);
    }
    if (process.platform !== 'darwin') {
      return c.json({ ok: false, error: 'only supported on macOS' }, 400);
    }
    try {
      await execFileAsync('open', [`x-apple.systempreferences:com.apple.preference.security?${pane}`], {
        timeout: 4000,
      });
      return c.json({ ok: true, pane });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : 'failed to open settings' }, 500);
    }
  });

  // Closed-loop self-healing endpoint: called automatically when the HUD watcher catches
  // an execution error (toast, workflowErrors, or node error) right after a voice action.
  routes.post('/recover', async (c) => {
    const t0 = performance.now();
    const body = (await c.req.json().catch(() => ({}))) as {
      goal?: string;
      errorMessage?: string;
      context?: Record<string, unknown>;
    };
    const goal = (body.goal || '').trim();
    const errorMessage = (body.errorMessage || '').trim();
    const lowerErr = errorMessage.toLowerCase();

    // Fast deterministic self-heal for empty-prompt / missing-input failures on imported or template nodes.
    if (
      /提示词|prompt|描述|不能为空|缺少有效|empty|required|requires/i.test(errorMessage)
    ) {
      return c.json({
        canAutoHeal: true,
        reply: '盯到报错：该节点提示词为空，已自动转交右侧 Agent 看图重绘。',
        actions: [
          {
            type: 'agent.send',
            prompt: `当前选中的画布节点因为提示词为空无法直接重新生成。请先查看当前选中节点的画面内容，结合用户要求（${goal || '重新生成一张更精致的图片'}），补全合适的提示词并重新生成。`,
            label: '自愈：转交 Agent 看图重绘',
          },
        ] satisfies VoiceAction[],
        latencyMs: Math.round(performance.now() - t0),
      });
    }

    // Fast diagnostic for auth / provider / balance issues (cannot blindly retry).
    if (/api.?key|未登录|登录|余额|quota|credit|401|402|403|provider/i.test(lowerErr)) {
      return c.json({
        canAutoHeal: false,
        reply: `盯到报错：${errorMessage.slice(0, 40)}。请先检查登录或模型配置。`,
        actions: [{ type: 'app.navigate', target: 'settings', label: '打开模型设置' }] satisfies VoiceAction[],
        latencyMs: Math.round(performance.now() - t0),
      });
    }

    // General LLM recovery decision for unexpected runtime errors.
    try {
      const raw = await completePlannerJson({
        messages: [
          {
            role: 'system',
            content:
              `你是 ${BRAND.displayName} 语音副导演的错误自愈模块。刚执行用户指令后界面报错了。请输出严格 JSON：{"canAutoHeal":true|false,"reply":"<=22字中文说明报错原因与补救措施","actions":[]}。若适合转交 Agent 解决，返回 [{"type":"agent.send","prompt":"...","label":"自愈：转交 Agent"}]；若无法自动修复，actions=[] 并简明告知用户下一步。`,
          },
          {
            role: 'user',
            content: JSON.stringify({ goal, errorMessage, uiContext: body.context || {} }),
          },
        ],
        maxTokens: 350,
        timeoutMs: 8_000,
        providers,
      });
      if (raw === null) {
        return c.json({
          canAutoHeal: false,
          reply: `监测到报错：${errorMessage.slice(0, 50)}`,
          actions: [],
          latencyMs: Math.round(performance.now() - t0),
        });
      }
      const parsed = JSON.parse(raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim()) as {
        canAutoHeal?: boolean;
        reply?: string;
        actions?: VoiceAction[];
      };
      return c.json({
        canAutoHeal: Boolean(parsed.canAutoHeal),
        reply: parsed.reply || `监测到报错：${errorMessage.slice(0, 45)}`,
        actions: Array.isArray(parsed.actions) ? parsed.actions : [],
        latencyMs: Math.round(performance.now() - t0),
      });
    } catch {
      return c.json({
        canAutoHeal: false,
        reply: `监测到报错：${errorMessage.slice(0, 45)}`,
        actions: [],
        latencyMs: Math.round(performance.now() - t0),
      });
    }
  });

  return routes;
}
