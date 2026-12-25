import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@open-design/components';
import type {
  SkillCatalogEntry,
  SkillCatalogListResponse,
  SkillCatalogPreview,
  SkillSummary,
  WorkspaceCollabContext,
} from '@open-design/contracts';
import { useT } from '../i18n';
import { Icon } from './Icon';
import {
  fetchSkillCatalogPreview,
  fetchSkillCatalogs,
  installSkillFromCatalog,
} from '../providers/registry';
import styles from './SkillCatalogBrowser.module.css';

// "Browse catalog" tab of the Skills screen. Lists the entries of the skill
// catalogs the instance owner configured (`skillCatalogs` setting or the
// OD_SKILL_CATALOGS env var) and lets the user preview one at its pinned
// commit before installing it. There is deliberately no way to add a catalog
// from here: sources are an administrator decision, and the daemon only
// installs what a configured catalog lists.
//
// Catalog text is untrusted. The daemon sanitizes it, and this view only ever
// renders it as text; SKILL.md is shown as its raw source, not as HTML.

interface Props {
  installedIds: ReadonlySet<string>;
  /** Built-in skill ids; a user install with the same name takes their place. */
  builtInIds: ReadonlySet<string>;
  workspaceContext: WorkspaceCollabContext | null;
  disabled?: boolean;
  onInstalled: (skill: SkillSummary) => Promise<void> | void;
}

interface CatalogRow {
  catalogId: string;
  catalogName: string;
  entry: SkillCatalogEntry;
}

type PreviewState =
  | { status: 'loading' }
  | { status: 'ready'; preview: SkillCatalogPreview }
  | { status: 'error'; message: string };

function rowKey(row: Pick<CatalogRow, 'catalogId'> & { entry: Pick<SkillCatalogEntry, 'id'> }): string {
  return `${row.catalogId}/${row.entry.id}`;
}

export function formatCatalogSize(bytes: number, t: ReturnType<typeof useT>): string {
  if (bytes < 1024) return t('settings.skillsCatalogSizeBytes', { n: bytes });
  if (bytes < 1024 * 1024) return t('settings.skillsCatalogSizeKb', { n: (bytes / 1024).toFixed(1) });
  return t('settings.skillsCatalogSizeMb', { n: (bytes / (1024 * 1024)).toFixed(1) });
}

function entryMatches(entry: SkillCatalogEntry, q: string): boolean {
  if (!q) return true;
  return [entry.name, entry.description, entry.author ?? '', entry.tags.join(' '), `${entry.owner}/${entry.repo}`]
    .join('\n')
    .toLowerCase()
    .includes(q);
}

