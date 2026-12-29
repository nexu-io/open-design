/**
 * Pure narrative synthesizer for the "About you" Memory Digest card.
 *
 * Converts structured white-box memories and recent Work Agent sessions into
 * a warm, human-readable paragraph localized across all 11 supported locales
 * (`en/zh/ja/ko/de/fr/ru/es/pt/it/tr`).
 */
import {
  DEFAULT_PERSONAL_AGENT_NAME,
  type ManagedSessionSummary,
  type PersonalAgentMemoryItem,
  type PersonalAgentProfile,
} from '../../shared/personal-agent.ts';
import { resolvePersonalAgentLang } from './briefs.ts';
import { formatPaTemplate, paDigestMessages } from './i18n.ts';

export function buildMemoryDigest(
  memories: readonly PersonalAgentMemoryItem[],
  sessions: readonly ManagedSessionSummary[],
  profile: Pick<PersonalAgentProfile, 'name'>,
  opts?: { locale?: string; hasChineseContext?: boolean },
): string {
  const profileNotes = memories.filter((m) => m.scope === 'user_profile');
  const workingNotes = memories.filter((m) => m.scope === 'working_memory');
  const activeTitles = sessions
    .slice(0, 3)
    .map((s) => s.title.trim())
    .filter(Boolean);
  const cjkFallback = Boolean(opts?.hasChineseContext)
    || memories.some((m) => /[\u4e00-\u9fff]/.test(m.content));
  const lang = resolvePersonalAgentLang(opts?.locale, cjkFallback);
  const name = profile.name || DEFAULT_PERSONAL_AGENT_NAME;
  const copy = paDigestMessages(lang);

  if (profileNotes.length === 0 && workingNotes.length === 0 && activeTitles.length === 0) {
    return formatPaTemplate(copy.empty, { name });
  }

  const parts: string[] = [];
  if (profileNotes.length > 0) {
    const snippets = profileNotes.slice(0, 3).map((m) => m.content.trim()).filter(Boolean);
    if (snippets.length > 0) {
      const template = snippets.length === 1 ? copy.preferencesOne : copy.preferencesMany;
      parts.push(formatPaTemplate(template, { items: snippets.join(copy.prefSeparator) }));
    }
  }
  if (workingNotes.length > 0) {
    const focus = workingNotes.slice(0, 2).map((m) => m.content.trim()).filter(Boolean);
    if (focus.length > 0) {
      parts.push(formatPaTemplate(copy.focus, { items: focus.join(copy.focusSeparator) }));
    }
  }
  if (activeTitles.length > 0) {
    const quoted = activeTitles
      .map((t) => `${copy.quoteOpen}${t}${copy.quoteClose}`)
      .join(copy.sessionSeparator);
    parts.push(formatPaTemplate(copy.sessions, { items: quoted }));
  }

  return parts.join(copy.joiner);
}
