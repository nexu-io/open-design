import { quoteSpecCode, readQuoteSpec } from '../../../../../packages/opentv-shared/quote-spec.ts';
import { quoteSpec } from '../i18n/quote-spec.ts';
import { DISPLAY_NAMES } from '../../../../../packages/opentv-shared/brand.ts';
import { contentPolicyCategory } from '../../../../../packages/opentv-shared/content-policy.ts';
import { outputPolicyNotice } from '../i18n/content-policy.ts';
import { failureGuide, localizeWorkflowSummary } from '../i18n/workflow-failure.ts';
import type { Locale } from '../i18n/locale.ts';
import { formatCloudCreditsAsUsd, formatUsdTwoDecimals } from '../store/cloudQuotePlan.ts';

// Defer the brand pattern so mounted builds can drop this module from the store entry.
function archivePattern() {
  const archiveNames = DISPLAY_NAMES.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll(' ', '\\s+'));
  return new RegExp('invalid\\s+(?:' + archiveNames.join('|') + ')\\s+archive', 'i');
}
let invalidArchive: RegExp | undefined;

export type UserErrorLocale = Locale;

type TemplateMediaMessage = (raw: string, locale: UserErrorLocale) => string | undefined;
let templateMediaMessage: TemplateMediaMessage | undefined;
export function registerTemplateMediaMessage(fn: TemplateMediaMessage) {
  templateMediaMessage = fn;
}

export type UserErrorCode =
  | 'CONTENT_POLICY_VIOLATION'
  | typeof quoteSpecCode
  | 'insufficient_balance'
  | 'tier_limit_exceeded'
  | 'auth_expired'
  | 'rate_limited'
  | 'video_concurrency_limit_exceeded';

export interface FormatUserErrorOptions {
  batchWarning?: boolean;
  errorCode?: string;
  context?: 'node' | 'agent' | 'toast' | 'general';
  requiredUsd?: number;
}

