// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesignProject } from '../../../shared/design-project';
import { I18nProvider } from '../i18n/I18n';
import * as trackingV2 from '../motion/trackingV2';
import { captureDesignClicks } from './designClickTracking.test-utils';
import { designClient } from './designClient';
import { DesignProjectList } from './DesignProjectList';
import { filterAndSortDesignProjects } from './DesignProjectListToolbar';

const baseProject: DesignProject = {
  id: '22222222-2222-4222-8222-222222222222',
  title: 'Base Project',
  scenario: 'prototype',
  entry: 'index.html',
  designSystemId: null,
  source: 'blank',
  templateId: null,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  trashedAt: null,
  revision: 'b'.repeat(64),
  versionId: 'v1',
  versionLabel: 'v1',
};

describe('DesignProjectList search, filter, and sort', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    trackingV2.resetTrackingV2ForTests();
    vi.unstubAllGlobals();
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('sorts deterministically across all 5 sort keys and filters by source and scenario', () => {
    const p1: DesignProject = { ...baseProject, id: 'p-1', title: 'Zeta Pitch Deck', scenario: 'deck', source: 'template', createdAt: 1000, updatedAt: 5000 };
    const p2: DesignProject = { ...baseProject, id: 'p-2', title: 'Alpha Landing', scenario: 'prototype', source: 'blank', createdAt: 4000, updatedAt: 2000 };
    const p3: DesignProject = { ...baseProject, id: 'p-3', title: 'Mid Poster', scenario: 'poster', source: 'import', createdAt: 2000, updatedAt: 3000 };

    expect(filterAndSortDesignProjects([p1, p2, p3], { query: '', filterScenario: 'all', filterSource: 'all', sortBy: 'updated_desc' }).map(p => p.id)).toEqual(['p-1', 'p-3', 'p-2']);
    expect(filterAndSortDesignProjects([p1, p2, p3], { query: '', filterScenario: 'all', filterSource: 'all', sortBy: 'created_desc' }).map(p => p.id)).toEqual(['p-2', 'p-3', 'p-1']);
    expect(filterAndSortDesignProjects([p1, p2, p3], { query: '', filterScenario: 'all', filterSource: 'all', sortBy: 'updated_asc' }).map(p => p.id)).toEqual(['p-2', 'p-3', 'p-1']);
    expect(filterAndSortDesignProjects([p1, p2, p3], { query: '', filterScenario: 'all', filterSource: 'all', sortBy: 'title_asc' }).map(p => p.id)).toEqual(['p-2', 'p-3', 'p-1']);
    expect(filterAndSortDesignProjects([p1, p2, p3], { query: '', filterScenario: 'all', filterSource: 'all', sortBy: 'title_desc' }).map(p => p.id)).toEqual(['p-1', 'p-3', 'p-2']);
    expect(filterAndSortDesignProjects([p1, p2, p3], { query: '', filterScenario: 'all', filterSource: 'import', sortBy: 'updated_desc' }).map(p => p.id)).toEqual(['p-3']);
    expect(filterAndSortDesignProjects([p1, p2, p3], { query: 'deck', filterScenario: 'all', filterSource: 'all', sortBy: 'updated_desc' }).map(p => p.id)).toEqual(['p-1']);
  });

  it('supports interactive sort, source/scenario filter, clear recovery, and 2.0 tracking', async () => {
    const p1: DesignProject = { ...baseProject, id: 'p-1', title: 'Zeta Pitch Deck', scenario: 'deck', source: 'template', createdAt: 1000, updatedAt: 5000 };
    const p2: DesignProject = { ...baseProject, id: 'p-2', title: 'Alpha Landing', scenario: 'prototype', source: 'blank', createdAt: 4000, updatedAt: 2000 };
    const p3: DesignProject = { ...baseProject, id: 'p-3', title: 'Mid Poster', scenario: 'poster', source: 'import', createdAt: 2000, updatedAt: 3000 };

    const clicks = captureDesignClicks('/design/projects');
    const clickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked');
    vi.spyOn(designClient, 'listProjects').mockResolvedValue({ projects: [p1, p2, p3], total: 3 });
    vi.spyOn(designClient, 'detectEditors').mockResolvedValue({ editors: [] });

    await act(async () => {
      root.render(
        <I18nProvider>
          <DesignProjectList onOpen={vi.fn()} />
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    const cardTitles = () => Array.from(container.querySelectorAll('.om-design-card-title')).map(el => el.textContent);
    expect(cardTitles()).toEqual(['Zeta Pitch Deck', 'Mid Poster', 'Alpha Landing']);

    // Sort by Name A–Z.
    const sortTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Sort projects"]')!;
    await act(async () => {
      sortTrigger.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const nameAscBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'))
      .find(btn => btn.textContent?.includes('Name A–Z'))!;
    await act(async () => {
      nameAscBtn.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(cardTitles()).toEqual(['Alpha Landing', 'Mid Poster', 'Zeta Pitch Deck']);
    expect(clickSpy).toHaveBeenCalledWith(
      expect.objectContaining({ page: 'studio', scene: 'design', area: 'design_studio', element: 'sort', option_value: 'title_asc' }),
      { studio: 'design' },
    );

    // Filter by Source: Imported.
    const sourceTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Filter by source"]')!;
    await act(async () => {
      sourceTrigger.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const importedBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'))
      .find(btn => btn.textContent?.includes('Imported'))!;
    await act(async () => {
      importedBtn.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(cardTitles()).toEqual(['Mid Poster']);
    expect(container.querySelector('.om-design-list-count')?.textContent).toBe('1 of 3');
    expect(clickSpy).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'design_studio', element: 'filter', option_value: 'source_import' }),
      { studio: 'design' },
    );

    // Combine with a non-matching scenario -> zero-match empty state + Clear filters.
    const deckBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-design-scenario-segmented button'))
      .find(btn => btn.textContent?.includes('Slide deck'))!;
    await act(async () => {
      deckBtn.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(cardTitles()).toEqual([]);
    expect(container.textContent).toContain('No design projects match your current search or filters.');

    const clearBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-design-empty-state button'))
      .find(btn => btn.textContent?.includes('Clear filters'))!;
    await act(async () => {
      clearBtn.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(cardTitles()).toEqual(['Zeta Pitch Deck', 'Mid Poster', 'Alpha Landing']);
    expect(clickSpy).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'design_studio', element: 'filter_clear' }),
      { studio: 'design' },
    );
    expect((await clicks()).map(event => [event.properties.element, event.work_type])).toEqual([
      ['sort', 'design'],
      ['filter', 'design'],
      ['filter', 'design'],
      ['filter_clear', 'design'],
    ]);
  });
});
