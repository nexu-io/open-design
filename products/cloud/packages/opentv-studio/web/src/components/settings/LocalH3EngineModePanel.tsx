import RiFlashlightLine from 'open-design-ui/icons/flashlight-line';
import { Badge } from 'open-design-ui/badge';
import { Button } from 'open-design-ui/button';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import type { LocalH3DoctorReport } from '@shared/types';
import type { LocalH3EngineModeCopy } from '../../i18n/local-h3';

interface LocalH3EngineModePanelProps {
  report: LocalH3DoctorReport;
  engineCopy: LocalH3EngineModeCopy;
  isNcnnDefault: boolean;
  isNcnnSelected: boolean;
  ncnnRoughMode: 0 | 2;
  onSelectMode: (mode: 'standard' | 'h3-ncnn') => void;
  onSelectRoughMode: (mode: 0 | 2) => void;
}

export function LocalH3EngineModePanel({
  report,
  engineCopy,
  isNcnnDefault,
  isNcnnSelected,
  ncnnRoughMode,
  onSelectMode,
  onSelectRoughMode,
}: LocalH3EngineModePanelProps) {
  return (
    <div className="otv-h3-reqs" data-testid="local-h3-engine-mode">
      <div className="otv-h3-reqs-header">
        <span className="otv-h3-reqs-title">
          <RiFlashlightLine size={13} aria-hidden="true" className="otv-accent-text" />
          <span>{engineCopy.sectionTitle}</span>
        </span>
        <Tabs
          variant="text"
          size="mini"
          value={isNcnnSelected ? 'h3-ncnn' : 'standard'}
          onValueChange={(value) => onSelectMode(value as 'standard' | 'h3-ncnn')}
        >
          <TabsList className="otv-h3-reqs-tabs" aria-label={engineCopy.sectionTitle}>
            <TabsTrigger
              value="standard"
              data-testid="local-h3-mode-standard"
              className="otv-h3-reqs-tab"
            >
              {!isNcnnDefault && report.canRunLocally && <span className="otv-h3-reqs-dot" aria-hidden="true" />}
              <span>
                {report.hardware.platform === 'darwin'
                  ? engineCopy.standardTabMac
                  : engineCopy.standardTabOther}
              </span>
            </TabsTrigger>
            <TabsTrigger
              value="h3-ncnn"
              data-testid="local-h3-mode-h3-ncnn"
              className="otv-h3-reqs-tab"
            >
              {isNcnnDefault && <span className="otv-h3-reqs-dot" aria-hidden="true" />}
              <span>{engineCopy.ncnnTab}</span>
              <Badge variant="info" size="sm">
                {engineCopy.ncnnTag}
              </Badge>
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <div
        className="otv-muted"
        data-testid="local-h3-engine-summary"
        style={{ fontSize: 'var(--od-text-xs)', lineHeight: 1.55 }}
      >
        {isNcnnSelected
          ? engineCopy.ncnnSummary
          : report.hardware.platform === 'darwin'
            ? engineCopy.standardSummaryMac
            : engineCopy.standardSummaryOther}
      </div>

      {isNcnnSelected && (
        <div className="otv-form-row" style={{ gap: 'var(--od-space-8)', flexWrap: 'wrap' }}>
          <span className="otv-subtle" style={{ fontSize: 'var(--od-text-xs)' }}>
            {engineCopy.speedLabel}
          </span>
          <div className="otv-h3-reqs-tabs" role="radiogroup" aria-label={engineCopy.speedLabel}>
            <Button
              type="button"
              variant="plain"
              role="radio"
              aria-checked={ncnnRoughMode === 2}
              data-testid="local-h3-ncnn-speed-fast"
              data-active={ncnnRoughMode === 2 ? 'true' : undefined}
              className="otv-h3-reqs-tab"
              onClick={() => onSelectRoughMode(2)}
            >
              <span>{engineCopy.speedFast}</span>
            </Button>
            <Button
              type="button"
              variant="plain"
              role="radio"
              aria-checked={ncnnRoughMode === 0}
              data-testid="local-h3-ncnn-speed-quality"
              data-active={ncnnRoughMode === 0 ? 'true' : undefined}
              className="otv-h3-reqs-tab"
              onClick={() => onSelectRoughMode(0)}
            >
              <span>{engineCopy.speedQuality}</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
