import { useEffect, useId, useState } from 'react';
import { useI18n } from '../../i18n';
import { fetchVelaLoginStatus, type VelaUser } from '../../providers/daemon';
import type { DesignCommentRecord, DesignVersionRecord } from '../../providers/design-cloud-client';
import { isAmrSessionAuthenticated } from '../amrLoginPolling';
import styles from './CloudVersionList.module.css';

interface Props {
  history?: DesignVersionRecord[];
  versionId?: string;
  disabled: boolean;
  memberId?: string;
  authors?: Pick<DesignCommentRecord, 'authorMemberId' | 'authorDisplayName'>[];
  onSelect: (row: DesignVersionRecord) => void;
}

function readable(name: string | null | undefined, row: DesignVersionRecord) {
  const value = typeof name === 'string' ? name.trim() : undefined;
  return value !== row.created_by_member_id && value !== row.created_by_app_user_id ? value : undefined;
}

export function CloudVersionList({ history, versionId, disabled, memberId, authors, onSelect }: Props) {
  const { locale, t } = useI18n();
  const id = useId();
  const [user, setUser] = useState<Pick<VelaUser, 'id' | 'name'> | null>(null);
  const needsProfile = !!memberId && history?.some(row => !readable(row.created_by_display_name, row));
  useEffect(() => {
    if (!needsProfile) return;
    let active = true;
    void fetchVelaLoginStatus().then(status => {
      if (active && isAmrSessionAuthenticated(status) && status?.user) {
        setUser({ id: status.user.id, name: status.user.name });
      }
    });
    return () => { active = false; };
  }, [needsProfile]);

  if (!history) return <>{t('fileViewer.versions.loading')}</>;
  if (!history.length) return <>{t('fileViewer.versions.empty')}</>;

  const zh = locale.startsWith('zh');
  const tw = locale === 'zh-TW';
  const sources: Record<DesignVersionRecord['source'], string> = {
    manual: tw ? '程式碼儲存' : zh ? '代码保存' : 'Code save',
    visual: tw ? '視覺化編輯' : zh ? '可视化编辑' : 'Visual edit',
    restore: zh ? '版本回退' : t('fileViewer.versions.sourceRestore'),
    agent: t('fileViewer.versions.sourceAi'),
    init: zh ? '初始版本' : 'Initial',
    fork: tw ? '複製' : zh ? '复制' : 'Copy',
    import: t('pluginsHome.facet.import'),
  };
  // Browser OIDC has no member-management credential. Reuse signed authors from this project.
  const names = new Map<string, string>();
  for (const { authorMemberId, authorDisplayName } of authors ?? []) {
    if (authorDisplayName?.trim() && authorDisplayName !== authorMemberId) {
      names.set(authorMemberId, authorDisplayName);
    }
  }
  const compact = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const full = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium', hourCycle: 'h23' });
  return <div className={styles.list}>
    {history.map(row => {
      const member = row.created_by_member_id;
      const accountMatches = user?.id && user.id === row.created_by_app_user_id;
      const self = (member && member === memberId) || accountMatches;
      const name = readable(row.created_by_display_name, row)
        || (accountMatches && readable(user.name, row)) || readable(names.get(member), row)
        || (self ? t('chat.you') : t('comment.authorRole.member') + (member ? ' · ' + member.slice(-4) : ''));
      const label = row.label || row.summary;
      const title = t('fileViewer.versions.versionLabel', { version: row.shelf_revision });
      const date = Date.parse(row.created_at);
      const description = id + row.version_id;
      return <button key={row.version_id} type="button" disabled={disabled}
        aria-current={versionId === row.version_id} aria-label={label ? title + ' ' + label : title}
        aria-describedby={description} onClick={() => onSelect(row)}>
        <span className={styles.heading}>
          <strong>{title}</strong>
          {label && <span className={styles.truncate} title={label}>{label}</span>}
        </span>
        <span id={description} className={styles.meta}>
          {row.source && <span className={styles.badge}>{sources[row.source]}</span>}
          <span className={styles.truncate} dir="auto" title={name}>{name}</span>
          {Number.isFinite(date) && <time dateTime={row.created_at} title={full.format(date)}>
            {compact.format(date)}
          </time>}
        </span>
      </button>;
    })}
  </div>;
}
