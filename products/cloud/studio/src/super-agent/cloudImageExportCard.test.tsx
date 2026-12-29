// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import * as designCloudClientModule from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import * as cloudExportImageModule from '../../../packages/opendesign-studio/src/runtime/cloud-export-image';
import { I18nProvider } from '../i18n/I18n';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import * as trackingV2 from '../motion/trackingV2';
import { ArtifactDeliverableCard } from './ArtifactDeliverableCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

async function flush() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  setCloudFeatureOverridesForTest(null);
  setCachedCloudDisklessMode(null);
  vi.restoreAllMocks();
});

describe('ArtifactDeliverableCard cloud PNG/JPG export', () => {
  it('exports PNG and JPG from the Super Agent design card export menu', async () => {
    setCachedCloudDisklessMode(true);
    setCloudFeatureOverridesForTest({ opendesignCloud: true });

    const fakeClient = {
      workspaceId: 'ws-42',
      workspaceMemberId: 'mem-7',
    } as unknown as ReturnType<typeof designCloudClientModule.createDesignCloudClient>;
    vi.spyOn(designCloudClientModule, 'resolveDesignCloudRuntime').mockResolvedValue({
      workspaceId: 'ws-42',
      workspaceMemberId: 'mem-7',
    });
    vi.spyOn(designCloudClientModule, 'createDesignCloudClient').mockReturnValue(fakeClient);
    const exportSpy = vi.spyOn(cloudExportImageModule, 'runCloudBrowserExport').mockImplementation(
      async format => (format === 'png' ? 'Poster.png' : 'Poster.jpg'),
    );
    const trackSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');

    const artifact: SuperAgentArtifact = {
      id: 'design:d-poster-1',
      kind: 'design-project',
      title: 'Launch Poster',
      scenario: 'poster',
      projectId: 'd-poster-1',
      entry: 'index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const onNotify = vi.fn();
    const container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ArtifactDeliverableCard
            artifact={artifact}
            onOpenArtifactId={vi.fn()}
            onNotify={onNotify}
          />
        </I18nProvider>,
      );
    });

    const openMenu = async () => {
      const trigger = [...container.querySelectorAll('button')].find(btn => btn.textContent?.includes('Export'))!;
      await act(async () => trigger.click());
      await flush();
    };

    await openMenu();
    const pngItem = document.querySelector<HTMLElement>('[data-testid="card-cloud-export-png"]')!;
    expect(pngItem).toBeTruthy();
    await act(async () => pngItem.click());
    await flush();
    expect(exportSpy).toHaveBeenCalledWith('png', expect.objectContaining({
      client: fakeClient,
      projectId: 'd-poster-1',
      filePath: 'index.html',
      fallbackTitle: 'Launch Poster',
    }));
    expect(onNotify).toHaveBeenCalledWith('Exported Poster.png', 'info');

    await openMenu();
    const jpgItem = document.querySelector<HTMLElement>('[data-testid="card-cloud-export-jpg"]')!;
    expect(jpgItem).toBeTruthy();
    await act(async () => jpgItem.click());
    await flush();
    expect(exportSpy).toHaveBeenCalledWith('jpg', expect.objectContaining({
      client: fakeClient,
      projectId: 'd-poster-1',
      filePath: 'index.html',
      fallbackTitle: 'Launch Poster',
    }));
    expect(onNotify).toHaveBeenCalledWith('Exported Poster.jpg', 'info');
    expect(trackSpy).toHaveBeenNthCalledWith(
      1,
      { page: 'chat', area: 'design_studio', element: 'export_start', work_id: 'd-poster-1', option_value: 'png' },
      { studio: 'design', workType: 'design' },
    );
    expect(trackSpy).toHaveBeenNthCalledWith(
      2,
      { page: 'chat', area: 'design_studio', element: 'download_export', work_id: 'd-poster-1', option_value: 'png' },
      { studio: 'design', workType: 'design' },
    );
    expect(trackSpy).toHaveBeenNthCalledWith(
      3,
      { page: 'chat', area: 'design_studio', element: 'export_start', work_id: 'd-poster-1', option_value: 'jpg' },
      { studio: 'design', workType: 'design' },
    );
    expect(trackSpy).toHaveBeenNthCalledWith(
      4,
      { page: 'chat', area: 'design_studio', element: 'download_export', work_id: 'd-poster-1', option_value: 'jpg' },
      { studio: 'design', workType: 'design' },
    );
  });
});
