// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { I18nProvider, ensureLocaleNamespaces } from '../i18n/I18n';
import { CreationSkillLibrary } from './CreationSkillLibrary';
import { HomePromptOptions } from './HomePromptOptions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockResources: SuperAgentResourceAttachment[] = [
  { id: 'viral-video-remix', kind: 'design-skill', title: 'Viral video remix', subtitle: 'Remix hit videos' },
  { id: 'first-last-frame-vfx-transition', kind: 'design-skill', title: 'First-Last Frame & VFX Transitions', subtitle: 'Seamless transition' },
  { id: 'ecommerce-listing-kit', kind: 'design-skill', title: 'E-commerce listing', subtitle: 'Main & A+ images' },
  { id: 'product-ad-ugc-video', kind: 'design-skill', title: 'Product ad video', subtitle: 'UGC product ad' },
  { id: 'script-to-cinema-storyboard', kind: 'design-skill', title: 'Script to storyboard', subtitle: 'Cinema storyboard' },
  { id: 'higgsfield-product-photoshoot', kind: 'skill', title: 'Product showcase reel', subtitle: 'Studio product shots', previewUrl: 'https://example.test/old.webp', tags: ['Motion'] },
  { id: 'higgsfield-faceless-video', kind: 'skill', title: 'Faceless explainer', subtitle: 'Narrated video', previewUrl: 'https://example.test/old-faceless.webp', tags: ['Motion'] },
  { id: 'openmotion-sale-promo', kind: 'skill', title: 'Sale promo', subtitle: 'Promo motion', tags: ['Motion'] },
  { id: 'black-friday', kind: 'workflow', title: 'E-commerce Promo Kit', subtitle: 'Campaign workflow', tags: ['ecommerce'] },
];

vi.mock('./useComposerResources', () => ({
  useComposerResources: () => ({
    result: { items: mockResources, failed: false },
    retry: vi.fn(),
  }),
}));

