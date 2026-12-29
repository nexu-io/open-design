import { Button } from 'open-design-ui/button';
import {
  describeExternalMcpOrigin,
  externalMcpActionLabel,
  type SuperAgentExternalHandoff,
} from '../../../shared/external-mcp-origin';
import type { GameCard } from '../../../shared/game-contract';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { localizedGameDescription, localizedGameTitle } from '../motion/game/gameSuperAgent';
import { ExternalMcpBadge } from './ExternalMcpBadge';
import { RiGamepadLine, RiInformationLine, RiLoader4Line, RiSparklingLine } from 'open-design-ui/icons';

const GAME_STATUS_LABELS: Record<GameCard['status'], string> = {
  draft: 'Draft',
  building: 'Building',
  ready: 'Ready',
  published: 'Published',
  failed: 'Needs attention',
};

function formatRelativeTime(isoOrMs: string | number | undefined, locale: string): string | null {
  if (!isoOrMs) return null;
  const ts = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  const diffSec = Math.round((ts - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  if (typeof Intl !== 'undefined' && typeof Intl.RelativeTimeFormat === 'function') {
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    if (abs < 60) return rtf.format(0, 'minute');
    if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
    if (abs < 86_400) return rtf.format(Math.round(diffSec / 3600), 'hour');
    return rtf.format(Math.round(diffSec / 86_400), 'day');
  }
  return new Date(ts).toLocaleDateString(locale);
}

export function ExternalMcpHandoffPanel({
  game,
  viewerOpen,
  takingOver,
  onTakeOver,
  onOpenPreview,
}: {
  game: GameCard;
  viewerOpen: boolean;
  takingOver: boolean;
  onTakeOver: (game: GameCard) => void;
  onOpenPreview: () => void;
}) {
  const { t, locale } = useI18n();
  const title = localizedGameTitle(game, locale);
  const description = localizedGameDescription(game, locale)?.trim();
  const originInfo = describeExternalMcpOrigin(game.mcpOrigin);
  const actionKey = externalMcpActionLabel(game.mcpOrigin?.lastAction);
  const updatedLabel = formatRelativeTime(game.mcpOrigin?.lastUpdatedAt ?? game.updatedAt, locale);
  const showDescription = Boolean(description && description !== title);
  const originHeading = game.mcpOrigin
    ? t('Created via {client} MCP', { client: originInfo.label })
    : t('External workspace game');

  return (
    <div className="om-sa-external-handoff" role="region" aria-label={originHeading}>
      <div className="om-sa-external-handoff-card">
        <div className="om-sa-external-handoff-top">
          <div className="om-sa-external-handoff-source">
            <ExternalMcpBadge origin={game.mcpOrigin} size="md" title={originInfo.label} />
            <div className="om-sa-external-handoff-heading">
              <span className="om-sa-external-handoff-kicker">{originHeading}</span>
              <h2 className="om-sa-external-handoff-title">{title}</h2>
            </div>
          </div>
          <span className="om-sa-external-status-chip" data-status={game.status}>
            {game.status === 'building' && (
              <span className="om-sa-external-status-spin" aria-hidden="true">
                <RiLoader4Line size={12} />
              </span>
            )}
            <span>{t(GAME_STATUS_LABELS[game.status])}</span>
          </span>
        </div>

        <dl className="om-sa-external-handoff-facts">
          <div className="om-sa-external-handoff-fact">
            <dt>{t('Layout')}</dt>
            <dd>{t(game.orientation === 'portrait' ? 'Portrait 9:16' : 'Landscape')}</dd>
          </div>
          {actionKey && (
            <div className="om-sa-external-handoff-fact">
              <dt>{t('Latest step')}</dt>
              <dd>{t(actionKey)}</dd>
            </div>
          )}
          {updatedLabel && (
            <div className="om-sa-external-handoff-fact">
              <dt>{t('Updated')}</dt>
              <dd>{updatedLabel}</dd>
            </div>
          )}
        </dl>

        {showDescription && (
          <p className="om-sa-external-handoff-desc">{description}</p>
        )}

        <p className="om-sa-external-handoff-note">
          <RiInformationLine size={14} />
          <span>
            {t('Original chat history stays in the external client. Taking over starts a local Super Agent thread here—avoid editing from both sides at once.')}
          </span>
        </p>

        <div className="om-sa-external-handoff-actions">
          <Button size="sm"
            variant="primary"
            type="button"
            className="om-sa-external-handoff-primary"
            disabled={takingOver}
            onClick={() => onTakeOver(game)}
          >
            {takingOver ? <RiLoader4Line size={15} /> : <RiSparklingLine size={15} />}
            <span>{t(takingOver ? 'Starting local thread…' : 'Take over in OpenDesign')}</span>
          </Button>
          {!viewerOpen && (
            <Button
              variant="plain"
              type="button"
              className="om-sa-external-handoff-secondary"
              onClick={onOpenPreview}
            >
              <RiGamepadLine size={15} />
              <span>{t('Open preview')}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

const HANDOFF_SUGGESTIONS = [
  { icon: 'equalizer-line', label: 'Polish gameplay feel and pacing' },
  { icon: 'brush-line', label: 'Upgrade visuals and UI details' },
  { icon: 'shield-check-line', label: 'Check and fix current issues' },
] as const;

export function ExternalHandoffReadyPanel({
  handoff,
  onPickPrompt,
}: {
  handoff: SuperAgentExternalHandoff;
  onPickPrompt: (prompt: string) => void;
}) {
  const { t } = useI18n();
  const originInfo = describeExternalMcpOrigin(handoff.origin);
  const originLabel = handoff.origin
    ? t('Taken over from {client}', { client: originInfo.label })
    : t('Taken over from external workspace');

  return (
    <div className="om-sa-handoff-ready" role="region" aria-label={originLabel}>
      <div className="om-sa-handoff-ready-card">
        <div className="om-sa-handoff-ready-head">
          <ExternalMcpBadge origin={handoff.origin} size="sm" title={originInfo.label} />
          <span className="om-sa-handoff-ready-kicker">{originLabel}</span>
        </div>
        <p className="om-sa-handoff-ready-body">
          {t('Describe what you want to change in “{title}” below. Super Agent will inspect the existing files and edit in place.', { title: handoff.title })}
        </p>
        <div className="om-sa-handoff-ready-chips">
          {HANDOFF_SUGGESTIONS.map(item => (
            <Button
              key={item.label}
              variant="plain"
              type="button"
              className="om-sa-handoff-chip"
              onClick={() => onPickPrompt(t(item.label))}
            >
              <RemixIcon name={item.icon} size={13} />
              <span>{t(item.label)}</span>
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
