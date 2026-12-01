// "Browse catalog" view of the Add MCP server picker.
//
// Lists entries from the online MCP registry the daemon proxies
// (`GET /api/mcp/catalog`). Everything shown here is third-party data and
// is rendered as plain text. Picking an entry never saves anything: it
// hands the chosen install option back to McpClientSection, which turns it
// into a prefilled draft row the user still has to review and save.

import { useEffect, useRef, useState } from 'react';
import { Button } from '@open-design/components';
import { useT } from '../i18n';
import { fetchMcpCatalog } from '../state/mcp';
import type {
  McpCatalogEntry,
  McpCatalogField,
  McpCatalogInstallOption,
  McpCatalogResponse,
} from '../state/mcp';
import { Icon } from './Icon';
import styles from './McpCatalogBrowser.module.css';

const PAGE_SIZE = 30;
const SEARCH_DEBOUNCE_MS = 300;

type Meta = Pick<McpCatalogResponse, 'source' | 'fetchedAt' | 'stale' | 'unavailable'>;

interface Props {
  onInstall: (entry: McpCatalogEntry, option: McpCatalogInstallOption) => void;
  // Called when the daemon answers 404 (catalog turned off by the admin).
  onDisabled: () => void;
}

export function McpCatalogBrowser({ onInstall, onDisabled }: Props) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [entries, setEntries] = useState<McpCatalogEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [selected, setSelected] = useState<McpCatalogEntry | null>(null);
  const moreAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const ctrl = new AbortController();
    // A new search drops any "Load more" still in flight; reset its flag
    // here too, since the aborted request will not clear it.
    moreAbort.current?.abort();
    setLoadingMore(false);
    setMoreFailed(false);
    setLoading(true);
    setFailed(false);
    void (async () => {
      try {
        const result = await fetchMcpCatalog({ search: debounced, limit: PAGE_SIZE }, ctrl.signal);
        if (ctrl.signal.aborted) return;
        if (!result.ok) {
          if (result.disabled) onDisabled();
          setEntries([]);
          setNextCursor(null);
          setMeta(null);
          setFailed(true);
        } else {
          setEntries(result.data.servers);
          setNextCursor(result.data.nextCursor);
          setMeta(result.data);
        }
        setLoading(false);
      } catch {
        // Aborted by a newer search.
      }
    })();
    return () => ctrl.abort();
  }, [debounced, onDisabled]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const ctrl = new AbortController();
    moreAbort.current = ctrl;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const result = await fetchMcpCatalog(
        { search: debounced, cursor: nextCursor, limit: PAGE_SIZE },
        ctrl.signal,
      );
      // The registry can go away between pages. Treat that as a failed
      // "Load more" and keep what is already on screen and the cursor, so
      // the user can still pick an entry or try again.
      if (!result.ok || result.data.unavailable) {
        if (!ctrl.signal.aborted) setMoreFailed(true);
      } else {
        setEntries((curr) => {
          const known = new Set(curr.map((e) => e.name));
          return [...curr, ...result.data.servers.filter((e) => !known.has(e.name))];
        });
        setNextCursor(result.data.nextCursor);
        setMeta(result.data);
      }
    } catch {
      // Aborted by a newer search.
    } finally {
      if (!ctrl.signal.aborted) setLoadingMore(false);
    }
  };

  if (selected) {
    return (
      <CatalogDetail
        entry={selected}
        official={meta?.source.official ?? false}
        onBack={() => setSelected(null)}
        onInstall={(option) => onInstall(selected, option)}
      />
    );
  }

  const unavailable = failed || meta?.unavailable === true;

  return (
    <div className={styles.browser}>
      <p className={styles.hint}>
        {meta && !meta.source.official
          ? t('mcp.catalogSourceCustom', { url: meta.source.url })
          : t('mcp.catalogSourceOfficial')}{' '}
        {t('mcp.catalogPrefillHint')}
      </p>
      <input
        type="search"
        className={styles.search}
        placeholder={t('mcp.catalogSearchPlaceholder')}
        aria-label={t('mcp.catalogSearchPlaceholder')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        spellCheck={false}
        autoFocus
      />
      {meta?.stale && meta.fetchedAt ? (
        <div className={styles.notice} role="status">
          {t('mcp.catalogStale', { time: new Date(meta.fetchedAt).toLocaleString() })}
        </div>
      ) : null}
      <div className={styles.results} aria-busy={loading}>
        {loading ? (
          <div className={styles.empty}>{t('mcp.catalogLoading')}</div>
        ) : unavailable ? (
          <div className={styles.notice} role="status">{t('mcp.catalogUnavailable')}</div>
        ) : entries.length === 0 ? (
          <div className={styles.empty}>
            {debounced ? t('mcp.catalogNoMatch', { query: debounced }) : t('mcp.catalogEmpty')}
          </div>
        ) : (
          <ul className={styles.list}>
            {entries.map((entry) => (
              <li key={entry.name}>
                <button
                  type="button"
                  className={styles.card}
                  onClick={() => setSelected(entry)}
                >
                  <span className={styles.cardHead}>
                    <strong className={styles.title}>{entry.title}</strong>
                    <EntryBadges entry={entry} />
                  </span>
                  <span className={styles.name}>{entry.name}</span>
                  {entry.description ? (
                    <span className={styles.description}>{entry.description}</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        )}
        {moreFailed ? (
          <div className={styles.notice} role="status">{t('mcp.catalogLoadMoreFailed')}</div>
        ) : null}
        {!loading && !unavailable && nextCursor ? (
          <Button
            variant="ghost"
            size="sm"
            className={styles.more}
            onClick={() => void loadMore()}
            disabled={loadingMore}
          >
            {loadingMore ? t('mcp.catalogLoading') : t('mcp.catalogLoadMore')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function EntryBadges({ entry }: { entry: McpCatalogEntry }) {
  const t = useT();
  const first = entry.install[0];
  return (
    <span className={styles.badges}>
      {entry.status === 'deprecated' ? (
        <span className={`${styles.badge} ${styles.badgeWarn}`}>{t('mcp.catalogBadgeDeprecated')}</span>
      ) : null}
      {first?.kind === 'remote' ? (
        <span className={styles.badge}>{t('mcp.catalogBadgeRemote')}</span>
      ) : (
        <span className={`${styles.badge} ${styles.badgeLocal}`}>{t('mcp.catalogBadgeLocal')}</span>
      )}
    </span>
  );
}

function CatalogDetail({
  entry,
  official,
  onBack,
  onInstall,
}: {
  entry: McpCatalogEntry;
  official: boolean;
  onBack: () => void;
  onInstall: (option: McpCatalogInstallOption) => void;
}) {
  const t = useT();
  return (
    <div className={styles.detail}>
      <Button variant="ghost" size="sm" className={styles.back} onClick={onBack}>
        <Icon name="arrow-left" size={14} />
        <span>{t('mcp.catalogBack')}</span>
      </Button>
      <div className={styles.cardHead}>
        <strong className={styles.detailTitle}>{entry.title}</strong>
        <EntryBadges entry={entry} />
      </div>
      <div className={styles.name}>
        {entry.name}
        {entry.version ? ` · ${t('mcp.catalogVersion', { version: entry.version })}` : ''}
      </div>
      {entry.description ? <p className={styles.detailDescription}>{entry.description}</p> : null}
      <div className={styles.links}>
        {entry.repositoryUrl ? (
          <a href={entry.repositoryUrl} target="_blank" rel="noreferrer noopener">
            <Icon name="external-link" size={14} />
            <span>{t('mcp.catalogRepository')}</span>
          </a>
        ) : null}
        {entry.websiteUrl ? (
          <a href={entry.websiteUrl} target="_blank" rel="noreferrer noopener">
            <Icon name="external-link" size={14} />
            <span>{t('mcp.catalogWebsite')}</span>
          </a>
        ) : null}
      </div>
      <div className={styles.warning} role="note">
        {t('mcp.catalogThirdParty')}
        {entry.status === 'deprecated' ? ` ${t('mcp.catalogDeprecatedNotice')}` : ''}
      </div>
      <div className={styles.options}>
        {entry.install.map((option, idx) => (
          <InstallOption
            key={`${option.kind}-${idx}`}
            option={option}
            primary={idx === 0}
            onInstall={() => onInstall(option)}
          />
        ))}
      </div>
      {official ? <p className={styles.attribution}>{t('mcp.catalogSourceOfficial')}</p> : null}
    </div>
  );
}

function InstallOption({
  option,
  primary,
  onInstall,
}: {
  option: McpCatalogInstallOption;
  primary: boolean;
  onInstall: () => void;
}) {
  const t = useT();
  const fields: McpCatalogField[] =
    option.kind === 'remote' ? option.headerFields ?? [] : option.envFields ?? [];
  const target =
    option.kind === 'remote'
      ? option.url ?? ''
      : [option.command, ...(option.args ?? [])].filter(Boolean).join(' ');
  return (
    <div className={styles.option}>
      <div className={styles.optionHead}>
        <span className={styles.badge}>
          {option.kind === 'remote'
            ? option.transport === 'sse'
              ? 'SSE'
              : 'streamable HTTP'
            : 'stdio'}
        </span>
        <code className={styles.target}>{target}</code>
      </div>
      {option.kind === 'package' ? (
        <div className={styles.localNotice}>
          {t('mcp.catalogLocalProcess', { command: option.command ?? '' })}
        </div>
      ) : null}
      <div className={styles.fieldsLabel}>
        {option.kind === 'remote' ? t('mcp.catalogHeaders') : t('mcp.catalogEnv')}
      </div>
      {fields.length === 0 ? (
        <div className={styles.fieldsNone}>{t('mcp.catalogNoCredentials')}</div>
      ) : (
        <ul className={styles.fields}>
          {fields.map((f) => (
            <li key={f.key}>
              <code>{f.key}</code>
              {f.required ? <span className={styles.tag}>{t('mcp.catalogRequired')}</span> : null}
              {f.secret ? <span className={styles.tag}>{t('mcp.catalogSecret')}</span> : null}
              {f.description ? <span className={styles.fieldDescription}>{f.description}</span> : null}
            </li>
          ))}
        </ul>
      )}
      <Button
        variant={primary ? 'primary' : 'default'}
        size="sm"
        className={styles.install}
        onClick={onInstall}
      >
        {t('mcp.catalogInstall')}
      </Button>
    </div>
  );
}
