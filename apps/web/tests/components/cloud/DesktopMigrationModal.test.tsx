// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DesktopMigrationModal } from '../../../src/components/cloud/DesktopMigrationModal';
import { migrationCopy } from '../../../src/components/cloud/migration-copy';
import { I18nProvider } from '../../../src/i18n';
import { LOCALES } from '../../../src/i18n/types';
import type { CloudMigrationAdapter } from '../../../src/providers/cloud-migration-adapter';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function setup(offline = false, onOpenTarget?: (workspaceId: string, projectId: string) => Promise<void>) {
  const account = { desktopEmail: 'a@example.org', cloudEmail: 'b@example.org', matched: false, localProjectCount: 2 };
  const check = vi.fn().mockResolvedValue(account);
  if (offline) check.mockRejectedValueOnce(new Error());
  const first = { id: 'a', title: 'Demo', formatLabel: 'HTML', sizeMb: 1, defaultSelected: true };
  const adapter: CloudMigrationAdapter = {
    checkAccountMatch: check,
    async scanLocalProjects() {
      return {
        items: [{ ...first, bucket: 'editable' }, { ...first, id: 'b', bucket: 'external_dir', sizeMb: 1.5 / 1024,
          externalFiles: [{ name: 'index.html', sizeMb: 147 / 1024 ** 2, included: false }] }],
        workspaces: [{ id: 'w', name: 'Mine', kind: 'personal', description: '' },
          { id: 'v', name: 'Locked', kind: 'enterprise_locked', description: '', lockedReason: 'Viewer' }],
        excludedSecretsCount: 1, excludedSecretExamples: ['.env'], oversizedSkippedCount: 2,
      };
    },
    startMigrationUpload: vi.fn<CloudMigrationAdapter['startMigrationUpload']>(async ({ selectedIds, onProgress }) => {
      const partial = selectedIds.length === 2;
      const sourceProjectId = partial ? 'a' : 'b';
      onProgress?.(50, 'Demo');
      return { ok: !partial, failedIds: partial ? ['b'] : [], uploadedIds: [sourceProjectId],
        migratedItems: [{ ...first, sourceProjectId, id: 'cloud-' + sourceProjectId, editable: true, workspaceId: onOpenTarget ? 'destination' : 'w',
          sourceLabel: 'Desktop', migratedAt: '', workspaceName: 'Mine' }] };
    }),
    setLocalSoftHide: vi.fn().mockResolvedValue(undefined),
    revokeUploadAuth: vi.fn().mockResolvedValue(undefined),
    deleteCloudCopies: vi.fn().mockResolvedValue(undefined),
  };
  const completed = vi.fn();
  render(<I18nProvider initial="zh-CN"><DesktopMigrationModal adapter={adapter} workspaceId="w"
    onClose={vi.fn()} onCompleted={completed} onOpenTarget={onOpenTarget} /></I18nProvider>);
  return { adapter, completed };
}

const get = (id: string) => screen.getByTestId('migration-' + id) as HTMLButtonElement;
const click = (id: string) => fireEvent.click(get(id));

it('retries a failed connection and requires account and external-file confirmation', async () => {
  const { adapter, completed } = setup(true);
  await screen.findByTestId('migration-error');
  click('retry');
  await screen.findByTestId('migration-account');
  expect(get('next').disabled).toBe(true);
  click('confirm-account');
  click('next');
  await screen.findByText('.env');
  expect(get('next').disabled).toBe(true);
  expect(get('project-a').closest('label')?.textContent).toContain('1.00 MB');
  expect(get('project-b').closest('label')?.textContent).toContain('1.5 KB');
  expect(get('file-b-index.html').closest('label')?.textContent).toContain('147 B');
  click('file-b-index.html');
  click('next');
  expect(get('workspace-v').disabled).toBe(true);
  click('upload');
  await screen.findByText('仅重试失败项目');
  expect(get('progress').textContent).toContain('50%');
  expect(adapter.startMigrationUpload).toHaveBeenCalledWith(expect.objectContaining({
    selectedIds: ['a', 'b'], externalFileSelections: { a: [], b: ['index.html'] },
  }));
  click('retry-failed');
  await screen.findByTestId('migration-open-cloud-b');
  expect(adapter.startMigrationUpload).toHaveBeenLastCalledWith(expect.objectContaining({ selectedIds: ['b'] }));
  expect(get('open-cloud-a')).toBeTruthy();
  click('hide');
  await waitFor(() => expect(get('delete').disabled).toBe(false));
  expect(adapter.setLocalSoftHide).toHaveBeenCalledWith(true);
  click('revoke');
  expect(adapter.revokeUploadAuth).toHaveBeenCalled();
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  click('delete');
  expect(adapter.deleteCloudCopies).not.toHaveBeenCalled();
  click('delete');
  expect(adapter.deleteCloudCopies).toHaveBeenCalledWith(['cloud-a', 'cloud-b']);
  await waitFor(() => expect(completed).toHaveBeenCalledTimes(3));
});

it('provides migration and archive copy in every supported locale', () => {
  for (const locale of LOCALES) {
    expect(Object.values(migrationCopy[locale]).every(value => value.trim())).toBe(true);
    if (locale !== 'en') expect(migrationCopy[locale].start).not.toBe(migrationCopy.en.start);
  }
});

it('hands a different import destination to the tab-local selector', async () => {
  const open = vi.fn(async () => {});
  setup(false, open);
  await screen.findByTestId('migration-account');
  click('confirm-account');
  click('next');
  await screen.findByTestId('migration-file-b-index.html');
  click('file-b-index.html');
  click('next');
  click('upload');
  await screen.findByTestId('migration-retry-failed');
  click('retry-failed');
  await screen.findByTestId('migration-open-cloud-b');
  click('open-cloud-b');
  await waitFor(() => expect(open).toHaveBeenCalledWith('destination', 'cloud-b'));
});
