import { useI18n } from '../i18n';
import { Icon } from './Icon';
import styles from './CloudEntryLink.module.css';

// Keep the destination fixed. Do not route through account/attribution URL
// preparation, the in-app reference browser, or a current-tab fallback.
// Electron's existing setWindowOpenHandler sends HTTPS to shell.openExternal
// and denies the child window; a standalone browser opens a separate tab.
export function CloudEntryLink({ surface }: { surface: 'home' | 'settings' }) {
  const { t } = useI18n();
  const label = t('entry.useInCloud');
  return (
    <a
      className={`${styles.link} ${surface === 'home' ? styles.home : styles.settings}`}
      href="https://apps.open-design.ai/"
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${label} (${t('designBrowser.openExternal')})`}
      data-testid={`${surface}-cloud-entry`}
    >
      <Icon name="external-link" size={18} />
      <span className={styles.label}>{label}</span>
    </a>
  );
}
