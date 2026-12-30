import { assetNameLabels, isPromptExcerpt, meaningfulAssetName, namingLanguage, validateAssetDisplayName } from '../shared/asset-names.ts';
import type { SuperAgentChat } from '../shared/super-agent.ts';

type NamingContext = Pick<SuperAgentChat, 'initialInterfaceLocale' | 'messages'>;

export function safeInterfaceLocale(value: unknown): string | undefined {
  if (!value) return undefined;
  try { return namingLanguage(value); } catch { return undefined; }
}

// Script hints only. The model resolves ambiguous languages from the actual brief.
// Never inject free-form user text into the naming instructions.
function briefScript(chat: NamingContext) {
  const brief = chat.messages.find(m => m.role === 'user' && m.text.trim())?.text ?? '';
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(brief)) return 'ja';
  if (/\p{Script=Hangul}/u.test(brief)) return 'ko';
  if (/\p{Script=Han}/u.test(brief)) return 'zh-CN';
  return undefined;
}

export function agentNamingGuidance(chat: NamingContext): string {
  const ui = safeInterfaceLocale(chat.initialInterfaceLocale);
  const script = briefScript(chat);
  return [
    'Name new projects and outputs across all studios, including standalone media, in this order: explicit user naming instructions within their scope, saved project namingLanguage, primary language of the initial creative brief' +
      (script ? ' (script hint: ' + script + ')' : '') + ', then interface language' + (ui ? ' (' + ui + ')' : '') + '.',
    'Set namingLanguage when creating Motion projects. Keep existing names, user titles, brands and proper nouns. Do not switch naming language just because a follow-up or model prompt uses another language.',
    'Give each new project a short descriptive title. For generated media use a concise content name plus optional purpose or transformation. Pass the same display name in name on generation and single-file library import, canvas labels and delivery. Keep filenames and paths separate. Never use an English generation prompt, path or ID as the display name.',
  ].join(' ');
}

// A later job poll or import can report the filename even when the original
// generation supplied a readable name. Keep display metadata separate from paths.
export function mediaDisplayName(value: unknown, path?: string, prompt?: string): string | undefined {
  if (!meaningfulAssetName(value) || value === 'Media asset') return;
  const name = value.trim();
  if (name === path || name === path?.split('/').at(-1) || isPromptExcerpt(name, prompt)) return;
  try { return validateAssetDisplayName(name); } catch { return undefined; }
}

export function mediaFallback(chat: NamingContext, kind: string, ordinal: number): string | undefined {
  const language = briefScript(chat) ?? safeInterfaceLocale(chat.initialInterfaceLocale);
  if (!language) return;
  const labels = assetNameLabels(language);
  const type = kind === 'asset-image' ? 'Image' : kind === 'asset-video' ? 'Video' : kind === 'asset-audio' ? 'Audio' : undefined;
  return type ? labels[type] + ' ' + ordinal : undefined;
}
