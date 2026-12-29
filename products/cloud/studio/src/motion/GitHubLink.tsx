import { Tooltip } from "../components/ui/Tooltip";
import { useState, type Ref } from 'react';
import { GitHubMark } from '../../../packages/design-system/react/GitHubMark';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { useI18n } from '../i18n/I18n';
import { OPENDESIGN_GITHUB_REPOSITORY, peekRepositoryStars, readRepositoryStars, STARS_REFRESH_MS } from './githubRepository';
import styles from './GitHubLink.module.css';

export function GitHubLink({ className = '', linkRef, onClick, showMilestone = false }: {
  className?: string;
  showMilestone?: boolean;
  linkRef?: Ref<HTMLAnchorElement>;
  onClick?: () => void;
} = {}) {
  const { t, formatNumber } = useI18n();
  const [stars, setStars] = useState<number | null>(peekRepositoryStars);
  useVisibilityPolling(
    async (signal) => {
      const value = await readRepositoryStars();
      if (!signal.aborted && value !== null) setStars(value);
    },
    { intervalMs: STARS_REFRESH_MS },
  );
  const count = stars === null ? null
    : showMilestone && stars >= 1000 ? `${Math.floor(stars / 1000)}K+`
    : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(stars);
  const repositoryLabel = t('OpenDesign on GitHub');
  const label = stars === null ? repositoryLabel : `${repositoryLabel}, ${t('{count} GitHub stars', { count: formatNumber(stars) })}`;
  return (
    <Tooltip label={t('Star us on GitHub')} side="bottom" appearance={showMilestone ? 'odui' : 'studio'}>
      <a className={`${styles.link} motion-github-link ${className}`}
        href={OPENDESIGN_GITHUB_REPOSITORY} target="_blank" rel="noopener noreferrer"
        ref={linkRef} onClick={onClick} aria-label={label}>
        <GitHubMark />
        {count !== null && <span className={styles.count} data-milestone={showMilestone || undefined} aria-hidden="true">{count}</span>}
      </a>
    </Tooltip>
  );
}