describe('CreationSkillLibrary & HomePromptOptions interactive flow', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
  });

  it('filters by L1 scene + L2 studio, searches Chinese/English/ID terms, and handles select/detail/escape', async () => {
    const onSelect = vi.fn();
    const onDetail = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <CreationSkillLibrary onClose={onClose} onSelect={onSelect} onDetail={onDetail} />
        </I18nProvider>,
      );
    });

    // Initial order puts #1 viral-video-remix first and renders images for overridden Motion skills.
    const headings = () => [...container.querySelectorAll('.om-creation-skill-info h2')].map(el => el.textContent);
    expect(headings()[0]).toBe('爆款视频复刻');
    expect(headings()).toContain('商品棚拍大片');
    expect(headings()).toContain('无人出镜科普');
    const imgs = [...container.querySelectorAll<HTMLImageElement>('.om-creation-skill-art img')];
    expect(imgs.length).toBeGreaterThanOrEqual(8);
    expect(imgs.some(img => img.getAttribute('src')?.includes('old-faceless.webp'))).toBe(false);

    expect(container.querySelector('.om-sfr-more-trigger')).toBeNull();
    const rails = container.querySelectorAll('[data-plain-arrows] > .om-skill-filter-scroll');
    expect(rails).toHaveLength(2);
    const labels = [...rails[0].querySelectorAll('[role="tab"]')].map(tab => tab.textContent);
    expect(labels).toEqual(expect.arrayContaining(['品牌营销', '产品办公', '互动娱乐']));

    // Click L1 scene "电商卖货" -> L2 studio bar appears -> click "图片" -> keeps only e-commerce image skills.
    const ecomTab = [...container.querySelectorAll<HTMLButtonElement>('[data-studio-filter-rail] [role="tab"]')]
      .find(btn => btn.textContent === '电商卖货')!;
    expect(ecomTab).toBeTruthy();
    await act(async () => { ecomTab.click(); });

    const studioButtons = [...container.querySelectorAll<HTMLButtonElement>('.om-creation-skills-studios [role="tab"]')];
    expect(studioButtons.map(btn => btn.textContent)).toEqual(['全部', '图片', '视频', '代码动效']);
    const imageStudioBtn = studioButtons.find(btn => btn.textContent === '图片')!;
    await act(async () => { imageStudioBtn.click(); });
    expect(headings()).toEqual(['电商详情页', '商品棚拍大片', '电商大促全案物料']);

    // Switch back to "全部" and search by Chinese keyword "分镜" -> finds 剧本转电影分镜.
    const allTab = [...container.querySelectorAll<HTMLButtonElement>('[data-studio-filter-rail] [role="tab"]')]
      .find(btn => btn.textContent === '全部')!;
    await act(async () => { allTab.click(); });

    const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchInput, '分镜');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(headings()).toContain('剧本转电影分镜');

    // Click card body to open detail modal, and click "使用" button to select the skill.
    const cardOpen = container.querySelector<HTMLButtonElement>('.om-skill-open[aria-label="剧本转电影分镜"]')!;
    await act(async () => { cardOpen.click(); });
    expect(onDetail).toHaveBeenCalledTimes(1);
    expect(onDetail.mock.calls[0]?.[0]?.id).toBe('script-to-cinema-storyboard');

    const useBtn = container.querySelector<HTMLButtonElement>('button[aria-label="使用 剧本转电影分镜"]')!;
    await act(async () => { useBtn.click(); });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]?.[0]?.id).toBe('script-to-cinema-storyboard');

    // Pressing Escape closes the library.
    const section = container.querySelector<HTMLElement>('.om-creation-skills')!;
    await act(async () => {
      section.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders the 5 Jimeng-benchmarked Home pills plus More skills and dispatches selection', async () => {
    const onSelect = vi.fn();
    const showLibrary = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <HomePromptOptions skills={{ selectedId: 'ecommerce-listing-kit', disabled: false, onSelect, showLibrary }} />
        </I18nProvider>,
      );
    });

    const pillButtons = [...container.querySelectorAll<HTMLButtonElement>('.om-home-skills button[aria-pressed]')];
    expect(pillButtons).toHaveLength(5);
    expect(pillButtons.map(btn => btn.textContent)).toEqual([
      '/爆款视频复刻Hot',
      '/一镜到底特效New',
      '/电商详情页Hot',
      '/爆款带货视频',
      '/去除AI感',
    ]);
    expect(pillButtons[2]?.getAttribute('aria-pressed')).toBe('true');

    await act(async () => { pillButtons[1]!.click(); });
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'first-last-frame-vfx-transition', kind: 'design-skill' }));

    const moreBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-home-skills button')].at(-1)!;
    await act(async () => { moreBtn.click(); });
    expect(showLibrary).toHaveBeenCalledTimes(1);
  });

  it.each(['ja', 'fr', 'de', 'es'] as const)('finds the card using its localized recommendation in %s', async locale => {
    await ensureLocaleNamespaces(locale, ['super-agent', 'skills']);
    const onDetail = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale={locale}>
          <HomePromptOptions skills={{ disabled: false, onSelect: vi.fn(), showLibrary: vi.fn() }} />
          <CreationSkillLibrary onClose={vi.fn()} onSelect={vi.fn()} onDetail={onDetail} />
        </I18nProvider>,
      );
    });
    const pill = container.querySelectorAll('.om-home-skills button[aria-pressed]')[1]!;
    const label = [...pill.childNodes].find(node => node.nodeType === Node.TEXT_NODE)!.textContent!.trim();
    expect(label).not.toBe('One-take VFX');
    const search = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, label);
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.querySelectorAll('.om-creation-skill-info h2')).toHaveLength(1);
    await act(async () => container.querySelector<HTMLButtonElement>('.om-skill-open')!.click());
    expect(onDetail.mock.calls[0]?.[0]?.id).toBe('first-last-frame-vfx-transition');
  });

  it('matches home recommendations and both updated and legacy Chinese Motion titles in English UI', async () => {
    await ensureLocaleNamespaces('zh-CN', ['skills']);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <CreationSkillLibrary onClose={vi.fn()} onSelect={vi.fn()} onDetail={vi.fn()} />
        </I18nProvider>,
      );
    });

    const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    const headings = () => [...container.querySelectorAll('.om-creation-skill-info h2')].map(el => el.textContent);

    for (const [query, expectedTitle] of [
      ['产品展示短片', 'Product showcase reel'],
      ['商品棚拍大片', 'Product showcase reel'],
      ['无人出镜讲解', 'Faceless explainer'],
      ['无人出镜科普', 'Faceless explainer'],
      ['One-take VFX', 'First-Last Frame & VFX Transitions'],
    ] as const) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchInput, query);
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await vi.waitFor(() => {
        expect(headings()).toContain(expectedTitle);
      });
    }
  });
});
