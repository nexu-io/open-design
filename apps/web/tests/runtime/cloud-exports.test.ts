import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDesignCloudClient, DesignCloudApiError } from '../../src/providers/design-cloud-client';
import { cloudExportMenuItems, exportProjectAsHtml, exportProjectAsZip } from '../../src/runtime/exports';

const viewer = { canWrite: false, canExport: true };
const denied = { canWrite: true, canExport: false };

describe('cloud export menu', () => {
  it('allows read-only downloads, disables renderers and omits HyperFrames', () => {
    expect(cloudExportMenuItems(viewer)).toEqual([
      { format: 'html', enabled: true, visible: true, disabledReason: null },
      { format: 'zip', enabled: true, visible: true, disabledReason: null },
      { format: 'pptx', enabled: false, visible: true, disabledReason: 'unsupported-in-cloud' },
      { format: 'pdf', enabled: false, visible: true, disabledReason: 'unsupported-in-cloud' },
    ]);
  });

  it.each([denied, null])('requires explicit permission for both downloads with %j', (capabilities) => {
    expect(cloudExportMenuItems(capabilities).slice(0, 2)).toEqual(
      ['html', 'zip'].map(format => ({ format, enabled: false, visible: true, disabledReason: 'permission-denied' })),
    );
  });
});

describe('project downloads', () => {
  const options = {
    projectId: 'project-1', filePath: 'pages/a & b.html', versionId: 'v+2',
    fallbackHtml: 'local copy', fallbackTitle: 'My/Design?',
    cloudClient: createDesignCloudClient('workspace-1'), capabilities: viewer,
  };
  const request = vi.fn<typeof fetch>();
  const anchor = { href: '', download: '', click: vi.fn() };
  const removeChild = vi.fn();
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:export');
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', request);
    vi.stubGlobal('document', {
      createElement: () => anchor, body: { appendChild: vi.fn(), removeChild },
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation((value) => {
      if (!(value instanceof Blob)) throw new Error('Expected a download blob');
      return createObjectURL(value);
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeObjectURL);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  for (const [format, run] of [['html', exportProjectAsHtml], ['zip', exportProjectAsZip]] as const) {
    it(`downloads the selected ${format} version in one scoped GET and releases the URL`, async () => {
      const disposition = format === 'html'
        ? "attachment; filename=\"old.html\"; filename*=UTF-8''%E8%AE%BE%E8%AE%A1.html"
        : 'attachment; filename="Design bundle.zip"';
      request.mockResolvedValueOnce(new Response('server bytes', { headers: { 'Content-Disposition': disposition } }));
      await expect(run(options)).resolves.toBe('download');
      expect(request).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith(
        `/api/design/projects/project-1/export?workspaceId=workspace-1&format=${format}&versionId=v%2B2&filePath=pages%2Fa+%26+b.html`,
        expect.objectContaining({ method: 'GET', credentials: 'include' }),
      );
      expect(await createObjectURL.mock.calls[0]![0].text()).toBe('server bytes');
      expect(anchor.download).toBe(format === 'html' ? '设计.html' : 'Design bundle.zip');
      expect(anchor.href).toBe('blob:export');
      expect(anchor.click).toHaveBeenCalledTimes(1);
      expect(removeChild).toHaveBeenCalledWith(anchor);
      vi.runAllTimers();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:export');
    });

    it.each([denied, undefined])(`blocks ${format} before fetching with %j`, async (capabilities) => {
      await expect(run({ ...options, capabilities })).rejects.toThrow('Export permission denied');
      expect(request).not.toHaveBeenCalled();
      expect(anchor.click).not.toHaveBeenCalled();
    });

    it.each([403, 404, 410])(`preserves ${format} HTTP %i without local fallback`, async (status) => {
      request.mockResolvedValueOnce(Response.json({ error: { code: 'CLOUD_ERROR' } }, { status }));
      const result = run(options);
      await expect(result).rejects.toBeInstanceOf(DesignCloudApiError);
      await expect(result).rejects.toMatchObject({ status, code: 'CLOUD_ERROR' });
      expect(request).toHaveBeenCalledTimes(1);
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it(`uses the original local ${format} endpoint without a cloud client`, async () => {
      request.mockResolvedValueOnce(new Response('local bytes'));
      await run({ ...options, cloudClient: null, capabilities: denied, versionId: undefined });
      expect(request.mock.calls[0]?.[0]).toBe('/api/projects/project-1/' +
        (format === 'html' ? 'export/html' : 'archive?root=pages'));
      expect(anchor.click).toHaveBeenCalledTimes(1);
    });
  }

  it.each([
    ["attachment; filename*=UTF-8''%ZZ", 'My/Design?', 'My-Design.zip'],
    ['', '...', 'project-1.zip'],
    ['attachment; filename=plain.zip', '', 'plain.zip'],
    ['attachment; filename="../unsafe.exe"', '', 'unsafe.exe.zip'],
  ])('sanitizes names and falls back to title or id for %s', async (header, fallbackTitle, expected) => {
    request.mockResolvedValueOnce(new Response('zip', { headers: { 'Content-Disposition': header } }));
    await exportProjectAsZip({ ...options, fallbackTitle });
    expect(anchor.download).toBe(expected);
  });
});
