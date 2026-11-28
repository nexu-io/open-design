import { useRef } from 'react';

import { useT } from '../i18n';
import { APP_THEMES } from '../state/theme-registry';
import type { AppTheme } from '../types';
import styles from './ThemePicker.module.css';

export interface ThemePickerProps {
  value: AppTheme;
  onChange: (theme: AppTheme) => void;
}

export function ThemePicker({ value, onChange }: ThemePickerProps) {
  const t = useT();
  const cardRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectAt = (index: number) => {
    const theme = APP_THEMES[index];
    if (!theme) return;
    onChange(theme.id);
    cardRefs.current[index]?.focus();
  };

  return (
    <div
      className={styles.grid}
      role="radiogroup"
      aria-label={t('settings.themeTitle')}
    >
      {APP_THEMES.map((theme, index) => {
        const selected = theme.id === value;
        return (
          <button
            key={theme.id}
            ref={(node) => {
              cardRefs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            data-testid={`settings-theme-${theme.id}`}
            tabIndex={selected ? 0 : -1}
            className={`${styles.card}${selected ? ` ${styles.selected}` : ''}`}
            onClick={() => onChange(theme.id)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault();
                selectAt((index + 1) % APP_THEMES.length);
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault();
                selectAt((index - 1 + APP_THEMES.length) % APP_THEMES.length);
              } else if (event.key === 'Home') {
                event.preventDefault();
                selectAt(0);
              } else if (event.key === 'End') {
                event.preventDefault();
                selectAt(APP_THEMES.length - 1);
              }
            }}
          >
            <span
              aria-hidden="true"
              className={styles.preview}
              style={{
                background: theme.preview.bg,
                borderColor: theme.preview.border,
              }}
            >
              <span
                className={styles.previewPane}
                style={{
                  background: theme.preview.panel,
                  borderColor: theme.preview.border,
                }}
              >
                <span
                  className={styles.previewHeading}
                  style={{ background: theme.preview.ink }}
                />
                <span
                  className={styles.previewLine}
                  style={{ background: theme.preview.ink }}
                />
                <span
                  className={styles.previewLineShort}
                  style={{ background: theme.preview.ink }}
                />
                <span className={styles.previewFooter}>
                  <span
                    className={styles.previewSwatch}
                    style={{ background: theme.accent }}
                  />
                  <span
                    className={styles.previewDot}
                    style={{ background: theme.preview.ink }}
                  />
                </span>
              </span>
            </span>
            <span className={styles.label}>{t(theme.labelKey)}</span>
          </button>
        );
      })}
    </div>
  );
}
