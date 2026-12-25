import { useT } from '../i18n';
import type { AppTheme } from '../types';
import { ThemePicker } from './ThemePicker';

export interface AppearanceSectionProps {
  theme: AppTheme;
  onThemeChange: (theme: AppTheme) => void;
}

export function AppearanceSection({ theme, onThemeChange }: AppearanceSectionProps) {
  const t = useT();
  return (
    <section className="settings-section settings-section-card">
      <div className="section-head">
        <div>
          <h3>{t('settings.themeTitle')}</h3>
          <p className="hint">{t('settings.themeHint')}</p>
        </div>
      </div>
      <ThemePicker value={theme} onChange={onThemeChange} />
    </section>
  );
}