export function SkillCatalogBrowser({ installedIds, builtInIds, workspaceContext, disabled = false, onInstalled }: Props) {
  const t = useT();
  const [listing, setListing] = useState<SkillCatalogListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, PreviewState>>({});
  const [installingKey, setInstallingKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async (refresh: boolean) => {
    const request = ++requestRef.current;
    setLoading(true);
    // A refresh may move entries to other commits; drop every preview so the
    // next expansion shows what would actually be installed. Collapse the open
    // row too: previews are only fetched on expand, so leaving it open would
    // show a loading state that never resolves.
    if (refresh) {
      setPreviews({});
      setExpandedKey(null);
    }
    const result = await fetchSkillCatalogs({ refresh });
    if (request !== requestRef.current) return;
    setLoading(false);
    if ('error' in result) {
      setLoadError(result.error.message);
      return;
    }
    setLoadError(null);
    setListing(result);
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const rows = useMemo<CatalogRow[]>(() => {
    const q = search.trim().toLowerCase();
    return (listing?.catalogs ?? []).flatMap((catalog) =>
      catalog.entries
        .filter((entry) => entryMatches(entry, q))
        .map((entry) => ({ catalogId: catalog.id, catalogName: catalog.name, entry })),
    );
  }, [listing, search]);

  const toggle = useCallback(
    (row: CatalogRow) => {
      const key = rowKey(row);
      setNotice(null);
      if (expandedKey === key) {
        setExpandedKey(null);
        return;
      }
      setExpandedKey(key);
      const existing = previews[key];
      if (existing && existing.status !== 'error') return;
      setPreviews((cur) => ({ ...cur, [key]: { status: 'loading' } }));
      void fetchSkillCatalogPreview(row.catalogId, row.entry.id).then((result) => {
        setPreviews((cur) => ({
          ...cur,
          [key]: 'error' in result
            ? { status: 'error', message: result.error.message }
            : { status: 'ready', preview: result.preview },
        }));
      });
    },
    [expandedKey, previews],
  );

  const install = useCallback(
    async (row: CatalogRow, previewedSource: string) => {
      const key = rowKey(row);
      if (installingKey || disabled) return;
      setInstallingKey(key);
      setNotice(null);
      try {
        // Send the exact source the user just reviewed (repo, folder and
        // commit); the daemon refuses with 409 if the catalog moved the entry.
        const result = await installSkillFromCatalog(
          { catalogId: row.catalogId, entryId: row.entry.id, source: previewedSource },
          workspaceContext,
        );
        if ('error' in result) {
          setNotice({ tone: 'error', text: result.error.message });
          if (result.error.status === 409) {
            // The catalog moved this entry (or the skill appeared meanwhile):
            // invalidate the stale preview, collapse the row so the next click
            // fetches a fresh one, and re-read the listing.
            setPreviews((cur) => ({
              ...cur,
              [key]: { status: 'error', message: result.error.message },
            }));
            setExpandedKey((cur) => (cur === key ? null : cur));
            void load(false);
          }
          return;
        }
        await onInstalled(result.skill);
        setNotice({
          tone: 'success',
          text: t('settings.skillsCatalogInstallSuccess', { name: result.skill.name || row.entry.name }),
        });
      } finally {
        setInstallingKey(null);
      }
    },
    [disabled, installingKey, load, onInstalled, t, workspaceContext],
  );

  const configured = listing && listing.origin !== 'none' && listing.catalogs.length > 0;

  return (
    <div className={styles.root} data-testid="skills-catalog">
      <div className="skills-toolbar-top">
        <input
          type="search"
          className="library-search"
          placeholder={t('settings.librarySearch')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          disabled={!configured}
          data-testid="skills-catalog-search"
        />
        <Button
          onClick={() => void load(true)}
          disabled={loading || !configured}
          data-testid="skills-catalog-refresh"
        >
          <Icon name={loading ? 'spinner' : 'refresh'} size={14} />
          <span>{t('settings.skillsCatalogRefresh')}</span>
        </Button>
      </div>

      {loadError ? (
        <p className={styles.noticeError} role="alert">{loadError}</p>
      ) : null}

      {loading && !listing ? (
        <p className="library-empty">{t('settings.libraryLoading')}</p>
      ) : !configured ? (
        <div className="empty-card" data-testid="skills-catalog-empty">
          <strong>{t('settings.skillsCatalogEmptyTitle')}</strong>
          <p className={styles.muted}>{t('settings.skillsCatalogEmptyHint')}</p>
        </div>
      ) : (
        <>
          <div className={styles.sources}>
            <p className={styles.muted}>
              {listing.origin === 'env'
                ? t('settings.skillsCatalogManagedByEnv')
                : t('settings.skillsCatalogManagedByConfig')}
            </p>
            <ul className={styles.sourceList}>
              {listing.catalogs.map((catalog) => (
                <li key={catalog.id} className={styles.sourceItem} title={catalog.url}>
                  <span className={styles.sourceName}>{catalog.name}</span>
                  <span className={styles.muted}>{catalog.entries.length}</span>
                  {catalog.stale ? (
                    <span className={styles.badgeWarn}>{t('settings.skillsCatalogStale')}</span>
                  ) : null}
                  {catalog.error && !catalog.stale ? (
                    <span className={styles.badgeError}>
                      {t('settings.skillsCatalogLoadFailed', { error: catalog.error })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {listing.invalidSources.length > 0 ? (
              <p className={styles.muted}>
                {t('settings.skillsCatalogIgnored', { sources: listing.invalidSources.join(', ') })}
              </p>
            ) : null}
          </div>

          {notice ? (
            <p
              className={notice.tone === 'success' ? styles.noticeSuccess : styles.noticeError}
              role={notice.tone === 'error' ? 'alert' : 'status'}
              data-testid="skills-catalog-notice"
            >
              {notice.text}
            </p>
          ) : null}

          {rows.length === 0 ? (
            <div className="empty-card">
              <strong>{t('settings.libraryNoResults')}</strong>
            </div>
          ) : (
            <div className="skills-rows" data-testid="skills-catalog-list">
              {rows.map((row) => {
                const key = rowKey(row);
                const expanded = expandedKey === key;
                const installed = installedIds.has(row.entry.name);
                return (
                  <div
                    key={key}
                    className={`skills-row${expanded ? ' skills-row-expanded' : ''}`}
                    data-testid={`skills-catalog-row-${row.entry.id}`}
                  >
                    <div className="skills-row-head">
                      <button
                        type="button"
                        className="skills-row-summary-btn"
                        onClick={() => toggle(row)}
                        aria-expanded={expanded}
                      >
                        <span className="skills-row-icon" aria-hidden>
                          <Icon name="download" size={14} />
                        </span>
                        <span className="skills-row-summary">
                          <span className="skills-row-summary-line">
                            <span className="skills-row-summary-name">{row.entry.name}</span>
                            {row.entry.license ? (
                              <span className="skills-row-summary-mode">{row.entry.license}</span>
                            ) : null}
                            {installed ? (
                              <span className="skills-row-summary-source">
                                {t('settings.skillsCatalogInstalled')}
                              </span>
                            ) : null}
                            <span className={styles.meta}>
                              {[row.entry.author, `${row.entry.owner}/${row.entry.repo}`, row.catalogName]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </span>
                          {row.entry.description ? (
                            <span className="skills-row-summary-desc">{row.entry.description}</span>
                          ) : null}
                        </span>
                        <span className="skills-row-chevron" aria-hidden>
                          <Icon name="chevron-down" size={14} />
                        </span>
                      </button>
                    </div>
                    {expanded ? (
                      <CatalogEntryDetail
                        state={previews[key]}
                        installed={installed}
                        shadowsBuiltIn={!installed && builtInIds.has(row.entry.name)}
                        installing={installingKey === key}
                        disabled={disabled || installingKey !== null}
                        onInstall={(source) => void install(row, source)}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

interface DetailProps {
  state: PreviewState | undefined;
  installed: boolean;
  shadowsBuiltIn: boolean;
  installing: boolean;
  disabled: boolean;
  onInstall: (previewedSource: string) => void;
}

function CatalogEntryDetail({ state, installed, shadowsBuiltIn, installing, disabled, onInstall }: DetailProps) {
  const t = useT();
  if (!state || state.status === 'loading') {
    return (
      <div className="skills-row-detail">
        <p className="library-empty">{t('settings.skillsCatalogPreviewLoading')}</p>
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="skills-row-detail">
        <p className={styles.noticeError} role="alert">{state.message}</p>
      </div>
    );
  }
  const { preview } = state;
  // Provenance comes from the entry the preview was built from, not from the
  // listing row: the catalog may have moved since the list was loaded, and the
  // install button sends this entry's source.
  const previewed = preview.entry;
  const nameMismatch = preview.skillName !== previewed.name;
  return (
    <div className="skills-row-detail" data-testid="skills-catalog-preview">
      <dl className={styles.facts}>
        <dt>{t('settings.skillsCatalogSource')}</dt>
        <dd>
          <a href={previewed.url} target="_blank" rel="noopener noreferrer" className={styles.code}>
            {previewed.owner}/{previewed.repo}{previewed.path ? `/${previewed.path}` : ''}@{previewed.commit.slice(0, 12)}
          </a>
        </dd>
        <dt>{t('settings.skillsCatalogLicense')}</dt>
        <dd>
          {preview.licenses.length > 0 ? (
            <ul className={styles.plainList}>
              {preview.licenses.map((license) => (
                <li key={license.file}>
                  <span className={styles.code}>{license.file}</span>
                  {license.spdx ? ` · ${license.spdx}` : ''}
                  {' · '}
                  {license.scope === 'folder'
                    ? t('settings.skillsCatalogLicenseFolder')
                    : t('settings.skillsCatalogLicenseRepo')}
                </li>
              ))}
            </ul>
          ) : (
            <span className={styles.warnText}>{t('settings.skillsCatalogLicenseNone')}</span>
          )}
          {preview.frontmatterLicense ? (
            <div className={styles.muted}>
              {t('settings.skillsCatalogFrontmatterLicense', { license: preview.frontmatterLicense })}
            </div>
          ) : null}
          {previewed.license ? (
            <div className={styles.muted}>
              {t('settings.skillsCatalogLicenseDeclared', { license: previewed.license })}
            </div>
          ) : null}
        </dd>
      </dl>

      {preview.scripts.length > 0 ? (
        <div className={styles.scriptsWarning} role="note" data-testid="skills-catalog-scripts">
          <Icon name="alert-triangle" size={14} />
          <span>{t('settings.skillsCatalogScriptsWarning', { count: preview.scripts.length })}</span>
        </div>
      ) : (
        <p className={styles.muted}>{t('settings.skillsCatalogNoScripts')}</p>
      )}

      <div className="skills-row-section">
        <h5>
          {t('settings.skillsCatalogFilesCount', {
            count: preview.files.length,
            size: formatCatalogSize(preview.totalBytes, t),
          })}
        </h5>
        <ul className={styles.fileList}>
          {preview.files.map((file) => (
            <li key={file.path} className={file.executable ? styles.fileExecutable : undefined}>
              <Icon name={file.executable ? 'terminal' : 'file'} size={13} />
              <span className={styles.code}>{file.path}</span>
              <span className={styles.muted}>{formatCatalogSize(file.size, t)}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="skills-row-section">
        <h5>SKILL.md</h5>
        <pre className="library-preview-body">
          {preview.skillMarkdown}
          {preview.skillMarkdownTruncated ? '\n…' : ''}
        </pre>
      </div>

      {nameMismatch ? (
        <p className={styles.noticeError} role="alert">
          {t('settings.skillsCatalogNameMismatch', { name: preview.skillName, expected: previewed.name })}
        </p>
      ) : null}

      {shadowsBuiltIn && !nameMismatch ? (
        <p className={styles.muted} data-testid="skills-catalog-shadows-builtin">
          {t('settings.skillsCatalogShadowsBuiltIn', { name: previewed.name })}
        </p>
      ) : null}

      <div className={styles.actions}>
        <Button
          variant="primary"
          onClick={() => onInstall(previewed.source)}
          disabled={installed || nameMismatch || disabled}
          data-testid="skills-catalog-install"
        >
          {installed
            ? t('settings.skillsCatalogInstalled')
            : installing
              ? t('settings.skillsCatalogInstalling')
              : t('settings.skillsCatalogInstall')}
        </Button>
      </div>
    </div>
  );
}
