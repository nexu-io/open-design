import React from 'react';
import { useI18n } from '@/store/useI18n';

export interface SafeZoneOverlayProps {
  /** Rendered media width / height ratio (values < 0.85 use vertical short-drama safe zones). */
  aspectNumeric: number;
}

export const SafeZoneOverlay: React.FC<SafeZoneOverlayProps> = ({ aspectNumeric }) => {
  const { editorGuardrails } = useI18n();
  const isPortrait = Number.isFinite(aspectNumeric) && aspectNumeric > 0 && aspectNumeric < 0.85;

  if (isPortrait) {
    return (
      <div
        className="otv-safe-zone-overlay is-portrait"
        data-testid="safe-zone-overlay"
        data-orientation="portrait"
        aria-hidden="true"
      >
        <div className="otv-safe-zone-band otv-safe-zone-top">
          <span className="otv-safe-zone-label">{editorGuardrails.safeZoneTitle}</span>
        </div>
        <div className="otv-safe-zone-rail" />
        <div className="otv-safe-zone-band otv-safe-zone-bottom">
          <span className="otv-safe-zone-label">{editorGuardrails.safeZoneSubtitle}</span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="otv-safe-zone-overlay is-landscape"
      data-testid="safe-zone-overlay"
      data-orientation="landscape"
      aria-hidden="true"
    >
      <div className="otv-safe-zone-frame">
        <span className="otv-safe-zone-label">{editorGuardrails.safeZoneAction}</span>
      </div>
    </div>
  );
};
