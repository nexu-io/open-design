import { storageText } from '@shared/storage';
import { useMemo } from 'react';
import { Button } from 'open-design-ui/button';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiDownload2Line from 'open-design-ui/icons/download-2-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiStopLine from 'open-design-ui/icons/stop-line';
import { getTranslations, type Locale } from '../../i18n';

export const mlxHardware = (id: string) => <span className="otv-sc-pill">Apple Silicon · ≥ 16 GiB{id === 'qwen2.5-vl-7b' && ' · macOS ≥ 15'}</span>;

export interface LocalModelEntry {
  id: string;
  name: string;
  role: string;
  tier: 'core' | 'optional' | 'global';
  format: string;
  expectedMb: number;
  installedMb: number | null;
  storageIncomplete?: boolean;
  installed: boolean;
  verifying?: boolean;
  needsRepair?: boolean;
  partial: boolean;
  running: boolean;
  starting?: boolean;
  canStart?: boolean;
  runtimeReady?: boolean;
  deletable: boolean;
  canDownload: boolean;
  downloadState: 'idle' | 'downloading' | 'paused' | 'error';
  downloadPercent: number;
  speedMbPerSec: number;
  mirrorLabel?: string;
  downloadError?: string;
}

interface OpenSkydiveLocalModelLibraryProps {
  locale: Locale;
  localModels: LocalModelEntry[];
  totalMb: number | null;
  loading: boolean;
  busyId: string | null;
  vlmStarting: boolean;
  formatSize: (mb: number | null) => string;
  onRefresh: () => void;
  onStartLocalVlm: () => void;
  onStopLocalVlm: () => void;
  onPauseModel: (id: string) => void;
  onDownloadModel: (id: string) => void;
  onDeleteModel: (m: LocalModelEntry) => void;
}

const VOICE_IDS = ['sensevoice', 'amphionlive-9b', 'streaming-asr', 'whisper-base-global'] as const;
const TURN_IDS = ['livekit-eou'] as const;
const VISION_IDS = ['qwen2.5-vl-7b', 'dexter-0.8b'] as const;

