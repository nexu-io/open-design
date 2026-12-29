import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from 'open-design-ui/button';
import type { ScenarioId } from '../../../shared/scenarios';
import type { ScenarioRunSummary } from '../../../shared/scenario-runs';
import { Menu, MenuGroup, MenuGroupLabel, MenuItem } from '../components/ui/Menu';
import { useI18n } from '../i18n/I18n';
import { isDeferredP2Error } from '../motion/p2Deferred';
import { isKnownCloudGuest } from '../utils/cloudRuntime';
import { clearAdsStudioSeed, writeSavedOutputsPanelPref } from './adsStudioSeed';
import { reportAdsClick } from './adsTracking';
import { peekCachedScenarioList, readScenarioAgentChat, scenarioClient } from './scenarioClient';
import { isAgentTaskActive, readAgentTask, writeAgentTask, type AgentTask } from './useScenarioAgentTask';
import { RiArrowDownSLine, RiArrowRightSLine, RiHistoryLine, RiLoader4Line, RiRouteLine } from 'open-design-ui/icons';

const GENERIC_PREFIX_RE = /^((?:Draft|E-commerce Promo Kit|Black Friday)\s*[·—-]\s*)/i;
const GENERIC_TITLE_RE = /^(Draft|E-commerce Promo Kit|Black Friday)$/i;

function formatHubRunName(
  run: ScenarioRunSummary,
  t: ReturnType<typeof useI18n>['t'],
  formatDate: (value: number | Date, options?: Intl.DateTimeFormatOptions) => string,
): string {
  if (run.productName?.trim()) return run.productName.trim();
  const cleaned = run.title.replace(GENERIC_PREFIX_RE, '').trim();
  const isGeneric =
    !cleaned
    || GENERIC_TITLE_RE.test(cleaned)
    || /^\d{4}-\d{2}-\d{2}$/.test(cleaned);
  if (!isGeneric) return cleaned;
  const shortDate = formatDate(run.updatedAt, { month: 'numeric', day: 'numeric' });
  return shortDate
    ? t('Campaign kit · {date}', { date: shortDate })
    : t('Campaign kit');
}

