import { useEffect, useId, useState } from 'react';
import { RiCheckLine } from 'open-design-ui/icons';
import type { DesignCloudProjectController } from '../../providers/design-cloud-controller';
import { useCloudToolbar } from './CloudToolbarButton';
import { useI18n } from '../../i18n';
import type { DesignCommentRecord, DesignVersionRecord } from '../../providers/design-cloud-client';
import styles from './CloudVersionList.module.css';

export interface CloudVersionListProps {
  controller: Pick<DesignCloudProjectController, 'listVersions'>;
  headRevision: string;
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

// The versions endpoint returns descending Shelf revisions. Filter only the menu so
// specific version IDs still resolve to the original snapshots for reads and restores.
function visibleVersions(history: DesignVersionRecord[], versionId?: string) {
  const seen = new Set<string>();
  return history.filter(row => {
    if (row.source !== 'agent' || !row.request_id) return true;
    const match = /^pilot-turn:([a-f0-9]{64}):(.+)$/.exec(row.request_id);
    if (!match || match[2] !== row.version_id) return true;
    const turn = match[1]!;
    if (seen.has(turn)) return row.version_id === versionId;
    seen.add(turn);
    return true;
  });
}

export function CloudVersionList({
  controller, headRevision, versionId, disabled, memberId, authors, onSelect,
}: CloudVersionListProps) {
  const { locale, t } = useI18n();
  const id = useId();
  const MenuItem = useCloudToolbar()?.MenuItem;
  const [history, setHistory] = useState<DesignVersionRecord[] | null>();

  useEffect(() => {
    const abort = new AbortController();
    setHistory(undefined);
    void controller.listVersions({ signal: abort.signal }).then(
      rows => { if (!abort.signal.aborted) setHistory(rows); },
      () => { if (!abort.signal.aborted) setHistory(null); },
    );
    return () => abort.abort();
  }, [controller, headRevision]);

  if (!MenuItem) return null;
  if (!history?.length) {
    const message = history === undefined ? t('fileViewer.versions.loading')
      : history === null ? t('fileViewer.versions.loadFailed') : t('fileViewer.versions.empty');
    return <div className={styles.status} role="status">{message}</div>;
  }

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

  const names = new Map<string, string>();
  for (const { authorMemberId, authorDisplayName } of authors ?? []) {
    if (authorDisplayName?.trim() && authorDisplayName !== authorMemberId) {
      names.set(authorMemberId, authorDisplayName);
    }
  }
  const compact = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const full = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'medium',
    hourCycle: 'h23',
  });

  return (
    <>
      {visibleVersions(history, versionId).map(row => {
        const member = row.created_by_member_id;
        const self = Boolean(member && member === memberId);
        const name =
          readable(row.created_by_display_name, row) ||
          readable(names.get(member), row) ||
          (self ? t('chat.you') : t('comment.authorRole.member') + (member ? ' · ' + member.slice(-4) : ''));
        const title = t('fileViewer.versions.versionLabel', { version: row.shelf_revision });
        const duplicate = 'v' + row.shelf_revision;
        const label = [row.label, row.summary].map(value => value?.trim()).find(value =>
          value && value !== title && value !== row.source && value.toLowerCase() !== duplicate.toLowerCase(),
        );
        const date = Date.parse(row.created_at);
        const description = id + row.version_id;
        const timestamp = Number.isFinite(date) ? description + '-time' : undefined;
        const selected = versionId === row.version_id;
        return (
          <MenuItem
            key={row.version_id}
            className={styles.item}
            disabled={disabled}
            aria-current={selected}
            aria-label={label ? title + ' ' + label : title}
            aria-describedby={timestamp ? description + ' ' + timestamp : description}
            onClick={() => onSelect(row)}
          >
            <span className={styles.heading}>
              <strong>{title}</strong>
              {selected && <RiCheckLine aria-hidden="true" size={14} />}
              {label && <span className={styles.truncate} dir="auto">{label}</span>}
              {timestamp && (
                <time id={timestamp} dateTime={row.created_at} aria-label={full.format(date)}>{compact.format(date)}</time>
              )}
            </span>
            <span id={description} className={styles.meta}>
              {row.source && <span>{sources[row.source]}</span>}
              <span className={styles.truncate} dir="auto">{name}</span>
            </span>
          </MenuItem>
        );
      })}
    </>
  );
}