export function OpenSkydiveLocalModelLibrary({
  locale,
  localModels,
  totalMb,
  loading,
  busyId,
  vlmStarting,
  formatSize,
  onRefresh,
  onStartLocalVlm,
  onStopLocalVlm,
  onPauseModel,
  onDownloadModel,
  onDeleteModel,
}: OpenSkydiveLocalModelLibraryProps) {
  const t = useMemo(() => getTranslations(locale).openskydive, [locale]);

  const byId = useMemo(() => new Map(localModels.map((m) => [m.id, m])), [localModels]);
  const voiceInstalled = useMemo(
    () => VOICE_IDS.some((id) => byId.get(id)?.installed),
    [byId],
  );

  const badgeAndDesc = useMemo(() => {
    const map: Record<string, { badge: string; tone?: 'accent'; desc: string }> = {
      sensevoice: { badge: t.modelsBadgeRecommended, tone: 'accent', desc: t.modelsDescSensevoice },
      'amphionlive-9b': { badge: t.modelsBadgeFlagship, tone: 'accent', desc: t.modelsDescAmphion },
      'streaming-asr': { badge: t.modelsBadgeAlt, desc: t.modelsDescStreaming },
      'whisper-base-global': { badge: t.modelsBadgeAlt, desc: t.modelsDescWhisper },
      'livekit-eou': { badge: t.modelsBadgePair, desc: t.modelsDescLivekit },
      'qwen2.5-vl-7b': { badge: t.modelsBadgeOffline, desc: t.modelsDescQwenVl },
      'dexter-0.8b': { badge: t.modelsBadgeAdvanced, desc: t.modelsDescDexter },
    };
    return map;
  }, [t]);

  const groups = useMemo(() => {
    const pick = (ids: readonly string[]) =>
      ids.map((id) => byId.get(id)).filter((m): m is LocalModelEntry => Boolean(m));
    const known = new Set<string>([...VOICE_IDS, ...TURN_IDS, ...VISION_IDS]);
    const extra = localModels.filter((m) => !known.has(m.id));
    return [
      {
        key: 'voice',
        title: t.modelsGroupVoiceTitle,
        hint: t.modelsGroupVoiceHint,
        readyLabel: voiceInstalled ? t.modelsGroupVoiceReady : null,
        items: pick(VOICE_IDS),
      },
      {
        key: 'turn',
        title: t.modelsGroupTurnTitle,
        hint: t.modelsGroupTurnHint,
        readyLabel: null,
        items: pick(TURN_IDS),
      },
      {
        key: 'vision',
        title: t.modelsGroupVisionTitle,
        hint: t.modelsGroupVisionHint,
        readyLabel: null,
        items: [...pick(VISION_IDS), ...extra],
      },
    ].filter((g) => g.items.length > 0);
  }, [byId, localModels, t, voiceInstalled]);

  return (
    <section className="otv-sc-card">
      <div className="otv-sc-card-head">
        <div>
          <h2 className="otv-sc-card-title">{t.modelsTitle}</h2>
          <p className="otv-sc-row-desc otv-sk-set-subdesc">{t.modelsGuide}</p>
          <p className="otv-sc-row-desc otv-sk-set-subdesc">
            {t.modelsUsedPrefix.replace('{size}', formatSize(totalMb))}
            {localModels.some(m => m.storageIncomplete) && ` · ${(storageText[locale as keyof typeof storageText] ?? storageText['en-US']).partial}`}
          </p>
        </div>
        <Button type="button" variant="ghost" size="sm" icon={<RiRefreshLine size={13} />} onClick={onRefresh}>
          {t.modelsRefresh}
        </Button>
      </div>

      {loading && localModels.length === 0 ? (
        <div className="otv-sc-empty">{t.modelsLoading}</div>
      ) : (
        groups.map((group) => (
          <div key={group.key} className="otv-sk-model-group">
            <div className="otv-sk-model-group-head">
              <div className="otv-sk-set-inline">
                <span className="otv-sk-model-group-title">{group.title}</span>
                {group.readyLabel && (
                  <span className="otv-sc-pill otv-sc-pill--success">{group.readyLabel}</span>
                )}
              </div>
              <div className="otv-sc-row-desc">{group.hint}</div>
            </div>

            {group.items.map((m) => {
              const isDownloading = m.downloadState === 'downloading';
              const isPaused = m.downloadState === 'paused' || m.partial;
              const isBusy = busyId === m.id;
              const meta = badgeAndDesc[m.id];
              const isPrimaryRecommended = m.id === 'sensevoice' && !voiceInstalled;

              return (
                <div key={m.id} className="otv-sc-row otv-sk-set-model-row">
                  <div className="otv-sc-row-info">
                    <div className="otv-sk-set-inline">
                      <strong className="otv-sc-row-label">{m.name}</strong>
                      {meta?.badge && (
                        <span className={`otv-sc-pill ${meta.tone === 'accent' ? 'otv-sc-pill--success' : ''}`}>
                          {meta.badge}
                        </span>
                      )}
                      <span className="otv-sc-pill">{m.format}</span>
                      {m.canDownload === false && mlxHardware(m.id)}
                      {m.needsRepair && <span className="otv-sc-pill">{t.modelsStatusRepair}</span>}
                      {m.verifying && <span className="otv-sc-pill">{t.modelsStatusVerifying}</span>}
                      {m.running && <span className="otv-sc-pill otv-sc-pill--success">{t.modelsStatusRunning}</span>}
                      {!m.running && m.starting && <span className="otv-sc-pill">{t.modelsStatusStarting}</span>}
                      {!m.running && !m.starting && !m.verifying && m.installed && (
                        <span className="otv-sc-pill">{t.modelsStatusInstalled}</span>
                      )}
                    </div>
                    <div className="otv-sc-row-desc">{meta?.desc || m.role}{m.storageIncomplete && ` · ${(storageText[locale as keyof typeof storageText] ?? storageText['en-US']).partial}`}</div>
                    {(isDownloading || isPaused) && (
                      <div className="otv-sk-set-progress">
                        <div className="otv-sk-progress-track">
                          <div
                            className={`otv-sk-progress-fill ${isDownloading ? 'is-active' : ''}`}
                            style={{ width: `${m.downloadPercent}%` }}
                          />
                        </div>
                        <div className="otv-sc-row-desc otv-sk-set-progress-meta">
                          {m.mirrorLabel ? `${m.mirrorLabel} · ` : ''}
                          {isDownloading && m.speedMbPerSec > 0 ? `${m.speedMbPerSec.toFixed(1)} MB/s · ` : ''}
                          {formatSize(m.installedMb)} / {formatSize(m.expectedMb)} ({m.downloadPercent}%)
                        </div>
                      </div>
                    )}
                    {m.downloadError && (
                      <div className="otv-sc-row-desc otv-sk-set-error">{m.downloadError}</div>
                    )}
                  </div>

                  <div className="otv-sk-set-actions">
                    <span className="otv-sc-row-desc otv-sk-set-size">
                      {m.installed ? formatSize(m.installedMb) : formatSize(m.expectedMb)}
                    </span>
                    {m.canStart && m.installed && !m.running && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        icon={<RiPlayLine size={13} />}
                        disabled={vlmStarting || Boolean(m.starting || m.verifying)}
                        onClick={onStartLocalVlm}
                      >
                        {m.starting || vlmStarting ? t.modelsBtnStarting : t.modelsBtnStart}
                      </Button>
                    )}
                    {m.canStart && m.installed && m.running && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        icon={<RiStopLine size={13} />}
                        disabled={isBusy}
                        onClick={onStopLocalVlm}
                      >
                        {t.modelsBtnStop}
                      </Button>
                    )}
                    {isDownloading ? (
                      <Button type="button" variant="secondary" size="sm" disabled={isBusy} onClick={() => onPauseModel(m.id)}>
                        {t.modelsBtnPause}
                      </Button>
                    ) : !m.installed ? (
                      <Button
                        type="button"
                        variant={isPrimaryRecommended ? 'primary' : 'secondary'}
                        size="sm"
                        icon={<RiDownload2Line size={13} />}
                        disabled={isBusy || m.canDownload === false}
                        onClick={() => onDownloadModel(m.id)}
                      >
                        {isPaused ? t.modelsBtnResume : t.modelsBtnDownload}
                      </Button>
                    ) : null}
                    {m.deletable && (m.installed || isPaused) && !isDownloading && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        icon={<RiDeleteBinLine size={13} />}
                        disabled={isBusy}
                        onClick={() => onDeleteModel(m)}
                      >
                        {t.modelsBtnDelete}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))
      )}
    </section>
  );
}
