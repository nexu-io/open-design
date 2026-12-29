import { Button } from 'open-design-ui/button';
import { useEffect } from 'react';
import { hostAppLabel } from '../../../shared/host-default-agent';
import { useI18n } from '../i18n/I18n';
import { send, type Fields } from '../motion/reporting';
import { copyTextToClipboard } from '../utils/clipboard';
import { RiArrowGoBackLine, RiExternalLinkLine, RiFileCopyLine } from 'open-design-ui/icons';

type Click = Fields<'ui_click'>;
const trackedHosts = new Set<string>(['codex', 'claude', 'deepseek', 'chatgpt']);
const targetAgent = (host: string) => (trackedHosts.has(host) ? { target_agent: host as NonNullable<Click['target_agent']> } : {});
const studio = { page_name: 'creative_studio', studio_id: 'game', area: 'game_handoff' } as const;
const shownThisTab = new Set<string>();

/** The prompt the user pastes back into the app that opened Studio. The idea text never leaves the browser in reports. */
export function hostAppPrompt(t: (key: string, values?: Record<string, string | number>) => string, idea: string): string {
  const trimmed = idea.trim();
  return trimmed
    ? t('Use the OpenGame MCP to build this game, then open its preview in OpenGame:\n\n{idea}', { idea: trimmed })
    : t('Use the OpenGame MCP to make a game with me: ask what I want to build, create it in OpenGame, then open its preview.');
}

/**
 * Shown instead of the plain "install an Agent" notice when no local Agent can run and Studio was
 * opened from a known app. The app that opened Studio already has the OpenGame MCP, so the fastest
 * path is to continue there rather than install a command-line Agent first.
 */
export function HostAppHandoff({ hostAgent, idea, onCopied, onConfigure }: {
  hostAgent: string;
  idea: string;
  onCopied: (copied: boolean) => void;
  onConfigure: () => void;
}) {
  const { t } = useI18n();
  const host = hostAppLabel(hostAgent);

  useEffect(() => {
    if (!host || shownThisTab.has(hostAgent)) return;
    shownThisTab.add(hostAgent);
    send('studio_notice_shown', { notice: 'host_app_handoff' });
  }, [host, hostAgent]);

  if (!host) return null;
  const prompt = hostAppPrompt(t, idea);
  return (
    <div className="om-sa-agent-banner om-sa-host-handoff" data-host={hostAgent}>
      <RiArrowGoBackLine size={15} />
      <span className="om-sa-host-handoff-text">
        <strong>{t('Continue in {host}', { host })}</strong>
        <small>{t('You opened OpenGame from {host}. It can keep building with the OpenGame MCP, so you do not need to install a command-line Agent first.', { host })}</small>
      </span>
      <span className="om-sa-host-handoff-actions">
        <Button
          variant="plain"
          className="om-button h-auto om-sa-host-handoff-primary"
          onClick={() => {
            send('ui_click', { ...studio, element: 'copy_host_prompt', ...targetAgent(hostAgent) });
            void copyTextToClipboard(prompt).then(onCopied);
          }}
        >
          <RiFileCopyLine size={14} />
          {t('Copy prompt for {host}', { host })}
        </Button>
        {hostAgent === 'codex' && (
          <a
            className="om-button h-auto om-sa-host-handoff-link"
            href={`codex://new?prompt=${encodeURIComponent(prompt)}`}
            title={t('Needs the Codex desktop app. Opens a new chat with the instruction filled in; press send yourself.')}
            onClick={() => send('ui_click', { ...studio, element: 'open_in_codex', ...targetAgent(hostAgent) })}
          >
            <RiExternalLinkLine size={14} />
            {t('Open in Codex')}
          </a>
        )}
        <Button variant="plain" className="om-button h-auto om-sa-host-handoff-link" onClick={onConfigure}>
          {t('Configure Local Agent')}
        </Button>
      </span>
    </div>
  );
}
