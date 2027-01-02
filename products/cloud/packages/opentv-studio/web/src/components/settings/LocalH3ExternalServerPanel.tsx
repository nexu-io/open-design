import { useState } from 'react';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiArrowUpSLine from 'open-design-ui/icons/arrow-up-s-line';
import RiPlugLine from 'open-design-ui/icons/plug-line';
import RiServerLine from 'open-design-ui/icons/server-line';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import type { LocalH3ExternalServerCopy } from '../../i18n/local-h3';

export type ExternalHttpEngine = 'tela' | 'sglang' | 'comfyui';

interface LocalH3ExternalServerPanelProps {
  copy: LocalH3ExternalServerCopy;
  initialUrl?: string;
  connecting: boolean;
  onConnect: (input: { baseUrl: string; engine: ExternalHttpEngine; apiKey?: string }) => Promise<boolean>;
}

const PRESETS: Array<{
  engine: ExternalHttpEngine;
  url: string;
  key: 'presetTela' | 'presetSglang' | 'presetComfy';
}> = [
  { engine: 'tela', url: 'http://127.0.0.1:8765', key: 'presetTela' },
  { engine: 'sglang', url: 'http://127.0.0.1:30000', key: 'presetSglang' },
  { engine: 'comfyui', url: 'http://127.0.0.1:8188', key: 'presetComfy' },
];

export function LocalH3ExternalServerPanel({
  copy,
  initialUrl,
  connecting,
  onConnect,
}: LocalH3ExternalServerPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [url, setUrl] = useState(initialUrl || 'http://127.0.0.1:8765');
  const [engine, setEngine] = useState<ExternalHttpEngine>('tela');
  const [apiKey, setApiKey] = useState('');

  const handlePreset = (nextEngine: ExternalHttpEngine, nextUrl: string) => {
    setEngine(nextEngine);
    setUrl(nextUrl);
  };

  const handleSubmit = async () => {
    const trimmed = url.trim();
    if (!trimmed) return;
    const ok = await onConnect({
      baseUrl: trimmed,
      engine,
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
    });
    if (ok) {
      setApiKey('');
    }
  };

  return (
    <div className="otv-h3-reqs" data-testid="local-h3-external-server">
      <div className="otv-h3-reqs-header">
        <span className="otv-h3-reqs-title">
          <RiServerLine size={13} aria-hidden="true" className="otv-accent-text" />
          <span>{copy.title}</span>
          <span
            className="otv-badge"
            style={{ fontSize: 'var(--od-text-xs)', padding: '0 var(--od-space-5)' }}
          >
            {copy.badge}
          </span>
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="local-h3-external-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span>{expanded ? copy.collapseLabel : copy.expandLabel}</span>
          {expanded ? (
            <RiArrowUpSLine size={12} aria-hidden="true" />
          ) : (
            <RiArrowDownSLine size={12} aria-hidden="true" />
          )}
        </Button>
      </div>

      {expanded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-8)' }}>
          <div className="otv-muted" style={{ fontSize: 'var(--od-text-xs)', lineHeight: 1.5 }}>
            {copy.description}
          </div>

          <Tabs
            variant="text"
            size="mini"
            value={engine}
            onValueChange={(value) => {
              const preset = PRESETS.find((item) => item.engine === value);
              if (preset) handlePreset(preset.engine, preset.url);
            }}
          >
            <TabsList className="otv-h3-reqs-tabs" aria-label={copy.badge}>
              {PRESETS.map((preset) => (
                <TabsTrigger
                  key={preset.engine}
                  value={preset.engine}
                  data-testid={`local-h3-external-preset-${preset.engine}`}
                  className="otv-h3-reqs-tab"
                  onClick={() => handlePreset(preset.engine, preset.url)}
                >
                  <span>{copy[preset.key]}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          <div className="otv-form-row" style={{ gap: 'var(--od-space-8)', flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label style={{ flex: '2 1 220px', display: 'flex', flexDirection: 'column', gap: 'var(--od-space-4)' }}>
              <span className="otv-subtle" style={{ fontSize: 'var(--od-text-xs)' }}>
                {copy.urlLabel}
              </span>
              <Input
                type="url"
                value={url}
                disabled={connecting}
                placeholder={copy.urlPlaceholder}
                data-testid="local-h3-external-url"
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
            <label style={{ flex: '1 1 160px', display: 'flex', flexDirection: 'column', gap: 'var(--od-space-4)' }}>
              <span className="otv-subtle" style={{ fontSize: 'var(--od-text-xs)' }}>
                {copy.apiKeyLabel}
              </span>
              <Input
                type="password"
                value={apiKey}
                disabled={connecting}
                placeholder={copy.apiKeyPlaceholder}
                data-testid="local-h3-external-apikey"
                onChange={(e) => setApiKey(e.target.value)}
              />
            </label>
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={connecting || !url.trim()}
              icon={<RiPlugLine size={13} aria-hidden="true" />}
              data-testid="local-h3-external-connect-btn"
              onClick={() => void handleSubmit()}
            >
              <span>{connecting ? copy.connectingCta : copy.connectCta}</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