export function extractRequiredCredits(message?: string | null): number | undefined {
  if (!message) return undefined;
  const match = /required\s+credits\s*[:=]\s*(\d{1,3}(?:,\d{3})+|\d+)(?![\d.,])/i.exec(message);
  if (!match) return undefined;
  const parsed = Number.parseInt(match[1].replaceAll(',', ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function readPositiveUsd(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

export function extractRequiredUsdLabel(
  input: unknown,
  raw: string,
  opts?: FormatUserErrorOptions,
): string | undefined {
  const optUsd = readPositiveUsd(opts?.requiredUsd);
  if (optUsd !== undefined) return formatUsdTwoDecimals(optUsd);

  if (input && typeof input === 'object') {
    const rec = input as {
      requiredUsd?: unknown;
      billing?: { requiredUsd?: unknown };
      body?: { requiredUsd?: unknown; billing?: { requiredUsd?: unknown } };
    };
    const structured =
      readPositiveUsd(rec.requiredUsd)
      ?? readPositiveUsd(rec.billing?.requiredUsd)
      ?? readPositiveUsd(rec.body?.requiredUsd)
      ?? readPositiveUsd(rec.body?.billing?.requiredUsd);
    if (structured !== undefined) return formatUsdTwoDecimals(structured);
  }

  const usdLabelMatch = /\(?\brequired\s*(?:usd|amount)?\s*[:=]\s*(<)?\$(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)(?![\d.,])\)?/i.exec(raw);
  if (usdLabelMatch?.[2]) {
    const parsed = readPositiveUsd(usdLabelMatch[2].replaceAll(',', ''));
    if (parsed !== undefined) {
      if (usdLabelMatch[1] === '<' && parsed === 0.01) return '<$0.01';
      return formatUsdTwoDecimals(parsed);
    }
  }

  const credits = extractRequiredCredits(raw);
  if (credits) return formatCloudCreditsAsUsd(credits);
  return undefined;
}

function extractRawMessage(input: unknown): string {
  if (typeof input === 'string') return input.trim();
  if (input instanceof Error) return (input.message || '').trim();
  if (input && typeof input === 'object' && 'message' in input) {
    const msg = (input as { message?: unknown }).message;
    if (typeof msg === 'string') return msg.trim();
  }
  return '';
}

function detectByokProvider(raw: string): string | undefined {
  if (/atlas\s*cloud|atlascloud/i.test(raw)) return 'AtlasCloud';
  if (/wavespeed/i.test(raw)) return 'WaveSpeed';
  if (/volcengine|\bark\b/i.test(raw)) return 'Volcengine Ark';
  if (
    /\bfal\.ai\b|\bfal\s+(image|video|audio|api|http|request|submit|did\s+not|returned|generation|completed|status|result)/i.test(
      raw,
    )
  ) {
    return 'fal.ai';
  }
  if (/\bopenai\b/i.test(raw)) return 'OpenAI';
  if (/\banthropic\b/i.test(raw)) return 'Anthropic';
  if (/compatible\s+(chat|image|video|tts|audio|text|api|provider|http)/i.test(raw)) return 'API';
  return undefined;
}

function looksTechnical(raw: string): boolean {
  return (
    /\{\s*"[a-z0-9_]+"/i.test(raw) ||
    /\bHTTP\s*[45]\d{2}\b/i.test(raw) ||
    /\bOpenDesign\s+task\s+(failed|expired|cancelled|canceled|poll)/i.test(raw) ||
    /\bOpenDesign\s+(image|video|audio)\s+submit\b/i.test(raw) ||
    /\b(stderr|stdout|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|ENOENT|ERR_|TypeError:|ReferenceError:|SyntaxError:)\b/.test(
      raw,
    ) ||
    /^\s*at\s+/m.test(raw) ||
    /\bparameters\.[a-z_]+\b/i.test(raw) ||
    /\btask_id\b/i.test(raw)
  );
}

function hasCjk(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

function formatByErrorCode(code: string, raw: string, isZh: boolean, requiredAmount?: string): string {
  if (code === 'insufficient_balance') {
    const amount = requiredAmount ?? extractRequiredUsdLabel(undefined, raw);
    if (amount) {
      return isZh
        ? `OpenDesign 余额不足（本次需 ${amount}），本次未扣费`
        : `Insufficient OpenDesign balance (${amount} required, not charged)`;
    }
    return isZh
      ? 'OpenDesign 余额不足，本次未扣费'
      : 'Insufficient OpenDesign balance (not charged)';
  }
  if (code === 'tier_limit_exceeded') {
    return isZh
      ? '当前套餐不含该多模态权益（Go Plus 起解锁图/视/音）'
      : 'Current plan does not include this multimodal tier (Go Plus+)';
  }
  if (code === 'auth_expired') {
    return isZh
      ? 'OpenDesign 登录已过期，当前画布与提示词已保留'
      : 'OpenDesign session expired (canvas and prompt preserved)';
  }
  if (code === 'video_concurrency_limit_exceeded') {
    return isZh
      ? '同时运行的视频生成任务已达上限，请等待当前任务完成后重试'
      : 'Video generation concurrency limit reached. Wait for a running video to finish and try again.';
  }
  if (code === 'rate_limited') return isZh
    ? '当前生成请求较多，请稍候几秒再试（未扣费）'
    : 'Too many requests right now. Wait a few seconds and try again (not charged).';
  return '';
}

const ZH_EXACT_FALLBACKS: Array<[RegExp, string]> = [
  [/^node\s+execution\s+failed$/i, '节点生成失败，请稍后重试'],
  [/^agent\s+request\s+failed$/i, 'Agent 响应失败，请稍后重试'],
  [/^export\s+failed\b/i, '导出失败，请稍后重试'],
  [/^upload\s+failed\b/i, '上传失败，请稍后重试'],
  [/^import\s+failed\b/i, '导入失败，请检查文件格式后重试'],
  [/^save\s+failed$/i, '保存失败，请稍后重试'],
  [/^update\s+failed$/i, '更新失败，请稍后重试'],
  [/^delete\s+failed$/i, '删除失败，请稍后重试'],
  [/^login\s+failed$/i, '登录失败，请重试'],
  [/^workflow\s+failed$/i, '工作流运行失败，请检查报错节点后重试'],
  [/^session\s+creation\s+failed$/i, '创建对话失败，请稍后重试'],
  [/^entity\s+extraction\s+failed$/i, '角色/场景信息提取失败，请重试'],
  [/^3d\s+model\s+upload\s+failed$/i, '3D 模型上传失败，请检查文件格式后重试'],
  [/^failed\s+to\s+read\s+text\s+file$/i, '读取文本文件失败，请确认文件编码后重试'],
  [/^failed\s+to\s+load\s+projects$/i, '加载项目列表失败，请刷新重试'],
  [/^failed\s+to\s+open\s+project$/i, '打开项目失败，请刷新重试'],
  [/^failed\s+to\s+update\s+project$/i, '更新项目失败，请稍后重试'],
  [/^failed\s+to\s+delete\s+project$/i, '删除项目失败，请稍后重试'],
  [/^failed\s+to\s+launch\s+project$/i, '启动项目失败，请稍后重试'],
  [/^failed\s+to\s+open\s+canvas$/i, '打开画布失败，请刷新重试'],
  [/^failed\s+to\s+create\s+canvas$/i, '新建画布失败，请稍后重试'],
  [/^failed\s+to\s+save\s+settings$/i, '保存设置失败，请稍后重试'],
  [/^failed\s+to\s+add\s+provider$/i, '添加模型供应商失败，请稍后重试'],
  [/^failed\s+to\s+save\s+custom\s+agent$/i, '保存自定义 Agent 失败，请稍后重试'],
  [/^failed\s+to\s+link\s+folder$/i, '关联本地文件夹失败，请检查路径权限后重试'],
  [/^failed\s+to\s+cancel\s+job$/i, '停止任务失败，请稍后重试'],
  [/^failed\s+to\s+switch\s+take$/i, '切换生成结果失败，请稍后重试'],
  [/^session\s+not\s+found$/i, '未找到该对话会话，请刷新后重试'],
  [/^nothing\s+to\s+undo$/i, '当前没有可撤销的操作'],
  [/^approval\s+not\s+found$/i, '该确认请求已过期或不存在'],
  [/^invalid\s+agent\s+request\.?$/i, '对话请求参数无效，请重新发送'],
  [/^missing\s+path\s+query\s+parameter$/i, '缺少文件路径参数，无法预览'],
  [/^prompt\s+is\s+required$/i, '请先输入提示词后再生成'],
  [/^invalid\s+take\s+index$/i, '所选版本不存在，请刷新后重试'],
  [/^test\s+error$|^failed$/i, '连接测试失败，请检查配置后重试'],
];

// Content moderation rejections, including input-image privacy checks
// (e.g. `input_policy`, `InputImageSensitiveContentDetected.PrivacyInformation`).
function displayPolicy(raw: string, code?: string) {
  const category = contentPolicyCategory(raw);
  if (category) return category;
  if (code?.toUpperCase() === 'CONTENT_POLICY_VIOLATION') return 'content_policy';
}

export function isContentSafetyError(raw: string, code?: string): boolean {
  return displayPolicy(raw, code) !== undefined;
}

export function formatQuoteError(raw: string, locale: Locale, code?: string) {
  if (raw.startsWith(quoteSpecCode + ': ')) return quoteSpec[locale](raw.slice(quoteSpecCode.length + 2));
  if (code === quoteSpecCode || (raw.endsWith('request a new quote.') && readQuoteSpec(raw).field !== 'settings')) {
    return quoteSpec[locale](raw);
  }
}

export function formatUserError(
  input: unknown,
  locale: UserErrorLocale = 'zh-CN',
  opts?: FormatUserErrorOptions,
): string {
  const isZh = locale === 'zh-CN';
  const raw = extractRawMessage(input);
  const context = opts?.context ?? 'general';

  const quote = formatQuoteError(raw, locale, opts?.errorCode);
  if (quote) return quote;
  const policy = displayPolicy(raw, opts?.errorCode);
  if (policy === 'output_policy_rejected') return outputPolicyNotice[locale];
  if (policy) {
    return isZh
      ? '内容未通过审核，请修改提示词或更换参考图。'
      : 'Content review failed. Edit the prompt or replace the reference image.';
  }

  const requiredAmount = extractRequiredUsdLabel(input, raw, opts);

  if (opts?.errorCode) {
    const known = formatByErrorCode(opts.errorCode, raw, isZh, requiredAmount);
    if (known) return known;
  }

  if (!raw) {
    if (context === 'node') {
      return isZh ? '生成失败，请稍后重试' : 'Generation failed. Please try again.';
    }
    return isZh ? '操作未能完成，请稍后重试' : 'Something went wrong. Please try again.';
  }

  const byokProvider = detectByokProvider(raw);

  // 0. Provider configuration / connection test requirements (before generic BYOK / HTTP rules)
  if (/api\s*key\s+is\s+(required|missing|not\s+configured)/i.test(raw)) {
    if (byokProvider) {
      return isZh
        ? `请先填写 ${byokProvider} API Key 并保存配置`
        : `Enter your ${byokProvider} API key and save settings first.`;
    }
    return isZh ? '请先填写 API Key 并保存配置' : 'Enter an API key and save settings first.';
  }
  if (/base\s*url\s+is\s+required/i.test(raw)) {
    return isZh ? '请先填写 Base URL 并保存配置' : 'Enter a Base URL and save settings first.';
  }
  if (/returned\s+0\s+models|rejected\s+api\s*key/i.test(raw)) {
    if (byokProvider) {
      return isZh
        ? `${byokProvider} 连接失败：API Key 无效或暂未获取到可用模型`
        : `${byokProvider} connection failed: invalid API key or no models returned.`;
    }
    return isZh
      ? '连接失败：API Key 无效或暂未获取到可用模型'
      : 'Connection failed: invalid API key or no models returned.';
  }
  if (/no\s+provider\s+is\s+enabled|provider\s+"[^"]+"\s+(not\s+found|is\s+missing|is\s+disabled)|unsupported\s+provider\s+kind/i.test(raw)) {
    return isZh
      ? '请先在「设置 → 模型服务」启用并配置可用的模型供应商'
      : 'Enable and configure a model provider in Settings → Model Providers first.';
  }

  // 1. Billing / Credits / Quota (402)
  if (/\bHTTP\s*402\b|insufficient[_\s]*(balance|credits?)/i.test(raw)) {
    if (byokProvider) {
      return isZh
        ? `${byokProvider} 账户余额不足，请前往对应平台充值或切换其他模型`
        : `Insufficient balance on ${byokProvider}. Top up there or switch models.`;
    }
    return formatByErrorCode('insufficient_balance', raw, isZh, requiredAmount);
  }

  // 2. Plan / Entitlement (403)
  if (/tier[_\s]*limit[_\s]*exceeded|plan[_\s]*required|not[_\s]*entitled/i.test(raw)) {
    return formatByErrorCode('tier_limit_exceeded', raw, isZh);
  }
  if (
    !byokProvider &&
    (/link_forbidden/i.test(raw) || (/opendesign/i.test(raw) && /\bHTTP\s*403\b/i.test(raw)))
  ) {
    return isZh
      ? '当前账号暂无权限执行此操作，请刷新账号状态或稍后重试'
      : 'Your account does not have permission for this action. Refresh your account status or try again.';
  }

  // 3. Auth / Not signed in / Session Expired (401)
  if (/opendesign\s+account\s+is\s+not\s+signed\s+in/i.test(raw)) {
    return isZh
      ? '尚未登录 OpenDesign，请先点击登录'
      : 'Not signed in to OpenDesign. Click Sign In to continue.';
  }
  if (
    /session[_\s]*expired|auth[_\s]*expired|token[_\s]*expired|sign in to opendesign/i.test(raw) ||
    (/opendesign/i.test(raw) && /\bHTTP\s*401\b/i.test(raw))
  ) {
    return formatByErrorCode('auth_expired', raw, isZh);
  }

  // 4. Rate Limit (429)
  if (/\bHTTP\s*429\b|rate[_\s]*limit|too[_\s]*many[_\s]*requests|quota\s*exceeded/i.test(raw)) {
    return formatByErrorCode('rate_limited', raw, isZh);
  }

  // 5. Local FFmpeg / H3 / ComfyUI / SGLang (checked BEFORE cloud 502/503 so local server errors stay accurate)
  if (/ffmpeg/i.test(raw)) {
    if (/not\s+found|ENOENT/i.test(raw)) {
      return isZh
        ? '未检测到本地 FFmpeg，请先安装 FFmpeg 后再导出'
        : 'FFmpeg was not found locally. Install FFmpeg to export videos.';
    }
    return isZh
      ? '本地视频导出失败，请检查已连接的视频或音频素材是否完整'
      : 'Local video export failed. Check that your connected clips and audio are valid.';
  }
  if (/h3\.c|local\s+video\s+model/i.test(raw)) {
    return isZh
      ? '本地视频模型运行异常，请检查本机环境或切换云端模型'
      : 'Local video model failed to run. Check your local setup or switch to a cloud model.';
  }
  if (/comfyui|sglang|local\s+server|system_stats|ECONNREFUSED/i.test(raw)) {
    return isZh
      ? '无法连接本地模型服务，请确认服务已启动后重试'
      : 'Could not connect to the local model service. Make sure it is running and try again.';
  }

  // 6. Upstream Temporary Outage (502 / 503 / 504)
  if (/\bHTTP\s*50[234]\b|service\s*unavailable|bad\s*gateway|gateway\s*timeout|upstream\s*unavailable/i.test(raw)) {
    return isZh
      ? '云端模型服务暂时繁忙，请稍后重试（未扣费）'
      : 'Cloud model service is temporarily busy. Please try again later (not charged).';
  }

  // 7. Director / Entity JSON Parsing
  if (/director\s+(llm\s+output|json)|no\s+shots\s+returned\s+in\s+director|entity\s+extraction\s+llm\s+output/i.test(raw)) {
    return isZh
      ? '分镜或角色脚本格式解析失败，请点击重试或切换文本模型'
      : 'Could not parse the generated script. Try again or switch text models.';
  }

  // 7b. Embedded Super Agent handoff timeout / failure (must precede generic generation timeout)
  if (/super\s*agent\s+handoff/i.test(raw)) {
    return isZh
      ? '连接 AI 创作助手超时，请重试（若刚更新版本请刷新页面）'
      : 'Could not hand off to Super Agent in time. Please retry or refresh the page.';
  }

  // 8. Timeout
  if (/timed\s*out|timeout\b|AbortError/i.test(raw)) {
    if (opts?.batchWarning) return failureGuide[locale].timeout;
    return isZh
      ? '生成超时，请点击重试（未生成结果不会扣费）'
      : 'Generation timed out. Please try again (incomplete runs are not charged).';
  }

  // 9. Empty Assets / Missing task_id
  if (/did\s+not\s+return\s+task_id|succeeded\s+without\s+assets|returned\s+no\s+(images?|videos?|audio)|completed\s+without\s+media\s+output/i.test(raw)) {
    return isZh
      ? '模型本次未返回有效素材，请调整提示词或稍后重试'
      : 'No media was returned by the model. Adjust your prompt or try again.';
  }

  // 10. Speech text length / empty text / voice schema
  const textLimitMatch = /parameters\.text\s+exceeds\s+(\d+)\s+characters/i.exec(raw);
  if (textLimitMatch) {
    return isZh
      ? `配音文案超过模型上限（最多 ${textLimitMatch[1]} 字），请精简后重试`
      : `Voiceover text exceeds the ${textLimitMatch[1]}-character limit. Shorten it and try again.`;
  }
  if (/parameters\.text\s+must\s+not\s+be\s+empty/i.test(raw)) {
    return isZh ? '请输入配音文案后再生成' : 'Enter voiceover text before generating.';
  }
  if (/voice\s+schema\s+unavailable|no\s+supported\s+voice\s+available/i.test(raw)) {
    return isZh
      ? '该配音模型暂未加载到可用音色，请刷新模型列表或切换模型'
      : 'No supported voice is available for this model. Refresh the model list or switch models.';
  }

  // 11. Concurrency / Job Capacity / Execution Guard
  if (/already\s+running\s+as\s+job|job\s+capacity\s+reached|is\s+running\s+or\s+its\s+result\s+is\s+unknown/i.test(raw)) {
    return isZh
      ? '当前已有任务在运行，请等待完成或先停止后再试'
      : 'A task is already running. Wait for it to finish or stop it first.';
  }
  if (/job\s+\S+\s+already\s+completed/i.test(raw)) {
    return isZh
      ? '该任务已执行完成，请刷新画布查看结果'
      : 'This task already finished. Refresh the canvas to view the result.';
  }

  // 12. Circular Graph
  if (/contains\s+a\s+cycle|cycle\s+detected/i.test(raw)) {
    return isZh
      ? '画布节点连线存在循环依赖，请检查并断开闭环后再运行'
      : 'The workflow has a circular connection. Break the loop before running.';
  }

  // 13. Video Extension / Reference Constraints
  if (/video\s+extension\s+requires\s+a\s+source\s+video|video-extend\s+support/i.test(raw)) {
    return isZh
      ? '视频续写需要连接源视频，并选择支持续写的视频模型'
      : 'Video extension requires a source video and a model that supports extend mode.';
  }

  // 15. Connector / Vela / OpenDesign Upload & Download
  if (/vela[\s-]*cli/i.test(raw) && /not\s+(found|installed)|ENOENT|missing/i.test(raw)) {
    return isZh
      ? '未检测到本地登录组件，请先重新安装或使用 API Key 接入'
      : 'Local sign-in helper not found. Reinstall it or use an API key instead.';
  }
  if (/vela\s+login/i.test(raw)) {
    return isZh
      ? 'OpenDesign 登录未完成或已取消，请重新点击登录'
      : 'OpenDesign sign-in was cancelled or did not finish. Try signing in again.';
  }
  if (/missing\s+runtimeKey|account\s+changed/i.test(raw)) {
    return isZh
      ? '登录状态已变更，请刷新账号状态后重试'
      : 'Account state changed. Refresh your account status and try again.';
  }
  if (/opendesign\s+upload|failed\s+to\s+fetch\s+reference\s+image/i.test(raw)) {
    return isZh
      ? '参考素材上传失败，请检查网络或素材格式后重试'
      : 'Reference upload failed. Check your network or file format and try again.';
  }
  if (/opendesign\s+video\s+download/i.test(raw)) {
    return isZh
      ? '生成结果下载失败，请稍后重试'
      : 'Failed to download the generated video. Please try again.';
  }

  // 16. Compatible / Generic Endpoint Auth Errors
  if (/endpoint\s+returned\s+HTTP\s*(401|403)/i.test(raw)) {
    return isZh
      ? '接口鉴权失败，请检查 API Key 或 Base URL 是否正确'
      : 'Endpoint authentication failed. Check your API key and Base URL.';
  }
  if (/endpoint\s+returned\s+HTTP\s*404/i.test(raw)) {
    return isZh
      ? '接口地址不可用（404），请检查 Base URL 配置'
      : 'Endpoint not found (404). Check your Base URL configuration.';
  }

  // 17. BYOK Provider Errors
  if (byokProvider) {
    if (/\bHTTP\s*(401|403)\b|invalid\s*(api\s*)?key|unauthorized|authentication/i.test(raw)) {
      return isZh
        ? `${byokProvider} API Key 无效或无权限，请在「设置 → 模型服务」核对`
        : `Invalid or unauthorized ${byokProvider} API key. Check Settings → Model Providers.`;
    }
    return isZh
      ? `${byokProvider} 请求失败，请稍后重试或检查模型参数`
      : `${byokProvider} request failed. Try again or check model parameters.`;
  }

  // 18. External CLI Agents
  if (
    /session\s+ended\s+unexpectedly|exited\s+with\s+code|\b(codex|claude\s*code|antigravity|pi\s+agent)\b.*\b(failed|exited|error|crashed)\b/i.test(
      raw,
    )
  ) {
    return isZh
      ? '本地 Agent 会话意外中断，请检查工具登录状态后重试'
      : 'Local agent session ended unexpectedly. Check its sign-in status and try again.';
  }

  // 19. Archive / Upload / Project / Canvas / Template / 3D / WebGL
  if (
    (invalidArchive ??= archivePattern()).test(raw) ||
    /\binvalid[_\s-]*archive\b/i.test(raw) ||
    /archive\s+(exceeds|too\s+large|buffer\s+is\s+empty)|missing\s+zip\s+file/i.test(raw)
  ) {
    return isZh
      ? '项目压缩包格式无效或超出大小限制，请重新导出后再导入'
      : 'Project archive is invalid or too large. Export it again and retry.';
  }
  if (/cannot\s+delete\s+the\s+only\s+remaining\s+canvas/i.test(raw)) {
    return isZh
      ? '项目至少需要保留一个画布，无法删除最后一个画布'
      : 'A project must keep at least one canvas.';
  }
  if (/project\s+not\s+found/i.test(raw)) {
    return isZh ? '未找到该项目，可能已被移动或删除' : 'Project not found. It may have been moved or deleted.';
  }
  if (/project\s+already\s+exists/i.test(raw)) {
    return isZh ? '同名项目已存在，请更换名称后重试' : 'A project with this name already exists.';
  }
  if (/canvas\s+not\s+found/i.test(raw)) {
    return isZh ? '未找到该画布，请刷新项目后重试' : 'Canvas not found. Refresh the project and try again.';
  }
  const templateMessage = templateMediaMessage?.(raw, locale);
  if (templateMessage) return templateMessage;
  if (/linkFolder\s+requires|path\s+is\s+not\s+a\s+directory|rootDir\s+is\s+required/i.test(raw)) {
    return isZh ? '请选择有效的本地文件夹路径' : 'Choose a valid local folder path.';
  }
  if (/sculta|glbRelativePath\s+is\s+required|3d\s+model\s+not\s+found/i.test(raw)) {
    return isZh ? '3D 模型生成或加载失败，请检查参数后重试' : '3D model generation or loading failed. Please try again.';
  }
  if (/webgl.*(failed|not\s+available|unavailable)/i.test(raw)) {
    return isZh ? '当前浏览器暂不支持 WebGL，无法渲染 3D 预览' : 'WebGL is unavailable in this browser for 3D preview.';
  }
  if (/failed\s+to\s+load\s+(glb|3d\s+model)/i.test(raw)) {
    return isZh ? '3D 模型加载失败，请检查文件是否完整' : 'Failed to load the 3D model.';
  }

  // 20. Network Errors
  if (/failed\s+to\s+fetch|network\s*error|fetch\s+failed|ECONNRESET|ENOTFOUND/i.test(raw)) {
    return isZh
      ? '网络连接异常，请检查网络或代理设置后重试'
      : 'Network connection failed. Check your network or proxy settings and try again.';
  }

  // 20b. Upstream HTTP 400 invalid_request / parameter mismatch
  if (
    /code=invalid_request|"error"\s*:\s*"invalid_request"|check\s+the\s+request\s+parameters/i.test(raw)
  ) {
    return isZh
      ? '生成模式或参数与当前模型不兼容，请检查所选模式、输入素材或切换模型后重试'
      : 'The selected mode or parameters are incompatible with this model. Check mode, inputs, or switch models and try again.';
  }

  // 21. Generic English fallbacks when locale is zh-CN
  if (isZh) {
    for (const [pattern, zhText] of ZH_EXACT_FALLBACKS) {
      if (pattern.test(raw)) return zhText;
    }
  }

  // 22. Catch-all sanitizer: never expose raw JSON, HTTP 4xx/5xx, stderr, or stack traces
  if (looksTechnical(raw)) {
    if (context === 'node') {
      return isZh ? '生成失败，请稍后重试' : 'Generation failed. Please try again.';
    }
    if (context === 'agent') {
      return isZh ? 'Agent 响应异常，请稍后重试' : 'Agent request failed. Please try again.';
    }
    return isZh ? '操作未能完成，请稍后重试' : 'Something went wrong. Please try again.';
  }

  // Preserve already-clean human-readable messages (e.g., localized validation errors)
  const localized = localizeWorkflowSummary(raw, locale);
  if (localized !== raw) return localized;
  if (isZh && hasCjk(raw)) return raw;
  return raw;
}
