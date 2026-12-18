// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ShareTab } from '../../../src/components/share/ShareTab';
import { cloudShareCopy } from '../../../src/components/share/cloud-share-copy';
import { I18nProvider } from '../../../src/i18n';
import { LOCALES } from '../../../src/i18n/types';
import { createDesignCloudClient, DesignCloudApiError, type DesignPublicationRecord } from '../../../src/providers/design-cloud-client';

afterEach(cleanup);

const active: DesignPublicationRecord = {
  status: 'active', publicToken: 'original', url: 'https://preview.example/s/original',
  generation: 1, title: 'Page', entryPath: 'index.html', sourceVersionId: null,
  sourceRevision: 'rev-1', publishedAt: '2026-10-01', stoppedAt: null,
};
const stopped = { ...active, status: 'stopped' as const, stoppedAt: '2026-10-02' };
const rotated = { ...active, publicToken: 'new', url: 'https://preview.example/s/new', generation: 2 };

function setup(initial: DesignPublicationRecord | null = active, canPublish = true, canStopShare = false) {
  const client = {
    ...createDesignCloudClient('ws'),
    getPublication: vi.fn().mockResolvedValue(initial),
    publishProject: vi.fn().mockResolvedValue(active),
    updatePublication: vi.fn().mockResolvedValue({ ...active, sourceRevision: 'rev-2', generation: 2 }),
    rotatePublication: vi.fn().mockResolvedValue(rotated),
    stopPublication: vi.fn().mockResolvedValue(stopped),
    resumePublication: vi.fn().mockResolvedValue(active),
  };
  const cloudShare = {
    client, projectId: 'p1', currentVersionId: 'v2', currentRevision: 'rev-2',
    capabilities: {
      canPublish, canStopShare, canWrite: false, canComment: false, canFork: false,
      canManageProject: false, canExport: false, canRestoreVersion: false,
    },
  };
  const props = {
    cloudShare, projectId: 'p1', filePath: 'index.html', menuOrigin: 'toolbar',
    workspaceContext: null, t: key => key, shareAccess: 'private', shareAccessMenuOpen: false,
    shareAccessBusy: false, viewerOnly: true, setShareAccessMenuOpen: vi.fn(),
    setWorkspaceShareAccess: vi.fn(), canPublishPublic: false, filePublished: false,
    publishedFileUrl: '', copyPublishedFileLink: vi.fn(), publishLinkFeedback: null,
    publishingPublicFile: false, publishProgress: null, unpublishCurrentFilePublic: vi.fn(),
    viewerOnlyDisabledTitle: 'read only', publishCurrentFilePublic: vi.fn(), publishFailureKey: null,
    streaming: false, sharePageUrl: '', canCopyShareLink: false, shareUnavailableHint: '',
    copyShareLink: vi.fn().mockResolvedValue(true), copyShareLinkLabel: '',
    canOpenSharePage: false, shareLinkStatusHint: '',
  } satisfies ComponentProps<typeof ShareTab>;
  return { client, props };
}

