import { designTrashWarning } from './assetDesignTrash';
import type { ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import type { LibraryAsset } from '../../../shared/asset-library';
import { resumableJob, type GenerationJob } from '../../../shared/gateway';
import { Menu, MenuItem } from '../components/ui/Menu';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { AssetGenerationCard } from './AssetCreationVisuals';
import { GenerationWaitUpsellBar } from './monetization/GenerationWaitUpsellBar';
import { SettingsDialog } from './settingsPrimitives';
import type { useAssetBrowser } from './AssetBrowser';
import { summarizeBulkRemovalSelection, type useAssetsLibraryActions } from './useAssetsLibraryActions';
import { RiArrowDownSLine, RiArrowGoBackLine, RiArrowLeftLine, RiCheckboxCircleLine, RiCloseLine, RiDeleteBinLine, RiDownload2Line, RiGroupLine, RiLink, RiSearchLine, RiSparklingLine, RiUpload2Line, RiUserAddLine } from 'open-design-ui/icons';

type LibraryActions = ReturnType<typeof useAssetsLibraryActions>;

export function pickDetailActivityJob({
  selected,
  versionId,
  jobs,
  directJobId,
  sessionJobIds,
}: {
  selected: LibraryAsset | null | undefined;
  versionId: string;
  jobs: GenerationJob[];
  directJobId: string | undefined;
  sessionJobIds: string[];
}): GenerationJob | undefined {
  if (!selected) return undefined;
  const sessionSet = new Set(sessionJobIds);
  const targetsSelected = (job: GenerationJob) => (
    job.library?.assetId === selected.id
    || Boolean(job.libraryAssets?.some(output => output.assetId === selected.id))
  );
  const isAlreadyViewingResult = (job: GenerationJob) => (
    job.state === 'completed'
    && Boolean(job.libraryAssets?.some(output => output.assetId === selected.id && output.versionId === versionId))
  );
  const directJob = directJobId ? jobs.find(job => job.id === directJobId) : undefined;
  if (directJob && targetsSelected(directJob) && !isAlreadyViewingResult(directJob)) return directJob;
  const candidates = jobs.filter(job => {
    if (!targetsSelected(job) || isAlreadyViewingResult(job)) return false;
    if (job.state === 'queued' || job.state === 'running' || job.savePending || resumableJob(job)) return true;
    return sessionSet.has(job.id);
  }).sort((a, b) => {
    const aWorking = a.state === 'queued' || a.state === 'running';
    const bWorking = b.state === 'queued' || b.state === 'running';
    if (aWorking !== bWorking) return aWorking ? -1 : 1;
    return b.createdAt - a.createdAt;
  });
  return candidates[0];
}

export function AssetsDetailActivityPanel({
  job,
  jobs,
  studioId,
  pageName,
  onCancel,
  onView,
  onRetrySave,
  onResume,
  onRetryJob,
}: {
  job: GenerationJob;
  jobs: GenerationJob[];
  studioId?: string;
  pageName: 'creative_studio' | 'assets';
  onCancel: (job: GenerationJob) => void;
  onView: (job: GenerationJob) => void;
  onRetrySave: (job: GenerationJob) => Promise<void>;
  onResume: (job: GenerationJob) => Promise<void>;
  onRetryJob: (job: GenerationJob) => Promise<void>;
}) {
  return (
    <div className="om-asset-current-job">
      <AssetGenerationCard
        job={job}
        pageName={pageName}
        studioId={studioId ?? 'assets'}
        onCancel={onCancel}
        onView={onView}
        onRetrySave={onRetrySave}
        onResume={onResume}
        onRetryJob={onRetryJob}
      />
      <GenerationWaitUpsellBar jobs={jobs} job={job} pageName={pageName} studioId={studioId ?? 'assets'} />
    </div>
  );
}

export function AssetsLibraryHeader({
  kind,
  isTeamWorkspace,
  activeWorkspaceName,
  signedOutLibrary,
  localGuestEntry,
  hostedGuest,
  workspaceReadOnly,
  uploading,
  designView,
  motionView,
  gamesView,
  tvView = false,
  browser,
  taskControls,
  onOpenTrash,
  onGuestUpload,
  onUploadLocal,
  onOpenImportUrl,
}: {
  kind: string;
  isTeamWorkspace: boolean;
  activeWorkspaceName?: string;
  signedOutLibrary: boolean;
  localGuestEntry: boolean;
  hostedGuest: boolean;
  workspaceReadOnly: boolean;
  uploading: boolean;
  designView: boolean;
  motionView: boolean;
  gamesView: boolean;
  tvView?: boolean;
  browser: ReturnType<typeof useAssetBrowser>;
  taskControls?: ReactNode;
  onOpenTrash: () => void;
  onGuestUpload: () => void;
  onUploadLocal: () => void;
  onOpenImportUrl: () => void;
}) {
  const { t } = useI18n();
  const searchAriaLabel = designView
    ? t('Search design projects')
    : motionView
      ? t('Search Motion projects')
      : gamesView
        ? t('Search games')
        : tvView
          ? t('Search Short Drama projects')
          : t('Search library assets');
  const searchPlaceholder = designView || motionView || gamesView || tvView
    ? searchAriaLabel
    : t('Search by name, prompt, or model…');

  return (
    <header className="om-assets-heading">
      <div className="om-assets-heading-title">
        <div className="om-assets-heading-title-row">
          <h1 className="om-title">{t(kind === 'trash' ? 'Trash' : 'Workspace assets')}</h1>
          {isTeamWorkspace && activeWorkspaceName && (
            <span className="om-asset-workspace-pill">
              <RiGroupLine size={13} />
              {activeWorkspaceName}
            </span>
          )}
        </div>
        <p className="om-muted">{t('One library for every creation.')}</p>
      </div>
      <div className="om-asset-actions">
        {!signedOutLibrary && !localGuestEntry && (
          <Input
            size="default"
            type="search"
            className="om-asset-search om-asset-header-search"
            prefix={<RiSearchLine size={16} className="text-text-muted" />}
            aria-label={searchAriaLabel}
            placeholder={searchPlaceholder}
            value={browser.query}
            onChange={event => browser.setQuery(event.currentTarget.value)}
            onBlur={event => browser.setQuery(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                if (designView || motionView || gamesView || tvView) browser.setQuery(event.currentTarget.value);
                else browser.submitQuery(event.currentTarget.value);
              }
            }}
            maxLength={200}
          />
        )}
        {localGuestEntry && (
          <Tooltip label={t('Trash')}>
            <Button size="xs"
              variant="ghost"
              aria-label={t('Trash')}
              icon={<RiDeleteBinLine size={16} />}
              onClick={onOpenTrash}
            />
          </Tooltip>
        )}
        {taskControls}
        {!workspaceReadOnly && (hostedGuest ? (
          <Button size="sm" variant="ghost" className="om-button h-auto" disabled={uploading} onClick={onGuestUpload}>
            <RiUpload2Line size={16} />
            {t(uploading ? 'Uploading…' : 'Upload')}
          </Button>
        ) : (
          <Menu
            align="end"
            aria-label={t('Upload')}
            trigger={
              <Button size="sm" variant="ghost" className="om-button h-auto" disabled={uploading}>
                <RiUpload2Line size={16} />
                {t(uploading ? 'Uploading…' : 'Upload')}
                <RiArrowDownSLine size={14} />
              </Button>
            }
          >
            <MenuItem onClick={onUploadLocal}>
              <span className="om-menu-label">
                <RiUpload2Line size={14} />
                {t('Upload local files')}
              </span>
            </MenuItem>
            <MenuItem onClick={onOpenImportUrl}>
              <span className="om-menu-label">
                <RiLink size={14} />
                {t('Import from URL')}
              </span>
            </MenuItem>
          </Menu>
        ))}
      </div>
    </header>
  );
}

