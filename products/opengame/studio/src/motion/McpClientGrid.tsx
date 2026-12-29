import clientCopy from './mcpClientDescriptions.json';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { McpClientAvatar } from './McpClientAvatar';
import type { McpClient, mcpClients } from './mcpClients';
import './McpClientGrid.css';

const CLIENT_DESCRIPTIONS: Record<McpClient, { badge: string; cloudBadge?: string; summary: string; cloudSummary?: string }> = clientCopy;

export function McpClientGrid({ supportedClients, isHttpTransport, onSelect }: {
  supportedClients: ReadonlyArray<typeof mcpClients[number]>;
  isHttpTransport: boolean;
  onSelect: (id: McpClient, trigger: HTMLElement) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="om-plugins-mcp-grid">
      {supportedClients.map(client => {
        const meta = CLIENT_DESCRIPTIONS[client.id];
        const badge = isHttpTransport && meta.cloudBadge ? meta.cloudBadge : meta.badge;
        const summary = isHttpTransport && meta.cloudSummary ? meta.cloudSummary : meta.summary;
        return (
          <Button
            key={client.id}
            variant="plain"
            type="button"
            className="om-card om-plugins-mcp-card"
            data-interactive
            data-client-id={client.id}
            onClick={event => onSelect(client.id, event.currentTarget)}
          >
            <McpClientAvatar client={client} />
            <div className="om-plugins-mcp-card-body">
              <div className="om-plugins-mcp-card-title">
                <strong>{t(client.name)}</strong>
                <span className="om-badge">{badge}</span>
              </div>
              <p className="om-plugins-mcp-card-desc" title={t(summary)}>{t(summary)}</p>
            </div>
            <span className="om-plugins-mcp-card-cta">
              {t('Connect')}
            </span>
          </Button>
        );
      })}
    </div>
  );
}