function deferPublication() {
  let resolve!: (record: DesignPublicationRecord) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<DesignPublicationRecord>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const request = { requestId: expect.stringMatching(/^[\da-f-]{36}$/) };
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

it('publishes the selected version and copies the returned preview URL', async () => {
  const { client, props } = setup(null);
  render(<ShareTab {...props} />);
  await click('Publish');
  expect(client.publishProject).toHaveBeenCalledWith('p1', { ...request, versionId: 'v2' });
  expect(await screen.findByText(active.url)).toBeVisible();
  expect(screen.getByText('rev-1')).toBeVisible();
  await click('fileViewer.copyShareLink');
  expect(props.copyShareLink).toHaveBeenCalledWith(active.url);
  expect(await screen.findByText('preview.shareCopied')).toBeVisible();
  expect(props.publishCurrentFilePublic).not.toHaveBeenCalled();
});

it('updates an outdated snapshot, rotates its link and pauses even without a separate stop grant', async () => {
  const { client, props } = setup();
  render(<ShareTab {...props} />);
  expect(await screen.findByText('fileViewer.shareUpdateHint')).toBeVisible();
  await click('Update shared version');
  expect(client.updatePublication).toHaveBeenCalledWith('p1', { ...request, versionId: 'v2' });
  expect(await screen.findByText('rev-2')).toHaveTextContent('rev-2');
  expect(screen.getByTitle('Generation 2')).toBeVisible();
  expect(screen.queryByText('fileViewer.shareUpdateHint')).toBeNull();
  await click('Reset link');
  expect(client.rotatePublication).toHaveBeenCalledWith('p1', request);
  expect(await screen.findByText(rotated.url)).toBeVisible();
  await click('Pause sharing');
  expect(client.stopPublication).toHaveBeenCalledWith('p1', request);
  expect(await screen.findByText(/Sharing is paused.*reserved/)).toBeVisible();
  expect(screen.queryByText(rotated.url)).toBeNull();
});

it('allows emergency stop in a frozen workspace without granting publish actions', async () => {
  const { client, props } = setup(active, false, true);
  render(<ShareTab {...props} />);
  await click('Pause sharing');
  expect(client.stopPublication).toHaveBeenCalledOnce();
  expect(await screen.findByText(/Sharing is paused.*reserved/)).toBeVisible();
  expect(screen.queryAllByRole('button')).toHaveLength(0);
});

it('allows viewers to copy only', async () => {
  const { props } = setup(active, false);
  render(<ShareTab {...props} />);
  await screen.findByText(active.url);
  expect(screen.getAllByRole('button')).toHaveLength(1);
  await click('fileViewer.copyShareLink');
  expect(props.copyShareLink).toHaveBeenCalledWith(active.url);
});

it('explains unpublished restrictions in the selected locale', async () => {
  const { props } = setup(null, false);
  render(<I18nProvider controlledLocale="zh-CN"><ShareTab {...props} /></I18nProvider>);
  expect(await screen.findByText('仅项目编辑者和所有者可发布。')).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
});

it.each(LOCALES)('has localized actions and paused copy for %s', locale => {
  const labels = cloudShareCopy(locale);
  expect(labels.paused.trim()).toBeTruthy();
  expect(labels.paused).not.toContain('410');
  if (locale !== 'en') expect(labels.update).not.toEqual(cloudShareCopy('en').update);
});

it.each([
  ['Resume sharing', 'resumePublication', active.url],
  ['Get a new link', 'rotatePublication', rotated.url],
] as const)('supports %s while paused', async (name, method, url) => {
  const { client, props } = setup(stopped);
  render(<ShareTab {...props} />);
  await click(name);
  expect(client[method]).toHaveBeenCalledWith('p1', request);
  expect(await screen.findByText(url)).toBeVisible();
});

it('blocks duplicate commands and keeps the current link on API failure', async () => {
  const { client, props } = setup();
  const pending = deferPublication();
  client.rotatePublication.mockReturnValueOnce(pending.promise);
  render(<ShareTab {...props} />);
  await click('Reset link');
  expect(screen.getByText('Pause sharing')).toBeDisabled();
  await click('Reset link');
  expect(client.rotatePublication).toHaveBeenCalledOnce();
  pending.reject(new DesignCloudApiError(403, 'locked', 'Workspace locked', false, false));
  expect(await screen.findByRole('alert')).toHaveTextContent('Workspace locked');
  expect(screen.getByText(active.url)).toBeVisible();
  expect(screen.getByText('Pause sharing')).toBeEnabled();
});

it('retries failed reads and ignores a late result from the previous project', async () => {
  const { client, props } = setup(null);
  const pending = deferPublication();
  client.getPublication.mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error('Unavailable'));
  const { rerender } = render(<ShareTab {...props} />);
  rerender(<ShareTab {...props} cloudShare={{ ...props.cloudShare, projectId: 'p2' }} />);
  expect(client.getPublication).toHaveBeenLastCalledWith('p2');
  expect(await screen.findByRole('alert')).toHaveTextContent('Unavailable');
  await click('fileViewer.shareUpdateRetry');
  await act(async () => pending.resolve(active));
  expect(await screen.findByText('Publish')).toBeVisible();
  expect(screen.queryByText(active.url)).toBeNull();
});

it('uses the existing published file controls when cloudShare is omitted', async () => {
  const { client, props: { cloudShare, ...legacy } } = setup();
  render(<ShareTab {...legacy} filePublished publishedFileUrl={active.url} />);
  expect(screen.getByText(active.url)).toBeVisible();
  expect(client.getPublication).not.toHaveBeenCalled();
});

it('shows workspace read-only copy instead of role restriction when workspace is frozen', async () => {
  const { props } = setup(null, false, false);
  render(<I18nProvider initial="en"><ShareTab {...props} cloudShare={{ ...props.cloudShare, workspaceReadOnly: true }} /></I18nProvider>);
  expect(await screen.findByText('This workspace is read-only and cannot publish right now.')).toBeVisible();
  expect(screen.queryByText('Only project editors and owners can publish.')).toBeNull();
  for (const locale of LOCALES) {
    expect(cloudShareCopy(locale).workspaceReadOnly.trim().length).toBeGreaterThan(0);
  }
});
