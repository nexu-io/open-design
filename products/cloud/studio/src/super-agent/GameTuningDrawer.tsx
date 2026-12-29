/**
 * Secondary full-parameter Live Tuning drawer docked along the edge of the game preview pane.
 * Collapsed by default so gameplay stays unobstructed; opened on demand from the preview topbar
 * or from an InlineTuningCard's "All params" action.
 */
import { Button } from 'open-design-ui/button';
import { useMemo } from 'react';
import type { GameTuningParam } from '../../../shared/game-tuning';
import { useI18n } from '../i18n/I18n';
import { TuningParamRow } from './InlineTuningCard';
import { gameTuningActions, useGameTuningSession } from './gameTuningStore';
import './gameTuning.css';
import { RiAnticlockwiseLine, RiCloseLine, RiEqualizerLine } from 'open-design-ui/icons';

export interface GameTuningDrawerProps {
  gameId: string;
  onClose: () => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}

export function GameTuningDrawer({
  gameId,
  onClose,
  onNotify,
}: GameTuningDrawerProps) {
  const { t } = useI18n();
  const session = useGameTuningSession(gameId);
  const state = session?.state;

  const grouped = useMemo(() => {
    if (!state?.available) return [];
    const groups = new Map<string, GameTuningParam[]>();
    for (const param of state.values) {
      const key = param.group || t('General');
      const list = groups.get(key);
      if (list) list.push(param);
      else groups.set(key, [param]);
    }
    return [...groups.entries()];
  }, [state, t]);

  if (!state?.available) return null;

  const dirtyCount = state.dirtyCount;
  const readOnly = state.readOnly;

  const handleSave = async () => {
    const result = await gameTuningActions.commit(gameId);
    if (result.ok) {
      onNotify?.(t('Saved tuning.json without reloading the game'), 'info');
    } else if (result.error) {
      onNotify?.(result.error, 'error');
    }
  };

  const handleReset = async () => {
    const result = await gameTuningActions.reset(gameId);
    if (result.ok) {
      onNotify?.(t('Restored saved tuning parameters'), 'info');
    } else if (result.error) {
      onNotify?.(result.error, 'error');
    }
  };

  return (
    <aside className="om-sa-tune-drawer" aria-label={t('All tuning parameters')} data-tuning-drawer="true">
      <div className="om-sa-tune-drawer-head">
        <div className="om-sa-tune-drawer-title">
          <RiEqualizerLine size={14} />
          <span>{t('Tuning')}</span>
          <span className="om-sa-tune-count-pill">{state.values.length}</span>
        </div>
        <Button size="xs"
          variant="ghost"
          className="motion-icon-button"
          aria-label={t('Close tuning drawer')}
          onClick={onClose}
          icon={<RiCloseLine size={14} />}
        />
      </div>

      {state.presets.length > 0 && (
        <div className="om-sa-tune-drawer-presets">
          <div className="om-sa-tune-presets" role="group" aria-label={t('Feel presets')}>
            {state.presets.map(preset => (
              <Button
                key={preset.id}
                variant="plain"
                type="button"
                className="om-sa-tune-preset-btn"
                data-active={state.activePreset === preset.id || undefined}
                onClick={() => gameTuningActions.applyPreset(gameId, preset.id)}
              >
                {preset.label}
              </Button>
            ))}
          </div>
        </div>
      )}

      {state.error && (
        <div className="om-sa-tune-drawer-warn" role="status">
          {state.error}
        </div>
      )}

      <div className="om-sa-tune-drawer-scroll">
        {grouped.map(([groupName, items]) => (
          <div key={groupName} className="om-sa-tune-group">
            <div className="om-sa-tune-group-label">{groupName}</div>
            <div className="om-sa-tune-list">
              {items.map(param => (
                <TuningParamRow
                  key={param.id}
                  gameId={gameId}
                  param={param}
                  value={state.liveValues[param.id] ?? param.value}
                  savedValue={state.savedValues[param.id] ?? param.value}
                  animatedFrom={session?.animatedFrom[param.id]}
                  flashing={Boolean(session?.flashIds.has(param.id))}
                />
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="om-sa-tune-drawer-foot">
        <div className="om-sa-tune-foot-left">
          <Button
            variant="plain"
            type="button"
            className="om-sa-tune-btn-tonal"
            disabled={dirtyCount === 0}
            onClick={() => void handleReset()}
          >
            <RiAnticlockwiseLine size={12} />
            <span>{t('Reset')}</span>
          </Button>
        </div>
        <div className="om-sa-tune-foot-right">
          {!readOnly ? (
            <Button
              variant="plain"
              type="button"
              className="om-sa-tune-btn-primary"
              disabled={dirtyCount === 0 || Boolean(session?.saving)}
              onClick={() => void handleSave()}
            >
              <span>{dirtyCount > 0 ? t('Save ({count})', { count: dirtyCount }) : t('Saved')}</span>
            </Button>
          ) : (
            <span className="om-sa-tune-readonly-tag">{t('Template preview')}</span>
          )}
        </div>
      </div>
    </aside>
  );
}