export function AssetsInviteBanner({
  onInvite,
  onDismiss,
}: {
  onInvite: () => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const inviteLabel = t('Invite teammates', undefined, 'publish popover');
  return (
    <div className="om-asset-invite-pill" role="region" aria-label={inviteLabel}>
      <span className="om-asset-invite-pill-copy">
        <RiGroupLine size={14} />
        {t('Invite teammates for free to review designs & brainstorm')}
      </span>
      <Tooltip label={inviteLabel} side="top">
        <Button
          size="xs"
          variant="plain"
          type="button"
          className="om-asset-invite-pill-action"
          aria-label={inviteLabel}
          onClick={onInvite}
        >
          <RiUserAddLine size={13} />
          <span>{t('Invite')}</span>
        </Button>
      </Tooltip>
      <Button
        size="sm"
        variant="plain"
        className="om-asset-invite-pill-close"
        aria-label={t('Close')}
        onClick={onDismiss}
><RiCloseLine size={14} /></Button>
    </div>
  );
}

export function AssetsBulkActionBar({
  kind,
  workspaceReadOnly,
  visibleAssets,
  selectableIds,
  totalTrashCount,
  actions,
  onExitTrash,
}: {
  kind: string;
  workspaceReadOnly: boolean;
  visibleAssets: LibraryAsset[];
  selectableIds?: string[];
  totalTrashCount?: number;
  actions: LibraryActions;
  onExitTrash: () => void;
}) {
  const { t } = useI18n();
  const { bulkSelecting, bulkSelectedIds, bulkActionBusy } = actions;
  const removableIds = actions.removableSelectedIds ?? bulkSelectedIds;
  const downloadableCount = actions.downloadableSelectedAssets?.length ?? 0;
  const creatableCount = actions.creatableSelectedCount ?? downloadableCount;
  const allSelectableIds = selectableIds ?? visibleAssets.map(item => item.id);
  const removalSummary = summarizeBulkRemovalSelection(removableIds);
  const effectiveTrashCount = totalTrashCount ?? visibleAssets.length;
  const showBar = (!workspaceReadOnly && bulkSelecting && allSelectableIds.length > 0) || kind === 'trash';
  if (!showBar) return null;

  const bulkRemoveLabel = removalSummary.permanentCount === 0
    ? t('Move to trash ({count})', { count: removableIds.length })
    : removalSummary.trashCount === 0
      ? t('Delete permanently ({count})', { count: removableIds.length })
      : t('Remove ({count})', { count: removableIds.length });

  return (
    <div
      className="om-asset-trash-bulkbar"
      role="region"
      aria-label={kind === 'trash' ? t('Trash bulk actions') : t('Bulk actions')}
    >
      <div className="om-asset-trash-bulkbar-group">
        {kind === 'trash' && (
          <Button size="sm" variant="ghost" className="om-button h-auto" onClick={onExitTrash}>
            <RiArrowLeftLine size={15} />
            {t('Back to assets')}
          </Button>
        )}
        {!workspaceReadOnly && allSelectableIds.length > 0 && (!bulkSelecting ? (
          <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => actions.setBulkSelecting(true)}>
            <RiCheckboxCircleLine size={15} />
            {t('Select')}
          </Button>
        ) : (
          <>
            <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => { actions.setBulkSelecting(false); actions.setBulkSelectedIds([]); }}>
              {t('Cancel')}
            </Button>
            <Button size="sm"
              variant="ghost"
              className="om-button h-auto"
              onClick={() => actions.setBulkSelectedIds(bulkSelectedIds.length === allSelectableIds.length ? [] : allSelectableIds)}
            >
              {bulkSelectedIds.length === allSelectableIds.length ? t('Deselect all') : t('Select all')}
            </Button>
            <span className="om-muted">{t('{count} selected', { count: bulkSelectedIds.length })}</span>
          </>
        ))}
      </div>
      {!workspaceReadOnly && (
        <div className="om-asset-trash-bulkbar-group">
          {kind !== 'trash' && bulkSelecting && (
            <>
              {actions.canBulkCreate && creatableCount > 0 && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={actions.runBulkCreateInSuperAgent}
                >
                  <RiSparklingLine size={15} />
                  {t('Create with selected ({count})', { count: creatableCount })}
                </Button>
              )}
              {downloadableCount > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="om-button h-auto"
                  onClick={actions.runBulkDownload}
                >
                  <RiDownload2Line size={15} />
                  {t('Download ({count})', { count: downloadableCount })}
                </Button>
              )}
              <Button size="sm"
                variant="danger"
                className="om-button h-auto"
                loading={bulkActionBusy}
                disabled={removableIds.length === 0}
                onClick={() => actions.setTrashingBulk(true)}
              >
                <RiDeleteBinLine size={15} />
                {bulkRemoveLabel}
              </Button>
            </>
          )}
          {kind === 'trash' && bulkSelecting && effectiveTrashCount > 0 && (
            <>
              <Button size="sm"
                variant="secondary"
                className="om-button h-auto"
                loading={bulkActionBusy}
                disabled={bulkSelectedIds.length === 0}
                onClick={() => void actions.runBulkTrashOrRestore(false)}
              >
                <RiArrowGoBackLine size={15} />
                {t('Restore ({count})', { count: bulkSelectedIds.length })}
              </Button>
              <Button size="sm"
                variant="danger"
                className="om-button h-auto"
                disabled={bulkActionBusy || !bulkSelectedIds.length || bulkSelectedIds.some(id => id.startsWith('trash-design:'))}
                onClick={() => actions.setBulkDeleteMode('selected')}
              >
                <RiDeleteBinLine size={15} />
                {t('Delete selected ({count})', { count: bulkSelectedIds.length })}
              </Button>
            </>
          )}
          {kind === 'trash' && effectiveTrashCount > 0 && (
            <>
              <Button
                size="sm"
                variant="secondary"
                className="om-button h-auto"
                loading={bulkActionBusy}
                disabled={!allSelectableIds.length}
                onClick={() => void actions.runRestoreAllTrash()}
              >
                <RiArrowGoBackLine size={15} />
                {t('Restore all')}
              </Button>
              <Button
                size="sm" variant="danger" className="om-button h-auto"
                disabled={bulkActionBusy || actions.hasTrashedDesigns}
                onClick={() => actions.setBulkDeleteMode('all')}
              >
                <RiDeleteBinLine size={15} />
                {t('Empty trash')}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function AssetsLibraryDialogs({
  workspaceReadOnly,
  totalTrashCount,
  actions,
}: {
  workspaceReadOnly: boolean;
  totalTrashCount?: number;
  actions: LibraryActions;
}) {
  const { t } = useI18n();
  if (workspaceReadOnly) return null;
  const {
    renamingAsset, renameDraft, trashingAsset, trashingBusy, trashingBulk, bulkActionBusy,
    bulkSelectedIds, deletingAsset, deletingBusy, importUrlOpen, importUrlValue, importUrlName,
    importUrlBusy, importUrlError, bulkDeleteMode, bulkDeleting, trashAssets,
  } = actions;
  const effectiveTrashCount = totalTrashCount ?? trashAssets.length;

  return (
    <>
      {renamingAsset && (
        <SettingsDialog onClose={() => actions.setRenamingAsset(null)} title={t('Rename asset')}>
          <form
            className="om-asset-action-dialog"
            onSubmit={event => {
              event.preventDefault();
              void actions.submitRename();
            }}
          >
            <Input
              autoFocus
              type="text"
              value={renameDraft}
              maxLength={120}
              aria-label={t('Asset name')}
              onChange={event => actions.setRenameDraft(event.currentTarget.value)}
            />
            <div className="om-asset-action-dialog-foot">
              <Button size="sm" type="button" variant="ghost" onClick={() => actions.setRenamingAsset(null)}>{t('Cancel')}</Button>
              <Button size="sm" type="submit" variant="primary" disabled={!renameDraft.trim()}>{t('Save')}</Button>
            </div>
          </form>
        </SettingsDialog>
      )}
      {trashingAsset && (
        <SettingsDialog onClose={() => { if (!trashingBusy) actions.setTrashingAsset(null); }} title={t('Move to trash?')}>
          <div className="om-asset-action-dialog">
            <p className="om-muted">{t('Move "{name}" to trash? You can restore it later from Trash.', { name: trashingAsset.name })}</p>
            <div className="om-asset-action-dialog-foot">
              <Button size="sm" type="button" variant="ghost" disabled={trashingBusy} onClick={() => actions.setTrashingAsset(null)}>{t('Cancel')}</Button>
              <Button size="sm" type="button" variant="danger" loading={trashingBusy} onClick={() => void actions.confirmMoveSingleToTrash()}>
                {t('Move to trash')}
              </Button>
            </div>
          </div>
        </SettingsDialog>
      )}
      {trashingBulk && (() => {
        const removableIds = actions.removableSelectedIds ?? bulkSelectedIds;
        const { trashCount, permanentCount } = summarizeBulkRemovalSelection(removableIds);
        const hasPermanent = permanentCount > 0;
        const isMixed = trashCount > 0 && permanentCount > 0;
        const dialogTitle = !hasPermanent
          ? t('Move to trash?')
          : isMixed
            ? t('Move to trash and delete permanently?')
            : t('Delete permanently');
        const dialogCopy = !hasPermanent
          ? t('Move {count} selected assets to trash? You can restore them later from Trash.', { count: trashCount })
          : isMixed
            ? t('Move {trashCount} selected items to trash (restorable) and permanently delete {permanentCount} Game/TV projects? Permanent deletions cannot be undone.', {
                trashCount,
                permanentCount,
              })
            : t('Permanently delete {count} selected Game/TV projects? This action cannot be undone.', {
                count: permanentCount,
              });
        const confirmLabel = !hasPermanent
          ? t('Move to trash')
          : isMixed
            ? t('Trash & delete permanently')
            : t('Delete permanently');
        return (
          <SettingsDialog onClose={() => { if (!bulkActionBusy) actions.setTrashingBulk(false); }} title={dialogTitle}>
            <div className="om-asset-action-dialog">
              <p className="om-muted">{dialogCopy}</p>
              {actions.warnAboutDesignLinks && <p className="om-muted">{t(designTrashWarning)}</p>}
              <div className="om-asset-action-dialog-foot">
                <Button size="sm" type="button" variant="ghost" disabled={bulkActionBusy} onClick={() => actions.setTrashingBulk(false)}>{t('Cancel')}</Button>
                <Button size="sm"
                  type="button"
                  variant="danger"
                  loading={bulkActionBusy}
                  onClick={() => {
                    actions.setTrashingBulk(false);
                    void actions.runBulkTrashOrRestore(true, hasPermanent ? { allowPermanentProjectDelete: true } : undefined);
                  }}
                >
                  {confirmLabel}
                </Button>
              </div>
            </div>
          </SettingsDialog>
        );
      })()}
      {deletingAsset && (
        <SettingsDialog onClose={() => { if (!deletingBusy) actions.setDeletingAsset(null); }} title={t('Delete permanently')}>
          <div className="om-asset-action-dialog">
            <p className="om-muted">{t('Permanently delete "{name}"? This action cannot be undone.', { name: deletingAsset.name })}</p>
            <div className="om-asset-action-dialog-foot">
              <Button size="sm" type="button" variant="ghost" disabled={deletingBusy} onClick={() => actions.setDeletingAsset(null)}>{t('Cancel')}</Button>
              <Button size="sm" type="button" variant="danger" loading={deletingBusy} onClick={() => void actions.confirmPermanentDelete()}>
                {t('Delete permanently')}
              </Button>
            </div>
          </div>
        </SettingsDialog>
      )}
      {importUrlOpen && (
        <SettingsDialog onClose={() => { if (!importUrlBusy) { actions.setImportUrlOpen(false); actions.setImportUrlError(null); } }} title={t('Import from URL')}>
          <form
            className="om-asset-action-dialog"
            onSubmit={event => {
              event.preventDefault();
              void actions.submitImportUrl();
            }}
          >
            <label className="om-label">
              <span>{t('Public media URL')}</span>
              <Input
                autoFocus
                type="url"
                placeholder="https://example.com/image.png"
                value={importUrlValue}
                disabled={importUrlBusy}
                onChange={event => {
                  actions.setImportUrlValue(event.currentTarget.value);
                  if (importUrlError) actions.setImportUrlError(null);
                }}
              />
            </label>
            <label className="om-label">
              <span>{t('Asset name (optional)')}</span>
              <Input
                type="text"
                maxLength={120}
                placeholder={t('Leave blank to use filename')}
                value={importUrlName}
                disabled={importUrlBusy}
                onChange={event => actions.setImportUrlName(event.currentTarget.value)}
              />
            </label>
            {importUrlError && <p className="om-asset-action-dialog-error" role="alert">{importUrlError}</p>}
            <div className="om-asset-action-dialog-foot">
              <Button size="sm" type="button" variant="ghost" disabled={importUrlBusy} onClick={() => { actions.setImportUrlOpen(false); actions.setImportUrlError(null); }}>{t('Cancel')}</Button>
              <Button size="sm" type="submit" variant="primary" loading={importUrlBusy} disabled={!importUrlValue.trim()}>
                {t('Import')}
              </Button>
            </div>
          </form>
        </SettingsDialog>
      )}
      {bulkDeleteMode && (
        <SettingsDialog
          onClose={() => { if (!bulkDeleting) actions.setBulkDeleteMode(null); }}
          title={bulkDeleteMode === 'all' ? t('Empty trash') : t('Delete selected permanently')}
        >
          <div className="om-asset-action-dialog">
            <p className="om-muted">
              {bulkDeleteMode === 'all'
                ? t('Permanently delete all {count} items in Trash? This action cannot be undone.', { count: effectiveTrashCount })
                : t('Permanently delete {count} selected assets? This action cannot be undone.', { count: bulkSelectedIds.length })}
            </p>
            <div className="om-asset-action-dialog-foot">
              <Button size="sm" type="button" variant="ghost" disabled={bulkDeleting} onClick={() => actions.setBulkDeleteMode(null)}>{t('Cancel')}</Button>
              <Button size="sm" type="button" variant="danger" loading={bulkDeleting} onClick={() => void actions.confirmBulkPermanentDelete()}>
                {bulkDeleteMode === 'all' ? t('Empty trash') : t('Delete permanently')}
              </Button>
            </div>
          </div>
        </SettingsDialog>
      )}
    </>
  );
}
