import { contentPolicyCategory } from '../../../../../../packages/opentv-shared/content-policy.ts';
import { quoteSpecCode, quoteSpecMessage, validQuoteOption, type QuoteField } from '../../../../../../packages/opentv-shared/quote-spec.ts';
import { parseAmrUnsupportedProfileError, type CloudModelCapabilities } from '../../pilot/model-capabilities.ts';
import { isContentPolicyCode } from '../../metrics.ts';

function rejectedField(detail: string): QuoteField | undefined {
  if (/output[ _]profile|输出规格/i.test(detail)) return 'profile';
  if (/\bresolutions?\b|清晰度|分辨率/i.test(detail)) return 'resolution';
  if (/generate[ _]audio|声音设置|音频开关|^(?:audio|声音|音频)$/i.test(detail) ||
      /(?:unsupported|invalid|does not support) audio\b|\baudio (?:is )?(?:not supported|unsupported|unavailable)/i.test(detail) ||
      /不支持(?:声音|音频)|(?:声音|音频)(?:不支持|不可用)/.test(detail)) return 'audio';
  if (/\bratios?\b|aspect_ratio|比例|宽高比/i.test(detail)) return 'ratio';
  if (/\bdurations?\b|时长/i.test(detail)) return 'duration';
  if (/\bquality\b|画质/i.test(detail)) return 'quality';
  if (/reference|input[ _](?:images?|videos?)|image_url|first_frame|last_frame|multimodal|vision|\bedits?\b|参考(?:图|视频|素材)/i.test(detail)) return 'references';
  if (/^(?:counts?)$|(?:output|image|video|invalid|unsupported) count\b|number of outputs|生成数量|输出数量/i.test(detail)) return 'count';
  if (/(?:images|videos) (?:not supported|unsupported)|does not support (?:images|videos)|at most \d+ images/i.test(detail)) return 'references';
}

function normalizeOption(field: QuoteField, value: string) {
  if (field === 'duration') return value.replace(/^(\d+)\s*(?:s|秒)?$/i, '$1s');
  if (field === 'audio') {
    if (/^(true|on|开|开启)$/i.test(value)) return 'On';
    if (/^(false|off|关|关闭)$/i.test(value)) return 'Off';
  }
  return value;
}

function inCatalog(field: QuoteField, value: string, caps: CloudModelCapabilities | undefined, editing: boolean) {
  if (!caps) return false;
  const profiles = caps.outputProfiles?.[editing ? 'edits' : 'generations']?.profiles;
  const matches = (size: string) => size.toLowerCase() === value.toLowerCase();
  switch (field) {
    case 'profile': return profiles?.some(p => matches(p.aspect_ratio + ' / ' + p.resolution));
    case 'resolution': return caps.outputProfiles
      ? profiles?.some(p => matches(p.resolution)) : caps.resolutions?.some(matches);
    case 'ratio': return caps.outputProfiles
      ? profiles?.some(p => p.aspect_ratio === value) : caps.aspectRatios?.includes(value);
    case 'duration': return caps.durations?.includes(Number(value.slice(0, -1)));
    case 'audio': return caps.audio?.values.includes(value.toLowerCase());
    default: return false;
  }
}

export function confirmedSpecFailure(rawCode: unknown, message: string, caps?: CloudModelCapabilities, editing = false) {
  const code = typeof rawCode === 'string' ? rawCode : '';
  const policy = contentPolicyCategory(code + ' ' + message, isContentPolicyCode(code));
  if (policy) {
    return { code: 'CONTENT_POLICY_VIOLATION',
      message: policy !== 'content_policy' ? policy : 'Content blocked by safety checks.' };
  }
  // Prefer concrete service errors over incidental mentions of media settings.
  const detail = (code + ' ' + message).replaceAll('_', ' ');
  if (/insufficient (balance|credits?)|voice (?:id )?not found|model (?:is )?(?:disabled|unavailable|not found)/i.test(detail) ||
      /(?:prompt|text) too long|余额不足|积分不足|音色(?:已)?(?:不存在|下架|停用)|模型(?:已)?(?:停用|禁用|下架)|(?:文案|文字|提示词|文本)(?:内容|长度)?(?:太长|过长|超限|超过|超出)|(?:上传|下载|读取)失败/i.test(detail)) return;

  // Only accept an explicit supported list, never the rejected value or surrounding prose.
  const profiles = /\bsupported\s+\{\s*aspect_ratio\s*,\s*resolution\s*\}\s+profiles\s*:[^;\n]*/i.exec(message);
  const list = /(?:(?<!not )\bsupported\s+|(?<!不)支持的?\s*|可选)(resolutions?|(?:aspect[ _])?ratios?|durations?|quality|counts?|(?:generate[ _])?audio|清晰度|分辨率|(?:画面)?比例|宽高比|时长|声音(?:设置)?|音频(?:开关)?|画质(?:档位)?|(?:生成|输出)数量)(?:\s+values)?\s*[:：]\s*([^;；。\n]+)/i.exec(message);
  const field = profiles ? 'profile' : rejectedField(list?.[1] ?? message.trim()) ?? rejectedField(code.replaceAll('_', ' '));
  if (!field) return;
  const values = profiles
    ? parseAmrUnsupportedProfileError('unpublished output profile; ' + profiles[0]).map(p => p.aspect_ratio + ' / ' + p.resolution)
    : list
      ? list[2].replace(/\.$/, '').split(/[,，、/]/).map(value => normalizeOption(field, value.trim()))
      : [];
  const options = [...new Set(values.filter(value => validQuoteOption(field, value) && inCatalog(field, value, caps, editing)))].slice(0, 6);
  return { code: quoteSpecCode, message: quoteSpecMessage(field, options) };
}
