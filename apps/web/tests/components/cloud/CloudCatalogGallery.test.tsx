// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../src/i18n';
import {
  CloudDesignSystemsModal,
  CloudDesignSystemsStrip,
  CloudTemplateGalleryModal,
} from '../../../src/components/cloud/CloudCatalogGallery';
import type {
  DesignCloudClient,
  DesignSystemDetail,
  DesignSystemSummary,
  DesignTemplate,
} from '../../../src/providers/design-cloud-client';

const sampleTemplates: DesignTemplate[] = [
  { templateId: 'blank', title: 'Blank page', entryPath: 'index.html', category: 'Starter', description: 'Clean canvas' },
  { templateId: 'portfolio', title: 'Portfolio', entryPath: 'index.html', category: 'Starter', description: 'Minimal portfolio' },
  { templateId: 'dashboard', title: 'Dashboard', entryPath: 'index.html', category: 'Dashboard', description: 'Admin analytics screen', tags: ['admin', 'kpi'] },
  { templateId: 'html-ppt-8bit', title: '8-Bit Orbit', entryPath: 'index.html', category: 'Presentation', description: 'Retro arcade deck', tags: ['deck'] },
];

const sampleSystems: DesignSystemSummary[] = [
  {
    id: 'airbnb',
    name: 'Airbnb',
    category: 'E-Commerce & Retail',
    description: 'Pristine white surfaces with Rausch coral accent.',
    swatches: ['#ffffff', '#f7f7f7', '#222222', '#ff385c'],
    previewPages: [
      { path: 'colors.html', role: 'colors', title: 'Colors' },
      { path: 'typography.html', role: 'typography', title: 'Typography' },
    ],
    readOnly: true,
  },
  {
    id: 'linear',
    name: 'Linear',
    category: 'Developer Tools',
    description: 'Precision dark interface with crisp hairlines.',
    swatches: ['#0b0c0e', '#141518', '#f7f8f8', '#5e6ad2'],
    previewPages: [{ path: 'colors.html', role: 'colors', title: 'Colors' }],
    readOnly: true,
  },
];

function makeClient() {
  return {
    buildTemplatePreviewUrl: (id: string) => `/api/design/templates/${id}/preview`,
    buildDesignSystemPreviewUrl: (id: string, page = 'colors.html') => `/api/design/design-systems/${id}/preview/${page}`,
    getDesignSystem: vi.fn(async (id: string): Promise<DesignSystemDetail> => ({
      ...sampleSystems.find(s => s.id === id)!,
      designMd: '# Airbnb Design System\n\nPrimary accent: #ff385c',
      tokensCss: ':root { --accent: #ff385c; }',
    })),
  } as unknown as DesignCloudClient;
}

describe('CloudCatalogGallery (PRD 3.4 official templates & 152 read-only design systems)', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('filters official templates, opens live detail preview, and creates project on click', () => {
    const client = makeClient();
    const onSelect = vi.fn();
    render(
      <I18nProvider initial="zh-CN">
        <CloudTemplateGalleryModal
          client={client}
          templates={sampleTemplates}
          onSelectTemplate={onSelect}
          onClose={vi.fn()}
        />
      </I18nProvider>,
    );

    const search = screen.getByPlaceholderText('搜索模板名称、场景或标签...');
    fireEvent.change(search, { target: { value: 'dashboard' } });
    const grid = screen.getByTestId('cloud-template-gallery-grid');
    const card = within(grid).getByRole('button', { name: /Dashboard/ });
    expect(card).toBeTruthy();
    expect(within(grid).queryByText('8-Bit Orbit')).toBeNull();

    fireEvent.click(card);
    const iframe = screen.getByTitle('Dashboard') as HTMLIFrameElement;
    expect(iframe.getAttribute('src')).toBe('/api/design/templates/dashboard/preview');

    fireEvent.click(screen.getByRole('button', { name: '使用模板创建' }));
    expect(onSelect).toHaveBeenCalledWith('dashboard');
  });

  it('browses read-only design systems, switches preview & DESIGN.md tabs, and creates workspace project', async () => {
    const client = makeClient();
    const onCreate = vi.fn();
    render(
      <I18nProvider initial="zh-CN">
        <CloudDesignSystemsModal
          client={client}
          systems={sampleSystems}
          onCreateWithSystem={onCreate}
          onClose={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(screen.getByText('官方内置 · 只读')).toBeTruthy();
    fireEvent.click(screen.getByText('Airbnb'));

    const iframe = screen.getByTitle('Airbnb — colors.html') as HTMLIFrameElement;
    expect(iframe.getAttribute('src')).toBe('/api/design/design-systems/airbnb/preview/colors.html');

    fireEvent.click(screen.getByRole('button', { name: '设计规范与 Tokens' }));
    expect(await screen.findByText(/Airbnb Design System/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '以此设计体系新建项目' }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(sampleSystems[0]));
  });

  it('disables creation in read-only / frozen workspaces while keeping preview browsing available', () => {
    const client = makeClient();
    render(
      <I18nProvider initial="zh-CN">
        <CloudDesignSystemsModal
          client={client}
          systems={sampleSystems}
          initialSystemId="airbnb"
          workspaceReadOnly
          onCreateWithSystem={vi.fn()}
          onClose={vi.fn()}
        />
      </I18nProvider>,
    );

    expect((screen.getByRole('button', { name: '以此设计体系新建项目' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTitle('Airbnb — colors.html')).toBeTruthy();
  });

  it('renders featured design systems strip with browse-all trigger', () => {
    const onOpen = vi.fn();
    const onSelect = vi.fn();
    render(
      <I18nProvider initial="zh-CN">
        <CloudDesignSystemsStrip systems={sampleSystems} onOpenGallery={onOpen} onSelectSystem={onSelect} />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId('browse-all-design-systems-button'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Linear'));
    expect(onSelect).toHaveBeenCalledWith('linear');
  });
});
