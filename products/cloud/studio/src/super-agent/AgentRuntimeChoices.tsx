import { Button } from 'open-design-ui/button';
import type { AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import { useI18n } from '../i18n/I18n';
import { RiCloudLine, RiComputerLine, RiLink, RiPlugLine } from 'open-design-ui/icons';
import type { LocalAgentChoice } from './useLocalAgent';

export function AgentRuntimeChoices({ localAgent, runtimes, activeRuntime, selectRuntime, close }: {
  localAgent?: LocalAgentChoice;
  runtimes?: AgentRuntimeInfo[];
  activeRuntime?: AgentRuntimeInfo;
  selectRuntime: (runtime: AgentRuntimeInfo) => void;
  close: () => void;
}) {
  const { t } = useI18n();
  if (localAgent) {
    return <div className="om-sa-runtime-pills" role="group" aria-label={t('Execution runtime')}>
      {[false, true].map(local => (
        <Button variant="plain" type="button" key={String(local)} className="om-sa-runtime-pill"
          aria-pressed={localAgent.selected === local} data-active={localAgent.selected === local || undefined}
          onClick={() => { localAgent.select(local); if (local) close(); }}>
          {local ? <RiComputerLine size={13} /> : <RiCloudLine size={13} />}
          <span>{local ? `${t('Local Agent')} · Codex` : t('Cloud models')}</span>
        </Button>
      ))}
    </div>;
  }
  if (!runtimes || !(runtimes.length > 1 || (activeRuntime && activeRuntime.kind !== 'local-direct'))) return null;
  return <div className="om-sa-runtime-pills" role="group" aria-label={t('Execution runtime')}>
    {runtimes.map(rt => {
      const selected = activeRuntime?.id === rt.id;
      const Icon = rt.kind === 'local-bridge' ? RiLink : rt.kind === 'remote-service' ? RiPlugLine : RiComputerLine;
      return <Button key={rt.id} variant="plain" type="button" className="om-sa-runtime-pill"
        aria-pressed={selected} data-active={selected || undefined} disabled={rt.status === 'disabled'}
        onClick={() => selectRuntime(rt)}>
        <Icon size={13} />
        <span>{t(rt.name)}</span>
        <span className="om-sa-runtime-pill-dot" data-online={rt.status === 'online' || undefined} aria-hidden="true" />
      </Button>;
    })}
  </div>;
}