export function AdsHubCampaignMenu({
  active,
  onOpenScenario,
  onHistoryDetected,
}: {
  active: boolean;
  onOpenScenario: (id: ScenarioId, runId?: string) => void;
  onHistoryDetected?: (hasHistory: boolean) => void;
}) {
  const { t, formatDate } = useI18n();
  const [deferred, setDeferred] = useState(false);
  const [runs, setRuns] = useState<ScenarioRunSummary[]>(() => {
    const cached = peekCachedScenarioList({ offset: 0, limit: 12 });
    return (cached?.runs ?? []).filter(item => item.archivedAt === null);
  });

  useEffect(() => {
    if (runs.length > 0) {
      onHistoryDetected?.(true);
    }
  }, [runs.length, onHistoryDetected]);
  const [liveTasks, setLiveTasks] = useState<Record<string, AgentTask>>({});

  const refreshRuns = useCallback(() => {
    if (isKnownCloudGuest()) return;
    void scenarioClient
      .list({ offset: 0, limit: 12 })
      .then(res => {
        setDeferred(false);
        const visible = (res.runs ?? []).filter(item => item.archivedAt === null);
        setRuns(visible);
        const cachedMap: Record<string, AgentTask> = {};
        const activeToVerify: AgentTask[] = [];
        for (const item of visible) {
          const task = readAgentTask(item.id);
          if (task) {
            cachedMap[item.id] = task;
            if (isAgentTaskActive(task)) activeToVerify.push(task);
          }
        }
        setLiveTasks(cachedMap);
        if (activeToVerify.length > 0) {
          void Promise.allSettled(
            activeToVerify.map(async task => {
              const { conversation } = await readScenarioAgentChat(task.chatId);
              if (conversation.id !== task.chatId) return null;
              const nextState = conversation.state;
              if (
                nextState === 'idle'
                || nextState === 'running'
                || nextState === 'waiting'
                || nextState === 'failed'
                || nextState === 'cancelled'
              ) {
                const updated: AgentTask = { chatId: task.chatId, runId: task.runId, state: nextState };
                writeAgentTask(updated);
                return updated;
              }
              return null;
            }),
          ).then(results => {
            const updates: Record<string, AgentTask> = {};
            for (const entry of results) {
              if (entry.status === 'fulfilled' && entry.value?.runId) {
                updates[entry.value.runId] = entry.value;
              }
            }
            if (Object.keys(updates).length > 0) {
              setLiveTasks(prev => ({ ...prev, ...updates }));
            }
          });
        }
      })
      .catch(err => {
        if (isDeferredP2Error(err)) {
          setDeferred(true);
        }
        // fail-open: Non-blocking quick-resume menu.
      });
  }, []);

  useEffect(() => {
    if (!active) return;
    refreshRuns();
  }, [active, refreshRuns]);

  const sortedRuns = useMemo(() => {
    return [...runs]
      .filter(item =>
        item.doneSteps > 0
        || item.poolCount > 0
        || item.pendingJobs > 0
        || Boolean(liveTasks[item.id] ?? readAgentTask(item.id)),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 8);
  }, [runs, liveTasks]);

  if (deferred) {
    return (
      <div className="om-scenario-error-panel" role="status" data-deferred-p2="true">
        <RiRouteLine size={16} />
        <span>{t('Workflows are coming in Phase 2.')}</span>
      </div>
    );
  }

  if (sortedRuns.length === 0) return null;

  return (
    <Menu
      presentation="panel"
      align="end"
      className="om-ads-campaign-menu om-ads-campaign-menu--sume"
      aria-label={t('Recent campaign kits')}
      onOpenChange={open => {
        if (open) {
          reportAdsClick('ads_hero', 'open_history');
          refreshRuns();
        }
      }}
      trigger={
        <Button
          variant="plain"
          type="button"
          className="om-fr-history-trigger om-sume-history-trigger"
          data-hub-campaign-switcher=""
        >
          <RiHistoryLine size={14} className="om-sume-history-icon" aria-hidden="true" />
          <span>{t('My kits')}</span>
          <small className="om-sume-history-count">{sortedRuns.length}</small>
          <RiArrowDownSLine size={13} className="om-sume-history-caret" aria-hidden="true" />
        </Button>
      }
    >
      <MenuGroup className="om-sume-campaign-group">
        <MenuGroupLabel className="om-ads-campaign-menu-head om-sume-campaign-head">
          <span>{t('Generated campaign kits')}</span>
          <span className="om-sume-campaign-head-count">{sortedRuns.length}</span>
        </MenuGroupLabel>
        <div className="om-sume-campaign-scroll">
          {sortedRuns.map((item, idx) => {
            const linkedTask = liveTasks[item.id] ?? readAgentTask(item.id);
            const isRunning = item.pendingJobs > 0 || isAgentTaskActive(linkedTask);
            const shortDate = formatDate(item.updatedAt, { month: 'numeric', day: 'numeric' });
            const subMeta = isRunning
              ? t('Running')
              : item.poolCount > 0
                ? t('{count} assets', { count: item.poolCount })
                : t('Generated');
            return (
              <MenuItem
                key={item.id}
                className="om-ads-campaign-item om-sume-campaign-item"
                onClick={() => {
                  reportAdsClick('ads_hero', 'recent_session', { sceneId: item.scenarioId, position: idx });
                  clearAdsStudioSeed();
                  writeSavedOutputsPanelPref(item.id, true);
                  onOpenScenario(item.scenarioId, item.id);
                }}
              >
                <span className="om-ads-campaign-item-row om-sume-campaign-row">
                  <span className="om-ads-campaign-item-copy om-sume-campaign-copy">
                    <strong className="om-ads-campaign-item-title om-sume-campaign-title">
                      {isRunning && (
                        <RiLoader4Line size={12} className="om-sume-campaign-running-icon" aria-hidden="true" />
                      )}
                      <span>{formatHubRunName(item, t, formatDate)}</span>
                    </strong>
                    {isRunning && (
                      <span className="om-ads-campaign-item-meta om-sume-campaign-meta">
                        {subMeta}
                      </span>
                    )}
                  </span>
                  <span className="om-sume-campaign-trail">
                    {shortDate && <span className="om-sume-campaign-date">{shortDate}</span>}
                    <RiArrowRightSLine size={14} className="om-sume-campaign-arrow" aria-hidden="true" />
                  </span>
                </span>
              </MenuItem>
            );
          })}
        </div>
      </MenuGroup>
    </Menu>
  );
}
