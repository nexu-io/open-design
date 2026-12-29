/**
 * Inline Focused Tuning Card rendered directly inside the Super Agent conversation stream.
 * Surfaces only the 2–5 parameters relevant to the active turn (avoiding a 20-slider dump
 * or an obstructive floating overlay over the game canvas) and auto-collapses older turns
 * into compact applied-diff rows.
 */
import { Button } from 'open-design-ui/button';
import { Slider } from 'open-design-ui/slider';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  deriveTuningStep,
  formatTuningValue,
  valuesEqual,
  type GameTuningParam,
  type GameTuningScalar,
  type SuperAgentTuningCard,
} from '../../../shared/game-tuning';
import { useI18n } from '../i18n/I18n';
import { trackV2ElementClicked } from '../motion/trackingV2';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract';
import { gameTuningActions, useGameTuningSession } from './gameTuningStore';
import './gameTuning.css';
import { RiAnticlockwiseLine, RiCheckLine, RiEqualizerLine, RiSparklingLine } from 'open-design-ui/icons';

export interface TuningParamRowProps {
  gameId: string;
  param: GameTuningParam;
  value: GameTuningScalar;
  savedValue: GameTuningScalar;
  animatedFrom?: GameTuningScalar;
  flashing?: boolean;
}

export function TuningParamRow({
  gameId,
  param,
  value,
  savedValue,
  animatedFrom,
  flashing = false,
}: TuningParamRowProps) {
  const { t } = useI18n();
  const rowRef = useRef<HTMLDivElement>(null);
  const pointerInitiatedRef = useRef(false);
  const baseValue = animatedFrom !== undefined ? animatedFrom : savedValue;
  const changed = !valuesEqual(baseValue, value);
  const diffLabel = useMemo(() => {
    if (!changed) return '';
    if (animatedFrom !== undefined) {
      return `${formatTuningValue(param, baseValue)}→${formatTuningValue(param, value)}`;
    }
    if (param.type === 'number' && typeof value === 'number' && typeof baseValue === 'number') {
      const delta = value - baseValue;
      const sign = delta > 0 ? '+' : '';
      const formatted = formatTuningValue(param, Math.abs(delta));
      return `${sign}${delta < 0 ? '-' : ''}${formatted}`;
    }
    return `${formatTuningValue(param, baseValue)}→${formatTuningValue(param, value)}`;
  }, [animatedFrom, baseValue, changed, param, value]);

  if (param.type === 'boolean') {
    const enabled = Boolean(value);
    return (
      <div className="om-sa-tune-row" data-flash={flashing || undefined}>
        <div className="om-sa-tune-row-head">
          <span className="om-sa-tune-param-label" title={param.id}>
            <span>{param.label}</span>
            <span className="om-sa-tune-param-key">{param.id}</span>
          </span>
          <div className="om-sa-tune-param-right">
            {changed && <span className="om-sa-tune-diff">{diffLabel}</span>}
            <Button
              variant="plain"
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label={param.label}
              className="om-sa-tune-switch"
              data-checked={enabled || undefined}
              onClick={() => {
                void gameTuningActions.commitDraftValue(gameId, param.id, !enabled);
              }}
            >
              <span>{enabled ? t('On') : t('Off')}</span>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const numericValue = typeof value === 'number' ? value : param.value;
  const step = deriveTuningStep(param);

  return (
    <div
      ref={rowRef}
      className="om-sa-tune-row"
      data-flash={flashing || undefined}
      onPointerDown={() => { pointerInitiatedRef.current = true; }}
      onKeyDown={() => { pointerInitiatedRef.current = false; }}
    >
      <div className="om-sa-tune-row-head">
        <span className="om-sa-tune-param-label" title={param.id}>
          <span>{param.label}</span>
          <span className="om-sa-tune-param-key">{param.id}</span>
        </span>
        <div className="om-sa-tune-param-right">
          {changed && <span className="om-sa-tune-diff">{diffLabel}</span>}
          <span className="om-sa-tune-value">{formatTuningValue(param, numericValue)}</span>
        </div>
      </div>
      <Slider
        label={param.label}
        min={param.min}
        max={param.max}
        step={step}
        value={numericValue}
        onPreview={next => gameTuningActions.previewValue(gameId, param.id, next)}
        onCommit={next => {
          void gameTuningActions.commitDraftValue(gameId, param.id, next);
          if (
            pointerInitiatedRef.current
            && typeof document !== 'undefined'
            && document.activeElement instanceof HTMLElement
            && rowRef.current?.contains(document.activeElement)
          ) {
            document.activeElement.blur();
          }
          pointerInitiatedRef.current = false;
        }}
        className="om-sa-tune-slider"
      />
    </div>
  );
}

export interface InlineTuningCardProps {
  card: SuperAgentTuningCard;
  isLatest: boolean;
  onOpenArtifactId?: (artifactId: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}

export function InlineTuningCard({
  card,
  isLatest,
  onOpenArtifactId,
  onNotify,
}: InlineTuningCardProps) {
  const { t } = useI18n();
  const session = useGameTuningSession(card.gameId);
  const [manualExpanded, setManualExpanded] = useState(false);

  useEffect(() => {
    if (isLatest) {
      void gameTuningActions.syncFromAgentCard(card, { isLatest: true });
    } else if (manualExpanded && !session?.state) {
      void gameTuningActions.load(card.gameId, { force: false, pushToIframe: false });
    }
  }, [card, isLatest, manualExpanded, session?.state]);

  const state = session?.state;
  const expanded = isLatest || manualExpanded;

  const focusedParams = useMemo(() => {
    if (!state?.available) return [];
    const byId = new Map(state.values.map(item => [item.id, item]));
    const requested = card.focusIds
      .map(id => byId.get(id))
      .filter((item): item is GameTuningParam => Boolean(item));
    if (requested.length > 0) return requested;
    return state.values.slice(0, 4);
  }, [card.focusIds, state]);

  const summaryText = useMemo(() => {
    if (focusedParams.length > 0 && state?.available) {
      return focusedParams
        .slice(0, 3)
        .map(param => {
          const val = isLatest
            ? (state.liveValues[param.id] ?? param.value)
            : (card.targetValues?.[param.id] ?? state.liveValues[param.id] ?? param.value);
          return `${param.label} ${formatTuningValue(param, val)}`;
        })
        .join(' · ');
    }
    if (card.targetValues) {
      return Object.entries(card.targetValues)
        .slice(0, 3)
        .map(([k, v]) => `${k} ${String(v)}`)
        .join(' · ');
    }
    return card.note || t('Live feel tuning applied');
  }, [card.note, card.targetValues, focusedParams, isLatest, state, t]);

  if (!expanded) {
    return (
      <div className="om-sa-tune-collapsed" data-tuning-card-collapsed="true">
        <div className="om-sa-tune-collapsed-left">
          <span className="om-sa-tune-check" aria-hidden="true">
            <RiCheckLine size={11} />
          </span>
          <span className="om-sa-tune-collapsed-text">
            <strong>{card.action === 'commit' ? t('Saved feel tuning') : t('Applied live tuning')}</strong>
            {summaryText ? ` · ${summaryText}` : ''}
          </span>
        </div>
        <Button
          variant="plain"
          type="button"
          className="om-sa-tune-link-btn"
          onClick={() => setManualExpanded(true)}
        >
          {t('Expand')}
        </Button>
      </div>
    );
  }

  const totalCount = state?.values.length ?? focusedParams.length;
  const presets = state?.presets?.length ? state.presets : (card.presets ?? []);
  const dirtyCount = state?.dirtyCount ?? 0;
  const readOnly = Boolean(state?.readOnly);

  const handleOpenAllDrawer = () => {
    onOpenArtifactId?.(card.artifactId);
    gameTuningActions.setDrawerOpen(card.gameId, true);
  };

  const handleSave = async () => {
    const result = await gameTuningActions.commit(card.gameId);
    if (result.ok) {
      onNotify?.(t('Saved tuning.json without reloading the game'), 'info');
    } else if (result.error) {
      onNotify?.(result.error, 'error');
    }
  };

  const handleReset = async () => {
    const result = await gameTuningActions.reset(card.gameId);
    if (result.ok) {
      onNotify?.(t('Restored saved tuning parameters'), 'info');
    } else if (result.error) {
      onNotify?.(result.error, 'error');
    }
  };

  return (
    <section
      className="om-sa-tune-card"
      aria-label={t('Live game tuning')}
      data-tuning-card-active={isLatest ? 'true' : 'false'}
    >
      <div className="om-sa-tune-card-head">
        <div className="om-sa-tune-card-title">
          <RiSparklingLine size={13} className="om-sa-tune-spark" />
          <span>{t('Live tuning')}</span>
          {totalCount > 0 && (
            <span className="om-sa-tune-count-pill">
              {focusedParams.length}/{totalCount}
            </span>
          )}
        </div>
        <div className="om-sa-tune-head-right">
          {presets.length > 0 && (
            <div className="om-sa-tune-presets" role="group" aria-label={t('Feel presets')}>
              {presets.slice(0, 4).map(preset => (
                <Button
                  key={preset.id}
                  variant="plain"
                  type="button"
                  className="om-sa-tune-preset-btn"
                  data-active={state?.activePreset === preset.id || undefined}
                  onClick={() => {
                    const workId = sanitizeV2EntityId(card.gameId);
                    trackV2ElementClicked({
                      page: 'chat',
                      area: 'game_remix',
                      element: 'filter',
                      ...(workId ? { work_id: workId } : {}),
                      option_value: sanitizeSnakeEnum(preset.id) ?? 'preset',
                    }, { studio: 'game' });
                    gameTuningActions.applyPreset(card.gameId, preset.id, presets);
                  }}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          )}
          {!isLatest && (
            <Button
              variant="plain"
              type="button"
              className="om-sa-tune-link-btn"
              onClick={() => setManualExpanded(false)}
            >
              {t('Collapse')}
            </Button>
          )}
        </div>
      </div>

      {card.note && <p className="om-sa-tune-note">{card.note}</p>}

      {state?.available ? (
        <div className="om-sa-tune-list">
          {focusedParams.map(param => (
            <TuningParamRow
              key={param.id}
              gameId={card.gameId}
              param={param}
              value={state.liveValues[param.id] ?? param.value}
              savedValue={state.savedValues[param.id] ?? param.value}
              animatedFrom={session?.animatedFrom[param.id] ?? (isLatest && dirtyCount > 0 ? card.previousValues?.[param.id] : undefined)}
              flashing={Boolean(session?.flashIds.has(param.id))}
            />
          ))}
        </div>
      ) : (
        <p className="om-sa-tune-empty">
          {session?.loading ? t('Loading tuning parameters…') : (state?.error || t('No tuning.json parameters found for this game.'))}
        </p>
      )}

      <div className="om-sa-tune-card-foot">
        <div className="om-sa-tune-foot-left">
          {totalCount > focusedParams.length && (
            <Button
              variant="plain"
              type="button"
              className="om-sa-tune-link-btn"
              onClick={() => {
                const workId = sanitizeV2EntityId(card.gameId);
                trackV2ElementClicked({
                  page: 'chat',
                  area: 'game_remix',
                  element: 'remix_panel',
                  ...(workId ? { work_id: workId } : {}),
                }, { studio: 'game' });
                handleOpenAllDrawer();
              }}
            >
              <RiEqualizerLine size={12} />
              <span>{t('All {count} params', { count: totalCount })}</span>
            </Button>
          )}
          {readOnly && <span className="om-sa-tune-readonly-tag">{t('Template preview')}</span>}
        </div>
        <div className="om-sa-tune-foot-right">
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
          {!readOnly && (
            <Button
              variant="plain"
              type="button"
              className="om-sa-tune-btn-primary"
              disabled={dirtyCount === 0 || Boolean(session?.saving)}
              onClick={() => void handleSave()}
            >
              <span>{dirtyCount > 0 ? t('Save ({count})', { count: dirtyCount }) : t('Saved')}</span>
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
